'use strict';

jest.mock('../../.dashboard/lib/api/tokens', () => ({
	...jest.requireActual('../../.dashboard/lib/api/tokens'),
	listTokens: jest.fn().mockResolvedValue([]),
	createToken: jest.fn().mockResolvedValue({ token: 'jwt', jti: 'j1' }),
	revokeToken: jest.fn().mockResolvedValue({ ok: true, jti: 'j1' }),
	checkCreateRateLimit: jest.fn(),
}));

jest.mock('../../.dashboard/lib/api/public', () => ({
	...jest.requireActual('../../.dashboard/lib/api/public'),
	handlePublicMaterialCategories: jest.fn().mockResolvedValue({ categories: [] }),
	handlePublicMaterialItems: jest.fn().mockResolvedValue({ items: [] }),
	handlePublicGuilds: jest.fn().mockResolvedValue({ guilds: [] }),
}));

jest.mock('../../.dashboard/lib/api/openapi', () => ({
	...jest.requireActual('../../.dashboard/lib/api/openapi'),
	isOpenApiRouteEnabled: jest.fn(),
	filterOpenApiSpec: jest.fn(() => ({ openapi: '3.0.0', paths: {} })),
}));

jest.mock('../../.dashboard/lib/discordAvatar', () => ({
	...jest.requireActual('../../.dashboard/lib/discordAvatar'),
	serveAvatar: jest.fn().mockResolvedValue(undefined),
}));

const fs = require('fs');
const path = require('path');
const {
	listTokens,
	createToken,
	revokeToken,
	checkCreateRateLimit,
} = require('../../.dashboard/lib/api/tokens');
const {
	handlePublicMaterialCategories,
	handlePublicMaterialItems,
	handlePublicGuilds,
} = require('../../.dashboard/lib/api/public');
const { isOpenApiRouteEnabled, filterOpenApiSpec } = require('../../.dashboard/lib/api/openapi');
const { serveAvatar } = require('../../.dashboard/lib/discordAvatar');
const {
	safeHttpUrl,
	publicLinks,
	createAuthPayload,
	createRequestHandler,
	parseQuery,
	isSpaDocumentRequest,
	FORCE_COOLDOWN_MS,
} = require('../../.dashboard/lib/createHandler');

function mockRes() {
	return {
		statusCode: null,
		headers: null,
		body: null,
		ended: false,
		writeHead(status, headers) {
			this.statusCode = status;
			this.headers = headers;
		},
		end(chunk) {
			this.body = chunk;
			this.ended = true;
		},
	};
}

function jsonBody(res) {
	return JSON.parse(res.body);
}

describe('dashboard createHandler', () => {
	describe('parseQuery / isSpaDocumentRequest', () => {
		it('parseQuery decode les paires query', () => {
			expect(parseQuery('/x?a=1&b=2&empty=')).toEqual({ a: '1', b: '2', empty: '' });
			expect(parseQuery('/x?&a=1')).toEqual({ a: '1' });
			expect(parseQuery('/x?=ignored')).toEqual({});
			expect(parseQuery('/x?bare')).toEqual({ bare: '' });
			expect(parseQuery('/x')).toEqual({});
		});

		it('isSpaDocumentRequest filtre routes non-SPA', () => {
			expect(isSpaDocumentRequest('GET', '/')).toBe(true);
			expect(isSpaDocumentRequest('POST', '/')).toBe(false);
			expect(isSpaDocumentRequest('GET', '/api/x')).toBe(false);
			expect(isSpaDocumentRequest('GET', '/assets/x')).toBe(false);
			expect(isSpaDocumentRequest('GET', '/i18n/en.json')).toBe(false);
			expect(isSpaDocumentRequest('GET', '/favicon.ico')).toBe(false);
		});
	});

	describe('safeHttpUrl / publicLinks', () => {
		it('accepts http(s) and strips trailing slash', () => {
			expect(safeHttpUrl('https://discord.gg/foo/')).toBe('https://discord.gg/foo');
			expect(safeHttpUrl('http://example.com')).toBe('http://example.com');
		});

		it('rejects empty, invalid, and non-http schemes', () => {
			expect(safeHttpUrl('')).toBeNull();
			expect(safeHttpUrl('not a url')).toBeNull();
			expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
			expect(safeHttpUrl('ftp://x')).toBeNull();
		});

		it('publicLinks utilise process.env par défaut', () => {
			const prev = {
				discord: process.env.DISCORD_INVITE_URL,
				github: process.env.GITHUB_URL,
			};
			process.env.DISCORD_INVITE_URL = 'https://discord.gg/default/';
			process.env.GITHUB_URL = 'https://github.com/default/repo';
			expect(publicLinks()).toEqual({
				discord: 'https://discord.gg/default',
				github: 'https://github.com/default/repo',
			});
			if (prev.discord === undefined) delete process.env.DISCORD_INVITE_URL;
			else process.env.DISCORD_INVITE_URL = prev.discord;
			if (prev.github === undefined) delete process.env.GITHUB_URL;
			else process.env.GITHUB_URL = prev.github;
		});

		it('publicLinks reads env', () => {
			expect(publicLinks({
				DISCORD_INVITE_URL: 'https://discord.gg/x/',
				GITHUB_URL: 'https://github.com/a/b',
			})).toEqual({
				discord: 'https://discord.gg/x',
				github: 'https://github.com/a/b',
			});
			expect(publicLinks({})).toEqual({ discord: null, github: null });
		});
	});

	describe('createAuthPayload', () => {
		it('createAuthPayload utilise process.env par défaut', async () => {
			const prev = process.env.GITHUB_URL;
			process.env.GITHUB_URL = 'https://github.com/default/repo';
			const auth = {
				getCredentials: jest.fn().mockResolvedValue(null),
				describeSession: jest.fn(() => ({ started_at: null })),
			};
			const authPayload = createAuthPayload({ auth, envPath: '/tmp/.env' });
			const out = await authPayload({ username: 'admin', isDefault: false });
			expect(out.links.github).toBe('https://github.com/default/repo');
			if (prev === undefined) delete process.env.GITHUB_URL;
			else process.env.GITHUB_URL = prev;
		});

		it('builds payload with null credential timestamps', async () => {
			const auth = {
				getCredentials: jest.fn().mockResolvedValue(null),
				describeSession: jest.fn(() => ({ started_at: null })),
			};
			const authPayload = createAuthPayload({
				auth,
				envPath: '/tmp/.env',
				env: {},
			});
			const out = await authPayload({ username: 'admin', isDefault: true });
			expect(out.session.credentials_updated_at).toBeNull();
			expect(out.session.last_login_at).toBeNull();
		});

		it('merge extras dans authPayload', async () => {
			const auth = {
				getCredentials: jest.fn().mockResolvedValue(null),
				describeSession: jest.fn(() => ({ started_at: null })),
			};
			const authPayload = createAuthPayload({ auth, envPath: '/tmp/.env', env: {} });
			const out = await authPayload({ username: 'admin', isDefault: false }, { foo: 'bar' });
			expect(out.foo).toBe('bar');
		});

		it('builds authenticated payload with session extras', async () => {
			const auth = {
				getCredentials: jest.fn().mockResolvedValue({
					updatedAt: new Date('2026-01-02T00:00:00.000Z'),
					lastLoginAt: new Date('2026-01-03T00:00:00.000Z'),
				}),
				describeSession: jest.fn(() => ({
					started_at: '2026-01-01T00:00:00.000Z',
					ip: '127.0.0.1',
					expires_at: '2026-01-02T00:00:00.000Z',
					active_sessions: 1,
				})),
			};
			const authPayload = createAuthPayload({
				auth,
				envPath: '/tmp/.env.prod',
				env: { MONGODB_NAME: 'fox', GITHUB_URL: 'https://github.com/x/y' },
			});
			const out = await authPayload({ username: 'admin', isDefault: false });
			expect(out).toMatchObject({
				authenticated: true,
				username: 'admin',
				isDefault: false,
				links: { github: 'https://github.com/x/y', discord: null },
			});
			expect(out.session.env_file).toBe('.env.prod');
			expect(out.session.db_name).toBe('fox');
			expect(out.session.credentials_updated_at).toBe('2026-01-02T00:00:00.000Z');
			expect(out.session.last_login_at).toBe('2026-01-03T00:00:00.000Z');
		});
	});

	describe('createRequestHandler routes', () => {
		let auth;
		let sendJson;
		let readJsonBody;
		let sendUnauthorized;
		let sendHtml;
		let sendAsset;
		let loadSummary;
		let loadContacts;
		let loadMaterials;
		let guildActions;
		let authPayload;
		let handler;
		let fsApi;
		const i18nDir = path.join(__dirname, '../../.dashboard/i18n');

		beforeEach(() => {
			auth = {
				requireSession: jest.fn(),
				assertSameOrigin: jest.fn(),
				validateLogin: jest.fn(),
				destroySession: jest.fn(),
				sessionIdFromReq: jest.fn(() => null),
				createSession: jest.fn(() => 'sid'),
				setSessionCookie: jest.fn(),
				clearSessionCookie: jest.fn(),
				getSession: jest.fn(() => ({ username: 'admin', isDefault: false })),
				updateCredentials: jest.fn(),
			};
			sendJson = jest.fn((res, status, body) => {
				res.writeHead(status, {});
				res.end(JSON.stringify(body));
			});
			readJsonBody = jest.fn().mockResolvedValue({});
			sendUnauthorized = jest.fn((res) => sendJson(res, 401, { error: 'Not authenticated' }));
			sendHtml = jest.fn((res) => {
				res.writeHead(200, {});
				res.end('html');
			});
			sendAsset = jest.fn((res) => {
				res.writeHead(200, {});
				res.end('asset');
			});
			loadSummary = jest.fn().mockResolvedValue({ kpis: { active_guilds: 1 } });
			loadContacts = jest.fn().mockResolvedValue({ people: [] });
			loadMaterials = jest.fn().mockResolvedValue({ categories: [], items: [] });
			guildActions = {
				handleLeave: jest.fn().mockResolvedValue({ results: [] }),
				handleBlacklist: jest.fn().mockResolvedValue({ results: [] }),
				handleUnblacklist: jest.fn().mockResolvedValue({ results: [] }),
				handleBroadcast: jest.fn().mockResolvedValue({ results: [] }),
			};
			authPayload = jest.fn(async (session) => ({
				authenticated: true,
				username: session.username,
				isDefault: session.isDefault,
				session: { ip: '1.1.1.1' },
				links: {},
			}));
			fsApi = {
				existsSync: require('fs').existsSync,
				readFileSync: require('fs').readFileSync,
			};
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				publicLinks: () => ({ discord: null, github: null }),
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json', 'fr.json']),
				fsApi,
			});
		});

		it('GET /api/health', async () => {
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/health' }, res);
			expect(jsonBody(res)).toEqual({ ok: true });
		});

		it('GET /api/me anonymous and authenticated', async () => {
			auth.requireSession.mockReturnValue(null);
			const anon = mockRes();
			await handler({ method: 'GET', url: '/api/me' }, anon);
			expect(jsonBody(anon)).toMatchObject({ authenticated: false });

			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			const authed = mockRes();
			await handler({ method: 'GET', url: '/api/me' }, authed);
			expect(jsonBody(authed)).toMatchObject({ authenticated: true, username: 'admin' });
		});

		it('POST /api/login success and failure', async () => {
			readJsonBody.mockResolvedValue({ username: 'admin', password: 'x' });
			auth.validateLogin.mockResolvedValue(null);
			const bad = mockRes();
			await handler({ method: 'POST', url: '/api/login' }, bad);
			expect(jsonBody(bad)).toMatchObject({ code: 'AUTH_INVALID' });

			auth.validateLogin.mockResolvedValue({ username: 'admin', isDefault: false });
			const ok = mockRes();
			await handler({ method: 'POST', url: '/api/login' }, ok);
			expect(auth.createSession).toHaveBeenCalled();
			expect(auth.setSessionCookie).toHaveBeenCalled();
			expect(jsonBody(ok).authenticated).toBe(true);
		});

		it('POST /api/logout clears cookie', async () => {
			const res = mockRes();
			await handler({ method: 'POST', url: '/api/logout' }, res);
			expect(auth.clearSessionCookie).toHaveBeenCalled();
			expect(jsonBody(res)).toEqual({ ok: true });
		});

		it('serves favicon when file exists', async () => {
			const faviconBytes = Buffer.from([0, 1, 2]);
			fsApi = {
				existsSync: jest.fn(() => true),
				readFileSync: jest.fn(() => faviconBytes),
			};
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				publicLinks: () => ({ discord: null, github: null }),
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json', 'fr.json']),
				fsApi,
			});
			const fav = mockRes();
			await handler({ method: 'GET', url: '/favicon.ico' }, fav);
			expect(fav.statusCode).toBe(200);
			expect(fav.headers['Content-Type']).toBe('image/x-icon');
			expect(fav.body).toBe(faviconBytes);
		});

		it('serves html, assets, favicon 404', async () => {
			const html = mockRes();
			await handler({ method: 'GET', url: '/' }, html);
			expect(sendHtml).toHaveBeenCalled();

			const login = mockRes();
			await handler({ method: 'GET', url: '/login' }, login);
			expect(sendHtml).toHaveBeenCalledTimes(2);

			const asset = mockRes();
			await handler({ method: 'GET', url: '/assets/app.js' }, asset);
			expect(sendAsset).toHaveBeenCalled();

			fsApi = {
				existsSync: jest.fn(() => false),
				readFileSync: jest.fn(),
			};
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				publicLinks: () => ({ discord: null, github: null }),
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json', 'fr.json']),
				fsApi,
			});
			const fav = mockRes();
			await handler({ method: 'GET', url: '/favicon.ico' }, fav);
			expect(fav.statusCode).toBe(404);
		});

		it('serves i18n json and rejects unknown locale', async () => {
			const ok = mockRes();
			await handler({ method: 'GET', url: '/i18n/en.json' }, ok);
			expect(ok.statusCode).toBe(200);
			expect(JSON.parse(ok.body).title).toBeTruthy();

			const bad = mockRes();
			await handler({ method: 'GET', url: '/i18n/../en.json' }, bad);
			expect(bad.statusCode).toBe(404);

			const missing = mockRes();
			await handler({ method: 'GET', url: '/i18n/de.json' }, missing);
			expect(missing.statusCode).toBe(404);

			const emptyDir = path.join(__dirname, '../../.tmp-i18n-empty');
			fs.mkdirSync(emptyDir, { recursive: true });
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				publicLinks: () => ({ discord: null, github: null }),
				faviconPath: '/tmp/favicon.ico',
				i18nDir: emptyDir,
				i18nFiles: new Set(['fr.json']),
				fsApi,
			});
			const missingFile = mockRes();
			await handler({ method: 'GET', url: '/i18n/fr.json' }, missingFile);
			expect(missingFile.statusCode).toBe(404);
			fs.rmSync(emptyDir, { recursive: true, force: true });
		});

		it('requires session for protected routes', async () => {
			auth.requireSession.mockReturnValue(null);
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/summary' }, res);
			expect(sendUnauthorized).toHaveBeenCalled();
		});

		it('blocks default session from summary/actions', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: true });
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/summary' }, res);
			expect(jsonBody(res)).toMatchObject({ code: 'AUTH_DEFAULT_BLOCK' });
		});

		it('GET /api/summary attaches session', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/summary' }, res);
			expect(loadSummary).toHaveBeenCalled();
			expect(jsonBody(res).session).toEqual({ ip: '1.1.1.1' });
		});

		it('GET /api/summary passe force=1, ne mute pas le résumé partagé', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			const shared = { kpis: { active_guilds: 1 } };
			loadSummary.mockResolvedValue(shared);
			await handler({ method: 'GET', url: '/api/summary?force=1' }, mockRes());
			expect(loadSummary).toHaveBeenLastCalledWith({ force: true });
			await handler({ method: 'GET', url: '/api/summary' }, mockRes());
			expect(loadSummary).toHaveBeenLastCalledWith({ force: false });
			expect(shared).toEqual({ kpis: { active_guilds: 1 } });
		});

		it('invalide le cache du résumé après une action guilde (si supporté)', async () => {
			auth.requireSession.mockReturnValue({ username: 'ops', isDefault: false });
			readJsonBody.mockResolvedValue({ guild_ids: ['g1'] });
			loadSummary.invalidate = jest.fn();
			await handler({ method: 'POST', url: '/api/guilds/leave' }, mockRes());
			expect(loadSummary.invalidate).toHaveBeenCalledTimes(1);
			delete loadSummary.invalidate;
			await expect(handler({ method: 'POST', url: '/api/guilds/leave' }, mockRes())).resolves.not.toThrow();
		});

		it('GET /api/version returns update status', async () => {
			const getVersionStatus = jest.fn().mockResolvedValue({
				local: '1.0.7',
				latest: '1.0.8',
				updateAvailable: true,
				releaseUrl: 'https://github.com/Jokod/discord-bot-foxhole/releases/tag/1.0.8',
			});
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				publicLinks: () => ({ discord: null, github: null }),
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json', 'fr.json']),
				fsApi,
				env: { GITHUB_URL: 'https://github.com/Jokod/discord-bot-foxhole' },
				getVersionStatus,
			});
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/version' }, res);
			expect(getVersionStatus).toHaveBeenCalledWith({
				githubUrl: 'https://github.com/Jokod/discord-bot-foxhole',
			});
			expect(jsonBody(res)).toMatchObject({ updateAvailable: true, latest: '1.0.8' });
		});

		it('force=1 est ignoré pendant le cooldown (summary et contacts), puis ré-autorisé', async () => {
			let clock = 1_000_000;
			const gated = createRequestHandler({
				auth, sendJson, readJsonBody, sendUnauthorized, sendHtml, sendAsset,
				loadSummary, loadContacts, loadMaterials, guildActions, authPayload,
				publicLinks: () => ({ discord: null, github: null }),
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json', 'fr.json']),
				fsApi,
				now: () => clock,
			});
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });

			loadSummary.mockClear();
			loadContacts.mockClear();
			await gated({ method: 'GET', url: '/api/summary?force=1' }, mockRes());
			await gated({ method: 'GET', url: '/api/summary?force=1' }, mockRes());
			await gated({ method: 'GET', url: '/api/contacts?force=1' }, mockRes());
			await gated({ method: 'GET', url: '/api/contacts?force=1' }, mockRes());
			expect(loadSummary.mock.calls).toEqual([[{ force: true }], [{ force: false }]]);
			expect(loadContacts.mock.calls).toEqual([[{ force: true }], [{ force: false }]]);

			clock += FORCE_COOLDOWN_MS;
			await gated({ method: 'GET', url: '/api/summary?force=1' }, mockRes());
			expect(loadSummary).toHaveBeenLastCalledWith({ force: true });
		});

		it('force doit valoir exactement 1 (pas de sous-chaîne)', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			loadContacts.mockClear();
			await handler({ method: 'GET', url: '/api/contacts?xforce=1' }, mockRes());
			await handler({ method: 'GET', url: '/api/contacts?force=10' }, mockRes());
			expect(loadContacts.mock.calls).toEqual([[{ force: false }], [{ force: false }]]);
		});

		it('GET /api/contacts sans url query utilise force false', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			loadContacts.mockClear();
			await handler({ method: 'GET', url: '/api/contacts' }, mockRes());
			expect(loadContacts).toHaveBeenCalledWith({ force: false });
		});

		it('GET /api/contacts sans query force appelle loadContacts force false', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			loadContacts.mockClear();
			await handler({ method: 'GET', url: '/api/contacts?other=1' }, mockRes());
			expect(loadContacts).toHaveBeenCalledWith({ force: false });
		});

		it('GET /api/contacts honors force=1', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			await handler({ method: 'GET', url: '/api/contacts?force=1' }, mockRes());
			expect(loadContacts).toHaveBeenCalledWith({ force: true });
			await handler({ method: 'GET', url: '/api/contacts' }, mockRes());
			expect(loadContacts).toHaveBeenCalledWith({ force: false });
		});

		it('GET sans url sert l\'index via fallback /', async () => {
			const res = mockRes();
			await handler({ method: 'GET' }, res);
			expect(res.statusCode).toBe(200);
			expect(String(res.body).length).toBeGreaterThan(0);
		});

		it('GET /api/materials returns catalog', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			loadMaterials.mockResolvedValue({
				categories: [{ id: 'resources', icon: '📦', subcategories: ['bmat'] }],
				items: [{ itemName: 'Basic Materials' }],
			});
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/materials' }, res);
			expect(loadMaterials).toHaveBeenCalled();
			expect(jsonBody(res).items[0].itemName).toBe('Basic Materials');
		});

		it('POST guild action routes', async () => {
			auth.requireSession.mockReturnValue({ username: 'ops', isDefault: false });
			readJsonBody.mockResolvedValue({ guild_ids: ['g1'], message: 'hi', dry_run: true });

			await handler({ method: 'POST', url: '/api/guilds/leave' }, mockRes());
			expect(guildActions.handleLeave).toHaveBeenCalledWith({ guild_ids: ['g1'], message: 'hi', dry_run: true });

			await handler({ method: 'POST', url: '/api/guilds/blacklist' }, mockRes());
			expect(guildActions.handleBlacklist).toHaveBeenCalledWith(
				expect.any(Object),
				'ops',
			);

			await handler({ method: 'POST', url: '/api/guilds/unblacklist' }, mockRes());
			expect(guildActions.handleUnblacklist).toHaveBeenCalled();

			await handler({ method: 'POST', url: '/api/guilds/broadcast' }, mockRes());
			expect(guildActions.handleBroadcast).toHaveBeenCalled();
			expect(readJsonBody).toHaveBeenCalledWith(expect.anything(), 64 * 1024);
		});

		it('POST /api/profile refreshes session', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: true });
			readJsonBody.mockResolvedValue({
				currentPassword: 'old',
				username: 'admin',
				newPassword: 'new-password-12',
			});
			auth.updateCredentials.mockResolvedValue({ username: 'admin', isDefault: false });
			const res = mockRes();
			await handler({ method: 'POST', url: '/api/profile' }, res);
			expect(auth.updateCredentials).toHaveBeenCalled();
			expect(auth.setSessionCookie).toHaveBeenCalled();
			expect(jsonBody(res).authenticated).toBe(true);
		});

		it('returns 404 for unknown routes when authenticated', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/unknown' }, res);
			expect(res.statusCode).toBe(404);
		});

		it('defaults missing method and url', async () => {
			const res = mockRes();
			await handler({}, res);
			expect(sendHtml).toHaveBeenCalled();
		});

		it('createRequestHandler sans linksFn utilise publicLinks env', async () => {
			const prevGithub = process.env.GITHUB_URL;
			process.env.GITHUB_URL = 'https://github.com/env/default';
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi: {
					existsSync: jest.fn(() => false),
					readFileSync: jest.fn(),
				},
			});
			auth.requireSession.mockReturnValue(null);
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/me' }, res);
			expect(jsonBody(res).links.github).toBe('https://github.com/env/default');
			if (prevGithub === undefined) delete process.env.GITHUB_URL;
			else process.env.GITHUB_URL = prevGithub;
		});

		it('uses default publicLinks from env when linksFn omitted', async () => {
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi,
			});
			auth.requireSession.mockReturnValue(null);
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/me' }, res);
			expect(jsonBody(res).links).toEqual({ discord: null, github: null });
		});

		it('createRequestHandler sans fsApi utilise le module fs', async () => {
			const realFs = require('fs');
			const tmpDir = require('os').tmpdir();
			const faviconPath = require('path').join(tmpDir, `favicon-${Date.now()}.ico`);
			realFs.writeFileSync(faviconPath, Buffer.from([0]));
			try {
				handler = createRequestHandler({
					auth,
					sendJson,
					readJsonBody,
					sendUnauthorized,
					sendHtml,
					sendAsset,
					loadSummary,
					loadContacts,
					loadMaterials,
					guildActions,
					authPayload,
					faviconPath,
					i18nDir,
					i18nFiles: new Set(['en.json']),
				});
				const res = mockRes();
				await handler({ method: 'GET', url: '/favicon.ico' }, res);
				expect(res.statusCode).toBe(200);
				expect(res.headers['Content-Type']).toBe('image/x-icon');
			}
			finally {
				realFs.unlinkSync(faviconPath);
			}
		});

		it('createRequestHandler utilise fs par défaut si fsApi omis', async () => {
			const faviconBytes = Buffer.from([0]);
			const existsSync = jest.fn(() => true);
			const readFileSync = jest.fn(() => faviconBytes);
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi: { existsSync, readFileSync },
			});
			const res = mockRes();
			await handler({ method: 'GET', url: '/favicon.ico' }, res);
			expect(existsSync).toHaveBeenCalled();
			expect(readFileSync).toHaveBeenCalled();
		});

		it('createAuthPayload inclut wikiSyncStore config', async () => {
			const authPayloadFn = createAuthPayload({
				auth: {
					getCredentials: jest.fn().mockResolvedValue(null),
					describeSession: jest.fn(() => ({})),
				},
				envPath: '/tmp/.env',
				wikiSyncStore: { getConfig: () => ({ enabled: true, write_enabled: false }) },
			});
			const out = await authPayloadFn({ username: 'admin', isDefault: false });
			expect(out.wiki_sync).toEqual({ enabled: true, write_enabled: false });
		});

		it('GET routes publiques materials/data/guilds', async () => {
			const handlePublicData = jest.fn().mockResolvedValue({ kpis: {} });
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi,
				handlePublicData,
				env: { DASHBOARD_API: '1' },
			});

			await handler({ method: 'GET', url: '/api/public/materials/categories' }, mockRes());
			expect(handlePublicMaterialCategories).toHaveBeenCalled();

			await handler({ method: 'GET', url: '/api/public/materials/items' }, mockRes());
			expect(handlePublicMaterialItems).toHaveBeenCalled();

			await handler({ method: 'GET', url: '/api/public/data' }, mockRes());
			expect(handlePublicData).toHaveBeenCalled();

			await handler({ method: 'GET', url: '/api/public/guilds' }, mockRes());
			expect(handlePublicGuilds).toHaveBeenCalled();
		});

		it('GET /api/public/data 404 sans loader', async () => {
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi,
			});
			const res = mockRes();
			await handler({ method: 'GET', url: '/api/public/data' }, res);
			expect(res.statusCode).toBe(404);
		});

		it('GET openapi.json et /api/docs exigent une session', async () => {
			isOpenApiRouteEnabled.mockReturnValue(true);
			auth.requireSession.mockReturnValue(null);
			const anonSpec = mockRes();
			await handler({ method: 'GET', url: '/api/openapi.json' }, anonSpec);
			expect(anonSpec.statusCode).toBe(401);
			const anonDocs = mockRes();
			await handler({ method: 'GET', url: '/api/docs' }, anonDocs);
			expect(anonDocs.statusCode).toBe(401);
		});

		it('GET openapi.json et /api/docs', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			isOpenApiRouteEnabled.mockReturnValue(true);
			const swaggerPath = path.join(__dirname, '../../.dashboard/docs/swagger.html');
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi,
				swaggerHtmlPath: swaggerPath,
			});

			const specRes = mockRes();
			await handler({ method: 'GET', url: '/api/openapi.json' }, specRes);
			expect(filterOpenApiSpec).toHaveBeenCalled();
			expect(jsonBody(specRes).openapi).toBe('3.0.0');

			const docsRes = mockRes();
			await handler({ method: 'GET', url: '/api/docs' }, docsRes);
			expect(docsRes.statusCode).toBe(200);
			expect(String(docsRes.body)).toContain('swagger');

			isOpenApiRouteEnabled.mockReturnValue(false);
			const disabled = mockRes();
			await handler({ method: 'GET', url: '/api/docs' }, disabled);
			expect(disabled.statusCode).toBe(404);

			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi: { existsSync: jest.fn(() => false), readFileSync: jest.fn() },
				swaggerHtmlPath: '/missing/swagger.html',
				env: {},
			});
			isOpenApiRouteEnabled.mockReturnValue(true);
			const missing = mockRes();
			await handler({ method: 'GET', url: '/api/docs' }, missing);
			expect(missing.statusCode).toBe(404);

			const disabledSpec = mockRes();
			isOpenApiRouteEnabled.mockReturnValue(false);
			await handler({ method: 'GET', url: '/api/openapi.json' }, disabledSpec);
			expect(disabledSpec.statusCode).toBe(404);
		});

		it('GET /api/avatar valide userId et délègue serveAvatar', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			const bad = mockRes();
			await handler({ method: 'GET', url: '/api/avatar/not-id' }, bad);
			expect(bad.statusCode).toBe(400);

			const ok = mockRes();
			await handler({ method: 'GET', url: '/api/avatar/123456789012345678' }, ok);
			expect(serveAvatar).toHaveBeenCalledWith('123456789012345678', ok);
		});

		it('routes API tokens profil', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			auth.getCredentials = jest.fn().mockResolvedValue({ salt: 's', hash: 'h' });
			auth.verifyPassword = jest.fn().mockReturnValue(true);
			auth.sessionIdFromReq.mockReturnValue('sid');
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi,
				env: { DASHBOARD_API: '1', DASHBOARD_API_MATERIALS: '1' },
			});

			listTokens.mockResolvedValueOnce([{ jti: 'j1' }]);
			const listRes = mockRes();
			await handler({ method: 'GET', url: '/api/profile/tokens' }, listRes);
			expect(jsonBody(listRes).tokens).toHaveLength(1);

			readJsonBody.mockResolvedValueOnce({
				currentPassword: 'pw',
				label: 'app',
				scopes: ['materials'],
				expires_in_days: 7,
			});
			const createRes = mockRes();
			await handler({ method: 'POST', url: '/api/profile/tokens' }, createRes);
			expect(checkCreateRateLimit).toHaveBeenCalledWith('sid');
			expect(createToken).toHaveBeenCalled();
			expect(createRes.statusCode).toBe(201);

			readJsonBody.mockResolvedValueOnce({ label: 'x', scopes: ['materials'], expires_in_days: 7 });
			const missingPw = mockRes();
			await handler({ method: 'POST', url: '/api/profile/tokens' }, missingPw);
			expect(jsonBody(missingPw).code).toBe('AUTH_FORBIDDEN_PASSWORD');

			auth.verifyPassword.mockReturnValueOnce(false);
			readJsonBody.mockResolvedValueOnce({ currentPassword: 'bad', label: 'x', scopes: [], expires_in_days: 7 });
			const badPw = mockRes();
			await handler({ method: 'POST', url: '/api/profile/tokens' }, badPw);
			expect(jsonBody(badPw).code).toBe('AUTH_FORBIDDEN_PASSWORD');

			const delBad = mockRes();
			await handler({ method: 'DELETE', url: '/api/profile/tokens/' }, delBad);
			expect(jsonBody(delBad).code).toBe('API_TOKEN_NOT_FOUND');

			const delOk = mockRes();
			await handler({ method: 'DELETE', url: '/api/profile/tokens/j1' }, delOk);
			expect(revokeToken).toHaveBeenCalledWith('j1');
			expect(jsonBody(delOk)).toEqual({ ok: true, jti: 'j1' });
		});

		it('routes wiki-sync start/status/abort', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			const wikiSyncStore = {
				startJob: jest.fn().mockResolvedValue({ job_id: 'job-1' }),
				getStatus: jest.fn().mockReturnValue({ status: 'running' }),
				abortJob: jest.fn().mockReturnValue({ ok: true, status: 'aborting' }),
			};
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi,
				wikiSyncStore,
			});

			readJsonBody.mockResolvedValueOnce({ mode: 'sync' });
			const startRes = mockRes();
			await handler({ method: 'POST', url: '/api/wiki-sync' }, startRes);
			expect(startRes.statusCode).toBe(202);

			wikiSyncStore.startJob.mockRejectedValueOnce(Object.assign(new Error('busy'), {
				status: 409,
				code: 'WIKI_SYNC_BUSY',
				retry_after_ms: 1000,
			}));
			readJsonBody.mockResolvedValueOnce({ mode: 'sync' });
			const errRes = mockRes();
			await handler({ method: 'POST', url: '/api/wiki-sync' }, errRes);
			expect(jsonBody(errRes).code).toBe('WIKI_SYNC_BUSY');

			const statusRes = mockRes();
			await handler({ method: 'GET', url: '/api/wiki-sync/status?job_id=job-1' }, statusRes);
			expect(wikiSyncStore.getStatus).toHaveBeenCalledWith(
				expect.anything(),
				auth,
				expect.objectContaining({ job_id: 'job-1' }),
			);

			wikiSyncStore.getStatus.mockImplementationOnce(() => {
				throw Object.assign(new Error('poll'), { status: 429, code: 'WIKI_SYNC_POLL_RATE', retry_after_ms: 500 });
			});
			const pollErr = mockRes();
			await handler({ method: 'GET', url: '/api/wiki-sync/status' }, pollErr);
			expect(jsonBody(pollErr).retry_after_ms).toBe(500);

			readJsonBody.mockResolvedValueOnce({ job_id: 'job-1' });
			const abortRes = mockRes();
			await handler({ method: 'POST', url: '/api/wiki-sync/abort' }, abortRes);
			expect(jsonBody(abortRes).status).toBe('aborting');

			wikiSyncStore.abortJob.mockImplementationOnce(() => {
				throw Object.assign(new Error('fail'), { status: 500, code: 'X' });
			});
			readJsonBody.mockResolvedValueOnce({ job_id: 'job-1' });
			const abortErr = mockRes();
			await handler({ method: 'POST', url: '/api/wiki-sync/abort' }, abortErr);
			expect(jsonBody(abortErr).code).toBe('X');

			wikiSyncStore.getStatus.mockImplementationOnce(() => {
				throw new Error('status fail');
			});
			const statusGeneric = mockRes();
			await handler({ method: 'GET', url: '/api/wiki-sync/status' }, statusGeneric);
			expect(jsonBody(statusGeneric).error).toBe('status fail');

			wikiSyncStore.startJob.mockRejectedValueOnce(Object.assign(new Error('fail'), { status: 500, code: 'Y' }));
			readJsonBody.mockResolvedValueOnce({ mode: 'sync' });
			const startErrNoRetry = mockRes();
			await handler({ method: 'POST', url: '/api/wiki-sync' }, startErrNoRetry);
			expect(jsonBody(startErrNoRetry).code).toBe('Y');
			expect(jsonBody(startErrNoRetry).retry_after_ms).toBeUndefined();

			wikiSyncStore.startJob.mockRejectedValueOnce(new Error('start generic'));
			readJsonBody.mockResolvedValueOnce({ mode: 'sync' });
			const startGeneric = mockRes();
			await handler({ method: 'POST', url: '/api/wiki-sync' }, startGeneric);
			expect(startGeneric.statusCode).toBe(500);
			expect(jsonBody(startGeneric).error).toBe('start generic');

			wikiSyncStore.abortJob.mockImplementationOnce(() => {
				throw new Error('abort generic');
			});
			readJsonBody.mockResolvedValueOnce({ job_id: 'job-1' });
			const abortGeneric = mockRes();
			await handler({ method: 'POST', url: '/api/wiki-sync/abort' }, abortGeneric);
			expect(abortGeneric.statusCode).toBe(500);
			expect(jsonBody(abortGeneric).error).toBe('abort generic');
		});

		it('parseQuery decode les query params wiki-sync', async () => {
			auth.requireSession.mockReturnValue({ username: 'admin', isDefault: false });
			const wikiSyncStore = {
				startJob: jest.fn(),
				getStatus: jest.fn().mockReturnValue({ status: 'idle' }),
				abortJob: jest.fn(),
			};
			handler = createRequestHandler({
				auth,
				sendJson,
				readJsonBody,
				sendUnauthorized,
				sendHtml,
				sendAsset,
				loadSummary,
				loadContacts,
				loadMaterials,
				guildActions,
				authPayload,
				faviconPath: '/tmp/favicon.ico',
				i18nDir,
				i18nFiles: new Set(['en.json']),
				fsApi,
				wikiSyncStore,
			});
			await handler({ method: 'GET', url: '/api/wiki-sync/status?job_id=abc&empty=' }, mockRes());
			expect(wikiSyncStore.getStatus).toHaveBeenCalledWith(
				expect.anything(),
				auth,
				expect.objectContaining({ job_id: 'abc', empty: '' }),
			);
		});

		it('isSpaDocumentRequest exclut POST et chemins statiques', async () => {
			const post = mockRes();
			await handler({ method: 'POST', url: '/settings' }, post);
			expect(sendUnauthorized).toHaveBeenCalled();

			auth.requireSession.mockReturnValue(null);
			const api = mockRes();
			await handler({ method: 'GET', url: '/api/unknown-public' }, api);
			expect(sendUnauthorized).toHaveBeenCalled();
		});
	});
});
