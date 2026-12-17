'use strict';

const { avatarUrl, discordFetch } = require('../../utils/discordRest');

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const FETCH_TIMEOUT_MS = 5000;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_CONTENT_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/** @type {Map<string, { at: number, body: Buffer, contentType: string }>} insertion-ordered → oldest first */
const cache = new Map();
const inflight = new Map();

function cacheSet(userId, entry) {
	cache.delete(userId);
	cache.set(userId, entry);
	while (cache.size > CACHE_MAX_ENTRIES) {
		cache.delete(cache.keys().next().value);
	}
}

function isDiscordUserId(id) {
	return typeof id === 'string' && /^\d{17,20}$/.test(id);
}

function proxyAvatarUrl(userId) {
	return isDiscordUserId(userId) ? `/api/avatar/${userId}` : null;
}

function withProxyAvatar(user) {
	if (!user?.user_id) return user;
	return {
		...user,
		avatar_url: user.avatar_url ? proxyAvatarUrl(user.user_id) : null,
	};
}

async function resolveUpstreamAvatarUrl(userId) {
	const res = await discordFetch(`/users/${userId}`);
	if (!res.ok) return null;
	return avatarUrl(res.data);
}

async function fetchAvatarBytes(upstreamUrl) {
	try {
		const res = await fetch(upstreamUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
		if (!res.ok) return null;
		const contentType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
		if (!ALLOWED_CONTENT_TYPES.has(contentType)) return null;
		const body = Buffer.from(await res.arrayBuffer());
		if (body.length > MAX_AVATAR_BYTES) return null;
		return { body, contentType };
	}
	catch {
		return null;
	}
}

/** Resolve + download once per user even when several requests arrive together. */
function loadAvatar(userId) {
	let pending = inflight.get(userId);
	if (!pending) {
		pending = (async () => {
			const upstream = await resolveUpstreamAvatarUrl(userId);
			if (!upstream) return { status: 404 };
			const img = await fetchAvatarBytes(upstream);
			return img ? { status: 200, img } : { status: 502 };
		})().finally(() => inflight.delete(userId));
		inflight.set(userId, pending);
	}
	return pending;
}

async function serveAvatar(userId, res) {
	if (!isDiscordUserId(userId)) {
		res.writeHead(400, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
		res.end('Bad request');
		return;
	}

	const cached = cache.get(userId);
	if (cached && (Date.now() - cached.at) < CACHE_TTL_MS) {
		res.writeHead(200, {
			'Content-Type': cached.contentType,
			'Cache-Control': 'public, max-age=86400',
			'X-Content-Type-Options': 'nosniff',
		});
		res.end(cached.body);
		return;
	}

	const result = await loadAvatar(userId);
	if (result.status !== 200) {
		const body = result.status === 404 ? 'Not found' : 'Upstream error';
		res.writeHead(result.status, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
		res.end(body);
		return;
	}

	cacheSet(userId, { at: Date.now(), ...result.img });
	res.writeHead(200, {
		'Content-Type': result.img.contentType,
		'Cache-Control': 'public, max-age=86400',
		'X-Content-Type-Options': 'nosniff',
	});
	res.end(result.img.body);
}

function resetAvatarCacheForTests() {
	cache.clear();
	inflight.clear();
}

module.exports = {
	CACHE_MAX_ENTRIES,
	isDiscordUserId,
	proxyAvatarUrl,
	withProxyAvatar,
	serveAvatar,
	resetAvatarCacheForTests,
};
