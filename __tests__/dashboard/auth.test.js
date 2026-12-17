'use strict';

const path = require('path');
const mockCollection = jest.fn();
jest.mock('../../.dashboard/lib/db', () => ({
	connection: {
		db: {
			collection: mockCollection,
		},
	},
}));

jest.mock('../../.dashboard/lib/api/tokens', () => ({
	revokeAllTokens: jest.fn().mockResolvedValue(undefined),
}));

const crypto = require('crypto');
const mongoose = require('../../.dashboard/lib/db');
const {
	hashPassword,
	verifyPassword,
	verifyPasswordAsync,
	PASSWORD_MIN,
	COOKIE_NAME,
	SESSION_TTL_MS,
	assertSameOrigin,
	clientIp,
	cookieSecureFlag,
	trustProxy,
	isLoopbackAddress,
	isLoopbackHost,
	ensureDefaultAdmin,
	validateLogin,
	updateCredentials,
	validatePasswordStrength,
	createSession,
	describeSession,
	activeSessionCount,
	getSession,
	destroySession,
	destroyAllSessions,
	sessionIdFromReq,
	setSessionCookie,
	clearSessionCookie,
	requireSession,
	resetLoginAttemptsForTests,
	checkLoginRateLimit,
	isPrivateAddress,
	defaultLoginAllowed,
	DEFAULT_USERNAME,
} = require('../../.dashboard/lib/auth');

describe('dashboard auth', () => {
	const prev = {
		origin: process.env.DASHBOARD_PUBLIC_ORIGIN,
		secure: process.env.DASHBOARD_COOKIE_SECURE,
		trust: process.env.DASHBOARD_TRUST_PROXY,
	};

	let store;
	let col;

	beforeEach(() => {
		resetLoginAttemptsForTests();
		destroyAllSessions();
		store = null;
		col = {
			findOne: jest.fn(async () => store),
			insertOne: jest.fn(async (doc) => {
				store = { ...doc };
				return { acknowledged: true };
			}),
			updateOne: jest.fn(async (_q, update) => {
				store = { ...(store || { _id: 'credentials' }), ...update.$set };
				return { acknowledged: true };
			}),
		};
		mockCollection.mockReturnValue(col);
	});

	afterEach(() => {
		for (const [key, envKey] of [
			['origin', 'DASHBOARD_PUBLIC_ORIGIN'],
			['secure', 'DASHBOARD_COOKIE_SECURE'],
			['trust', 'DASHBOARD_TRUST_PROXY'],
		]) {
			if (prev[key] === undefined) delete process.env[envKey];
			else process.env[envKey] = prev[key];
		}
	});

	it('hashes and verifies password', () => {
		const { salt, hash } = hashPassword('secret-ok-12');
		expect(salt).toHaveLength(32);
		expect(hash).toHaveLength(128);
		expect(verifyPassword('secret-ok-12', salt, hash)).toBe(true);
		expect(verifyPassword('wrong', salt, hash)).toBe(false);
	});

	it('verifyPassword returns false when hash lengths differ', () => {
		const { salt, hash } = hashPassword('secret-ok-12');
		const shortHash = hash.slice(0, hash.length - 2);
		expect(verifyPassword('secret-ok-12', salt, shortHash)).toBe(false);
	});

	it('verifyPassword returns false when scryptSync throws', () => {
		const spy = jest.spyOn(crypto, 'scryptSync').mockImplementation(() => {
			throw new Error('scrypt fail');
		});
		expect(verifyPassword('any', 'a'.repeat(32), 'b'.repeat(128))).toBe(false);
		spy.mockRestore();
	});

	it('uses provided salt reproducibly', () => {
		const salt = 'a'.repeat(32);
		const a = hashPassword('secret-ok-12', salt);
		const b = hashPassword('secret-ok-12', salt);
		expect(a.hash).toBe(b.hash);
	});

	it('exposes password minimum length', () => {
		expect(PASSWORD_MIN).toBeGreaterThanOrEqual(10);
	});

	it('isLoopbackHost ignore host header invalide', () => {
		expect(isLoopbackHost('[')).toBe(false);
		expect(isLoopbackHost('127.0.0.1:3847')).toBe(true);
	});

	it('updateCredentials logue si revokeAllTokens échoue', async () => {
		const { revokeAllTokens } = require('../../.dashboard/lib/api/tokens');
		await ensureDefaultAdmin();
		revokeAllTokens.mockRejectedValueOnce({ code: 'DB_FAIL' });
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		await updateCredentials({
			currentPassword: 'admin',
			username: 'ops',
			newPassword: 'strong-pass-12',
		});
		expect(errSpy).toHaveBeenCalledWith(
			'[dashboard] revoke API tokens on password change failed',
			expect.objectContaining({ code: 'DB_FAIL' }),
		);
		errSpy.mockRestore();
	});

	it('assertSameOrigin allows missing Origin from loopback', () => {
		expect(() => assertSameOrigin({
			headers: { host: '127.0.0.1:3847' },
			socket: { remoteAddress: '127.0.0.1' },
		})).not.toThrow();
	});

	it('assertSameOrigin rejects missing Origin from non-loopback', () => {
		expect(() => assertSameOrigin({
			headers: { host: '127.0.0.1:3847' },
			socket: { remoteAddress: '10.0.0.5' },
		})).toThrow(/Origin required/);
	});

	it('assertSameOrigin accepts Host match', () => {
		expect(() => assertSameOrigin({
			headers: { host: '127.0.0.1:3847', origin: 'http://127.0.0.1:3847' },
			socket: { remoteAddress: '10.0.0.5' },
		})).not.toThrow();
	});

	it('assertSameOrigin accepts host-only when public origin unset', () => {
		delete process.env.DASHBOARD_PUBLIC_ORIGIN;
		expect(() => assertSameOrigin({
			headers: { host: 'dashboard.local:3847', origin: 'http://dashboard.local:3847' },
			socket: { remoteAddress: '10.0.0.5' },
		})).not.toThrow();
	});

	it('assertSameOrigin accepts DASHBOARD_PUBLIC_ORIGIN behind proxy', () => {
		process.env.DASHBOARD_PUBLIC_ORIGIN = 'https://stats.example.com';
		expect(() => assertSameOrigin({
			headers: { host: '127.0.0.1:3847', origin: 'https://stats.example.com' },
			socket: { remoteAddress: '10.0.0.5' },
		})).not.toThrow();
	});

	it('assertSameOrigin accepts loopback Origin from loopback proxy only with DASHBOARD_DEV_ORIGINS=1 (Vite dev)', () => {
		delete process.env.DASHBOARD_PUBLIC_ORIGIN;
		const req = {
			headers: { host: '127.0.0.1:3847', origin: 'http://localhost:5173' },
			socket: { remoteAddress: '127.0.0.1' },
		};
		expect(() => assertSameOrigin(req)).toThrow(/Origin rejected/);
		process.env.DASHBOARD_DEV_ORIGINS = '1';
		try {
			expect(() => assertSameOrigin(req)).not.toThrow();
			process.env.NODE_ENV = 'production';
			expect(() => assertSameOrigin(req)).toThrow(/Origin rejected/);
		}
		finally {
			delete process.env.DASHBOARD_DEV_ORIGINS;
			process.env.NODE_ENV = 'test';
		}
	});

	it('assertSameOrigin rejects foreign Origin from loopback client', () => {
		delete process.env.DASHBOARD_PUBLIC_ORIGIN;
		expect(() => assertSameOrigin({
			headers: { host: '127.0.0.1:3847', origin: 'https://evil.example' },
			socket: { remoteAddress: '127.0.0.1' },
		})).toThrow(/Origin rejected/);
	});

	it('assertSameOrigin rejects foreign Origin', () => {
		delete process.env.DASHBOARD_PUBLIC_ORIGIN;
		expect(() => assertSameOrigin({
			headers: { host: '127.0.0.1:3847', origin: 'https://evil.example' },
			socket: { remoteAddress: '10.0.0.5' },
		})).toThrow(/Origin rejected/);
	});

	it('assertSameOrigin rejects invalid Origin URL', () => {
		expect(() => assertSameOrigin({
			headers: { host: '127.0.0.1:3847', origin: 'not-a-valid-url' },
			socket: { remoteAddress: '10.0.0.5' },
		})).toThrow(/Invalid origin/);
	});

	it('assertSameOrigin rejects invalid DASHBOARD_PUBLIC_ORIGIN', () => {
		process.env.DASHBOARD_PUBLIC_ORIGIN = 'not-a-valid-url';
		expect(() => assertSameOrigin({
			headers: { host: '127.0.0.1:3847', origin: 'http://127.0.0.1:3847' },
			socket: { remoteAddress: '10.0.0.5' },
		})).toThrow(/Invalid DASHBOARD_PUBLIC_ORIGIN/);
	});

	it('assertSameOrigin ignores spoofed X-Forwarded-Host', () => {
		delete process.env.DASHBOARD_PUBLIC_ORIGIN;
		expect(() => assertSameOrigin({
			headers: {
				host: '127.0.0.1:3847',
				origin: 'https://evil.example',
				'x-forwarded-host': 'evil.example',
			},
			socket: { remoteAddress: '10.0.0.5' },
		})).toThrow(/Origin rejected/);
	});

	it('clientIp ignores X-Forwarded-For unless TRUST_PROXY', () => {
		delete process.env.DASHBOARD_TRUST_PROXY;
		expect(trustProxy()).toBe(false);
		expect(clientIp({
			headers: { 'x-forwarded-for': '1.2.3.4' },
			socket: { remoteAddress: '10.0.0.9' },
		})).toBe('10.0.0.9');

		process.env.DASHBOARD_TRUST_PROXY = '1';
		expect(clientIp({
			headers: { 'x-forwarded-for': '1.2.3.4' },
			socket: { remoteAddress: '10.0.0.9' },
		})).toBe('1.2.3.4');
		// Client-supplied leftmost entries must not be trusted: take what our proxy appended.
		expect(clientIp({
			headers: { 'x-forwarded-for': '6.6.6.6, 1.2.3.4' },
			socket: { remoteAddress: '10.0.0.9' },
		})).toBe('1.2.3.4');
	});

	it('cookieSecureFlag follows https PUBLIC_ORIGIN and explicit override', () => {
		delete process.env.DASHBOARD_COOKIE_SECURE;
		delete process.env.DASHBOARD_PUBLIC_ORIGIN;
		expect(cookieSecureFlag()).toBe('');

		process.env.DASHBOARD_PUBLIC_ORIGIN = 'https://stats.example.com';
		expect(cookieSecureFlag()).toBe('; Secure');

		process.env.DASHBOARD_COOKIE_SECURE = '0';
		expect(cookieSecureFlag()).toBe('');

		process.env.DASHBOARD_COOKIE_SECURE = '1';
		process.env.DASHBOARD_PUBLIC_ORIGIN = 'http://stats.example.com';
		expect(cookieSecureFlag()).toBe('; Secure');
	});

	it('isLoopbackAddress recognizes ipv4/ipv6 forms', () => {
		expect(isLoopbackAddress('127.0.0.1')).toBe(true);
		expect(isLoopbackAddress('::1')).toBe(true);
		expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true);
		expect(isLoopbackAddress('10.0.0.1')).toBe(false);
		expect(isLoopbackAddress(null)).toBe(false);
		expect(isLoopbackAddress('localhost')).toBe(true);
	});

	it('clientIp returns unknown without socket address', () => {
		expect(clientIp({ headers: {} })).toBe('unknown');
	});

	it('clientIp ignores empty X-Forwarded-For when trust proxy', () => {
		process.env.DASHBOARD_TRUST_PROXY = '1';
		expect(clientIp({
			headers: { 'x-forwarded-for': '   ' },
			socket: { remoteAddress: '10.0.0.9' },
		})).toBe('10.0.0.9');
	});

	it('ensureDefaultAdmin seeds admin/admin once', async () => {
		const doc = await ensureDefaultAdmin();
		expect(doc.username).toBe(DEFAULT_USERNAME);
		expect(doc.isDefault).toBe(true);
		expect(verifyPassword('admin', doc.salt, doc.hash)).toBe(true);
		expect(col.insertOne).toHaveBeenCalledTimes(1);

		const again = await ensureDefaultAdmin();
		expect(again).toEqual(doc);
		expect(col.insertOne).toHaveBeenCalledTimes(1);
	});

	it('validateLogin accepts default credentials and rejects bad password', async () => {
		await ensureDefaultAdmin();
		const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
		const ok = await validateLogin('admin', 'admin', req);
		expect(ok).toEqual({
			username: 'admin',
			isDefault: true,
			lastLoginAt: expect.any(Date),
			updatedAt: expect.any(Date),
		});
		expect(await validateLogin('admin', 'wrong', req)).toBeNull();
		expect(await validateLogin('nope', 'admin', req)).toBeNull();
	});

	it('validateLogin returns null updatedAt when credentials lack timestamps', async () => {
		const seeded = hashPassword('admin');
		store = {
			_id: 'credentials',
			username: 'admin',
			salt: seeded.salt,
			hash: seeded.hash,
			isDefault: true,
		};
		col.findOne.mockImplementation(async () => store);
		const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
		const ok = await validateLogin('admin', 'admin', req);
		expect(ok.updatedAt).toBeNull();
	});

	it('validateLogin rate-limits after too many attempts', async () => {
		await ensureDefaultAdmin();
		const req = { headers: {}, socket: { remoteAddress: '10.9.8.7' } };
		for (let i = 0; i < 8; i += 1) {
			await validateLogin('admin', 'wrong', req);
		}
		await expect(validateLogin('admin', 'wrong', req)).rejects.toMatchObject({
			status: 429,
			code: 'AUTH_RATE_LIMIT',
		});
	});

	it('updateCredentials requires new password while isDefault and clears sessions', async () => {
		await ensureDefaultAdmin();
		const sid = createSession({ username: 'admin', isDefault: true });
		expect(getSession(sid)).toBeTruthy();

		await expect(updateCredentials({
			currentPassword: 'admin',
			username: 'admin',
			newPassword: '',
		})).rejects.toMatchObject({ code: 'AUTH_PASS_REQUIRED' });

		const updated = await updateCredentials({
			currentPassword: 'admin',
			username: 'ops',
			newPassword: 'strong-pass-12',
		});
		expect(updated).toEqual({ username: 'ops', isDefault: false, updatedAt: expect.any(Date) });
		expect(store.isDefault).toBe(false);
		expect(verifyPassword('strong-pass-12', store.salt, store.hash)).toBe(true);
		expect(getSession(sid)).toBeNull();
	});

	it('updateCredentials rejects wrong current password and weak new password', async () => {
		await ensureDefaultAdmin();
		await expect(updateCredentials({
			currentPassword: 'nope',
			username: 'admin',
			newPassword: 'strong-pass-12',
		})).rejects.toMatchObject({ code: 'AUTH_FORBIDDEN_PASSWORD' });

		await expect(updateCredentials({
			currentPassword: 'admin',
			username: 'opsleader1',
			newPassword: 'opsleader1',
		})).rejects.toMatchObject({ code: 'AUTH_PASS_WEAK' });
	});

	it('updateCredentials rejects password too short or too long', async () => {
		await ensureDefaultAdmin();
		await expect(updateCredentials({
			currentPassword: 'admin',
			username: 'validuser',
			newPassword: 'short',
		})).rejects.toMatchObject({ code: 'AUTH_PASS_SHORT', params: { min: PASSWORD_MIN } });

		await expect(updateCredentials({
			currentPassword: 'admin',
			username: 'validuser',
			newPassword: 'a'.repeat(129),
		})).rejects.toMatchObject({ code: 'AUTH_PASS_LONG' });

		await expect(updateCredentials({
			currentPassword: 'admin',
			username: 'validuser1',
			newPassword: 'validuser1',
		})).rejects.toMatchObject({ code: 'AUTH_PASS_WEAK' });
	});

	it('updateCredentials can rotate password after default is cleared', async () => {
		await ensureDefaultAdmin();
		await updateCredentials({
			currentPassword: 'admin',
			username: 'ops',
			newPassword: 'strong-pass-12',
		});
		const updated = await updateCredentials({
			currentPassword: 'strong-pass-12',
			username: 'ops',
			newPassword: 'another-pass-12',
		});
		expect(updated.username).toBe('ops');
		expect(verifyPassword('another-pass-12', store.salt, store.hash)).toBe(true);
	});

	it('updateCredentials keeps username when omitted', async () => {
		await ensureDefaultAdmin();
		await updateCredentials({
			currentPassword: 'admin',
			username: 'ops',
			newPassword: 'strong-pass-12',
		});
		const updated = await updateCredentials({
			currentPassword: 'strong-pass-12',
			newPassword: 'another-pass-12',
		});
		expect(updated.username).toBe('ops');
	});

	it('updateCredentials rejects password admin literal', async () => {
		await ensureDefaultAdmin();
		await expect(updateCredentials({
			currentPassword: 'admin',
			username: 'opsleader1',
			newPassword: 'admin',
		})).rejects.toMatchObject({ code: 'AUTH_PASS_WEAK' });
	});

	it('validatePasswordStrength rejects falsy password/username pairs', () => {
		expect(() => validatePasswordStrength(null, null)).toThrow(/weak/i);
		expect(() => validatePasswordStrength(undefined, undefined)).toThrow(/weak/i);
		expect(() => validatePasswordStrength('', '')).toThrow(/weak/i);
		expect(() => validatePasswordStrength('admin', 'anyone')).toThrow(/weak/i);
	});

	it('updateCredentials can change username without new password when not default', async () => {
		await ensureDefaultAdmin();
		await updateCredentials({
			currentPassword: 'admin',
			username: 'ops',
			newPassword: 'strong-pass-12',
		});
		const updated = await updateCredentials({
			currentPassword: 'strong-pass-12',
			username: 'ops-renamed',
		});
		expect(updated.username).toBe('ops-renamed');
		expect(store.username).toBe('ops-renamed');
	});

	it('updateCredentials rejects invalid username', async () => {
		await ensureDefaultAdmin();
		await expect(updateCredentials({
			currentPassword: 'admin',
			username: 'ab',
			newPassword: 'strong-pass-12',
		})).rejects.toMatchObject({ code: 'AUTH_USER_SHORT' });

		await expect(updateCredentials({
			currentPassword: 'admin',
			username: 'a'.repeat(65),
			newPassword: 'strong-pass-12',
		})).rejects.toMatchObject({ code: 'AUTH_USER_LONG' });

		await expect(updateCredentials({
			currentPassword: 'admin',
			username: 'bad@user',
			newPassword: 'strong-pass-12',
		})).rejects.toMatchObject({ code: 'AUTH_USER_CHARS' });
	});

	it('destroySession ignores falsy sid', () => {
		createSession({ username: 'admin', isDefault: false });
		expect(activeSessionCount()).toBe(1);
		destroySession(null);
		destroySession('');
		expect(activeSessionCount()).toBe(1);
	});

	it('activeSessionCount keeps non-expired sessions during prune', () => {
		const sid = createSession({ username: 'admin', isDefault: false });
		expect(activeSessionCount()).toBe(1);
		expect(getSession(sid)).toBeTruthy();
		expect(activeSessionCount()).toBe(1);
	});

	it('sessionIdFromReq ignores cookie parts without key', () => {
		expect(sessionIdFromReq({
			headers: { cookie: '=orphan-only' },
		})).toBeNull();
	});

	it('assertSameOrigin rejects when no host and no public origin', () => {
		delete process.env.DASHBOARD_PUBLIC_ORIGIN;
		expect(() => assertSameOrigin({
			headers: { origin: 'http://127.0.0.1:3847' },
			socket: { remoteAddress: '10.0.0.5' },
		})).toThrow(/Origin rejected/);
	});

	it('validateLogin uses dummy hash when username unknown', async () => {
		await ensureDefaultAdmin();
		const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
		expect(await validateLogin('', 'any-password-here', req)).toBeNull();
	});

	it('sessions create, expire check, and destroy', () => {
		const sid = createSession({ username: 'admin', isDefault: false });
		expect(sid).toMatch(/^[a-f0-9]{64}$/);
		expect(getSession(sid).username).toBe('admin');
		expect(getSession('not-a-sid')).toBeNull();
		destroySession(sid);
		expect(getSession(sid)).toBeNull();
		const sid2 = createSession({ username: 'admin', isDefault: false });
		destroyAllSessions();
		expect(getSession(sid2)).toBeNull();
	});

	it('describeSession returns null for missing session and fields for valid session', () => {
		expect(describeSession(null)).toBeNull();
		const sid = createSession(
			{ username: 'admin', isDefault: false },
			{ headers: {}, socket: { remoteAddress: '127.0.0.1' } },
		);
		const session = getSession(sid);
		expect(describeSession(session)).toEqual({
			started_at: expect.any(String),
			expires_at: expect.any(String),
			ip: '127.0.0.1',
			active_sessions: 1,
			ttl_hours: Math.round(SESSION_TTL_MS / (60 * 60 * 1000)),
		});
	});

	it('describeSession tolerates missing createdAt', () => {
		const sid = createSession({ username: 'admin', isDefault: false });
		const session = getSession(sid);
		session.createdAt = 0;
		expect(describeSession(session).started_at).toBeNull();
	});

	it('activeSessionCount prune expired and keeps active in same pass', () => {
		jest.useFakeTimers();
		createSession({ username: 'expired', isDefault: false });
		jest.advanceTimersByTime(SESSION_TTL_MS / 2);
		const sidActive = createSession({ username: 'active', isDefault: false });
		jest.advanceTimersByTime(SESSION_TTL_MS / 2 + 1);
		expect(activeSessionCount()).toBe(1);
		expect(getSession(sidActive)).toBeTruthy();
		jest.useRealTimers();
	});

	it('activeSessionCount prunes expired sessions', () => {
		jest.useFakeTimers();
		const sid = createSession({ username: 'admin', isDefault: false });
		expect(activeSessionCount()).toBe(1);
		jest.advanceTimersByTime(SESSION_TTL_MS + 1);
		expect(getSession(sid)).toBeNull();
		expect(activeSessionCount()).toBe(0);
		jest.useRealTimers();
	});

	it('sessionIdFromReq parses cookies with decodeURIComponent and malformed escapes', () => {
		const sid = 'a'.repeat(64);
		expect(sessionIdFromReq({
			headers: { cookie: `${COOKIE_NAME}=${encodeURIComponent(sid)}` },
		})).toBe(sid);

		expect(sessionIdFromReq({
			headers: { cookie: `${COOKIE_NAME}=%ZZ` },
		})).toBe('%ZZ');

		expect(sessionIdFromReq({ headers: {} })).toBeNull();
	});

	it('setSessionCookie and clearSessionCookie set Set-Cookie header', () => {
		const sid = 'b'.repeat(64);
		const res = { setHeader: jest.fn() };
		setSessionCookie(res, sid);
		expect(res.setHeader).toHaveBeenCalledWith(
			'Set-Cookie',
			expect.stringContaining(`${COOKIE_NAME}=${encodeURIComponent(sid)}`),
		);
		expect(res.setHeader.mock.calls[0][1]).toMatch(/Max-Age=\d+/);

		clearSessionCookie(res);
		expect(res.setHeader).toHaveBeenLastCalledWith(
			'Set-Cookie',
			expect.stringContaining(`${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`),
		);
	});

	it('requireSession resolves session from cookie header', () => {
		const sid = createSession({ username: 'ops', isDefault: false });
		const session = requireSession({
			headers: { cookie: `${COOKIE_NAME}=${sid}` },
		});
		expect(session.username).toBe('ops');
		expect(requireSession({ headers: {} })).toBeNull();
	});

	it('ensureDefaultAdmin seeds DASHBOARD_ADMIN_PASSWORD as a non-default account', async () => {
		process.env.DASHBOARD_ADMIN_PASSWORD = 'seed-password-12';
		try {
			const doc = await ensureDefaultAdmin();
			expect(doc.isDefault).toBe(false);
			expect(verifyPassword('seed-password-12', doc.salt, doc.hash)).toBe(true);
			expect(verifyPassword('admin', doc.salt, doc.hash)).toBe(false);
		}
		finally {
			delete process.env.DASHBOARD_ADMIN_PASSWORD;
		}
	});

	it('ensureDefaultAdmin rejects a weak DASHBOARD_ADMIN_PASSWORD', async () => {
		process.env.DASHBOARD_ADMIN_PASSWORD = 'short';
		try {
			await expect(ensureDefaultAdmin()).rejects.toMatchObject({ code: 'AUTH_PASS_SHORT' });
			expect(col.insertOne).not.toHaveBeenCalled();
		}
		finally {
			delete process.env.DASHBOARD_ADMIN_PASSWORD;
		}
	});

	it('verifyPasswordAsync matches verifyPassword and fails closed', async () => {
		const { salt, hash } = hashPassword('secret-ok-12');
		await expect(verifyPasswordAsync('secret-ok-12', salt, hash)).resolves.toBe(true);
		await expect(verifyPasswordAsync('nope', salt, hash)).resolves.toBe(false);
		await expect(verifyPasswordAsync('secret-ok-12', salt, hash.slice(2))).resolves.toBe(false);
		await expect(verifyPasswordAsync('x', 'salt', 'zz')).resolves.toBe(false);
		const spy = jest.spyOn(crypto, 'scrypt').mockImplementation((_p, _s, _l, _o, cb) => cb(new Error('fail')));
		await expect(verifyPasswordAsync('secret-ok-12', salt, hash)).resolves.toBe(false);
		spy.mockRestore();
	});

	it('prunes expired login buckets once the map grows', () => {
		const now = jest.spyOn(Date, 'now');
		now.mockReturnValue(1_000_000);
		const req = (ip) => ({ headers: {}, socket: { remoteAddress: ip } });
		for (let i = 0; i < 300; i += 1) checkLoginRateLimit(req(`10.0.${Math.floor(i / 250)}.${i % 250}`));
		// All buckets are expired: the next check drops them and starts fresh.
		now.mockReturnValue(1_000_000 + 16 * 60 * 1000);
		checkLoginRateLimit(req('9.9.9.9'));
		for (let i = 0; i < 8; i += 1) checkLoginRateLimit(req('10.0.0.1'));
		expect(() => checkLoginRateLimit(req('10.0.0.1'))).toThrow(/Too many/);
		now.mockRestore();
	});

	it('caps the number of live sessions', () => {
		const first = createSession({ username: 'a', isDefault: false });
		for (let i = 0; i < 60; i += 1) createSession({ username: 'b', isDefault: false });
		expect(getSession(first)).toBeNull();
		expect(activeSessionCount()).toBeLessThanOrEqual(50);
	});

	it('does not extend a session past its absolute max age', () => {
		const now = jest.spyOn(Date, 'now');
		now.mockReturnValue(1_000_000);
		const sid = createSession({ username: 'a', isDefault: false });
		const sevenDays = 7 * 24 * 60 * 60 * 1000;
		// Stay active: touch the session every 10h so the sliding TTL never lapses.
		for (let t = 10 * 3600 * 1000; t < sevenDays - 3600 * 1000; t += 10 * 3600 * 1000) {
			now.mockReturnValue(1_000_000 + t);
			expect(getSession(sid)).not.toBeNull();
		}
		now.mockReturnValue(1_000_000 + sevenDays - 60_000);
		expect(getSession(sid).expiresAt).toBe(1_000_000 + sevenDays);
		now.mockReturnValue(1_000_000 + sevenDays + 1);
		expect(getSession(sid)).toBeNull();
		now.mockRestore();
	});

	it('isPrivateAddress covers loopback, RFC 1918, link-local and IPv6 local ranges', () => {
		for (const ok of ['127.0.0.1', '::1', '::ffff:10.1.2.3', '10.0.0.1', '172.16.0.1', '172.31.255.1',
			'192.168.1.9', '169.254.1.1', 'fd12:3456::1', 'FC00::1', 'fe80::1']) {
			expect(isPrivateAddress(ok)).toBe(true);
		}
		for (const bad of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.0.1', '2001:db8::1', 'unknown', '', null]) {
			expect(isPrivateAddress(bad)).toBe(false);
		}
	});

	it('defaultLoginAllowed: private clients only, never behind an untrusted public origin', () => {
		const local = { headers: {}, socket: { remoteAddress: '172.18.0.1' } };
		const remote = { headers: {}, socket: { remoteAddress: '203.0.113.7' } };
		expect(defaultLoginAllowed(local, {})).toBe(true);
		expect(defaultLoginAllowed(remote, {})).toBe(false);
		const proxied = { DASHBOARD_PUBLIC_ORIGIN: 'https://stats.example.com' };
		expect(defaultLoginAllowed(local, proxied)).toBe(false);
		process.env.DASHBOARD_TRUST_PROXY = '1';
		const viaProxy = (xff) => ({ headers: { 'x-forwarded-for': xff }, socket: { remoteAddress: '127.0.0.1' } });
		expect(defaultLoginAllowed(viaProxy('192.168.1.20'), { ...proxied, DASHBOARD_TRUST_PROXY: '1' })).toBe(true);
		expect(defaultLoginAllowed(viaProxy('203.0.113.7'), { ...proxied, DASHBOARD_TRUST_PROXY: '1' })).toBe(false);
	});

	it('validateLogin refuses the default admin account from a public address', async () => {
		await ensureDefaultAdmin();
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const remote = { headers: {}, socket: { remoteAddress: '203.0.113.7' } };
		expect(await validateLogin('admin', 'admin', remote)).toBeNull();
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('default admin login refused'));
		const local = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
		expect(await validateLogin('admin', 'admin', local)).not.toBeNull();
		warn.mockRestore();
	});

	it('validateLogin accepts a non-default account from a public address', async () => {
		await ensureDefaultAdmin();
		store = { ...store, ...hashPassword('long-enough-pw'), isDefault: false };
		const remote = { headers: {}, socket: { remoteAddress: '203.0.113.7' } };
		expect(await validateLogin('admin', 'long-enough-pw', remote)).not.toBeNull();
	});

	it('locks every client out once failed logins pile up across many addresses', async () => {
		await ensureDefaultAdmin();
		store = { ...store, ...hashPassword('long-enough-pw'), isDefault: false };
		// Instant, always-wrong key: 50 real scrypt runs would make this test slow on busy machines.
		const scrypt = jest.spyOn(crypto, 'scrypt').mockImplementation((_p, _s, _l, _o, cb) => cb(null, Buffer.alloc(64)));
		for (let i = 0; i < 50; i += 1) {
			const req = { headers: {}, socket: { remoteAddress: `198.51.100.${i}` } };
			expect(await validateLogin('admin', 'wrong', req)).toBeNull();
		}
		scrypt.mockRestore();
		const fresh = { headers: {}, socket: { remoteAddress: '198.51.100.200' } };
		await expect(validateLogin('admin', 'long-enough-pw', fresh)).rejects.toMatchObject({ code: 'AUTH_RATE_LIMIT' });
		resetLoginAttemptsForTests();
		expect(await validateLogin('admin', 'long-enough-pw', fresh)).not.toBeNull();
	});

	it('assertSameOrigin requires Origin when a trusted proxy forwards a public client', () => {
		process.env.DASHBOARD_TRUST_PROXY = '1';
		const req = {
			headers: { host: 'stats.example.com', 'x-forwarded-for': '203.0.113.7' },
			socket: { remoteAddress: '127.0.0.1' },
		};
		expect(() => assertSameOrigin(req)).toThrow(/Origin required/);
	});
});
