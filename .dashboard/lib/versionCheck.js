'use strict';

const { getAppVersion } = require('../../utils/version.js');

const CACHE_TTL_MS = 60 * 60 * 1000;
const FAILURE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

/** @type {{ at: number, payload: object } | null} */
let cache = null;

function getLocalVersion(version = getAppVersion()) {
	return String(version || '').trim();
}

function normalizeVersion(raw) {
	return String(raw || '').trim().replace(/^v/i, '');
}

function parseGithubRepo(githubUrl) {
	const raw = String(githubUrl || '').trim();
	if (!raw) return null;
	try {
		const u = new URL(raw);
		if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return null;
		const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/');
		if (parts.length < 2 || !parts[0] || !parts[1]) return null;
		return { owner: parts[0], repo: parts[1].replace(/\.git$/i, '') };
	}
	catch {
		return null;
	}
}

/** A released version: "1.2.3", optionally with a pre-release suffix ("1.2.3-rc.1"). */
const RELEASE_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function parseVersion(raw) {
	const [core, ...pre] = normalizeVersion(raw).split('-');
	return {
		core: core.split('.').map((n) => parseInt(n, 10) || 0),
		pre: pre.length ? pre.join('-').split('.') : [],
	};
}

/** Semver precedence: a pre-release ("1.1.0-rc.1") is lower than its release ("1.1.0"). */
function compareSemver(a, b) {
	const va = parseVersion(a);
	const vb = parseVersion(b);
	const len = Math.max(va.core.length, vb.core.length);
	for (let i = 0; i < len; i++) {
		const x = va.core[i] || 0;
		const y = vb.core[i] || 0;
		if (x > y) return 1;
		if (x < y) return -1;
	}
	if (!va.pre.length && !vb.pre.length) return 0;
	if (!va.pre.length) return 1;
	if (!vb.pre.length) return -1;
	const preLen = Math.max(va.pre.length, vb.pre.length);
	for (let i = 0; i < preLen; i++) {
		const x = va.pre[i];
		const y = vb.pre[i];
		if (x === undefined) return -1;
		if (y === undefined) return 1;
		const nx = /^\d+$/.test(x);
		const ny = /^\d+$/.test(y);
		if (nx && ny) {
			if (Number(x) !== Number(y)) return Number(x) > Number(y) ? 1 : -1;
		}
		else if (nx !== ny) {
			return nx ? -1 : 1;
		}
		else if (x !== y) {
			return x > y ? 1 : -1;
		}
	}
	return 0;
}

function noUpdate(local) {
	return {
		local,
		latest: null,
		updateAvailable: false,
		releaseUrl: null,
	};
}

/**
 * @param {object} [opts]
 * @param {string} [opts.githubUrl]
 * @param {typeof fetch} [opts.fetchFn]
 * @param {() => number} [opts.now]
 * @param {number} [opts.cacheTtlMs]
 * @param {string} [opts.version] version of the running app (default: {@link getAppVersion})
 */
async function getVersionStatus(opts = {}) {
	const local = getLocalVersion(opts.version);
	const githubUrl = opts.githubUrl ?? process.env.GITHUB_URL;
	const fetchFn = opts.fetchFn || globalThis.fetch;
	const now = opts.now || Date.now;
	const ttl = opts.cacheTtlMs ?? CACHE_TTL_MS;

	if (!local) return noUpdate('');
	// "dev" or a local git build ("1.0.13-5-gabc1234", "1.0.13-dirty") has no release to compare against.
	if (!RELEASE_VERSION_RE.test(normalizeVersion(local)) || /-(?:\d+-g[0-9a-f]+|dirty)/.test(local)) {
		return noUpdate(local);
	}

	if (cache && (now() - cache.at) < (cache.failed ? Math.min(FAILURE_TTL_MS, ttl) : ttl)) {
		return { ...cache.payload, local };
	}

	// Cache failures briefly: GitHub's unauthenticated limit is 60 req/h per IP.
	const fail = () => {
		const payload = noUpdate(local);
		cache = { at: now(), payload, failed: true };
		return payload;
	};

	const repo = parseGithubRepo(githubUrl);
	if (!repo || typeof fetchFn !== 'function') {
		return noUpdate(local);
	}

	try {
		const url = `https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`;
		const res = await fetchFn(url, {
			headers: {
				Accept: 'application/vnd.github+json',
				'User-Agent': 'FoxBot-Dashboard',
			},
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});
		if (!res.ok) return fail();
		const data = await res.json();
		const tag = normalizeVersion(data.tag_name || data.name);
		if (!tag) return fail();
		const releaseUrl = typeof data.html_url === 'string' && data.html_url
			? data.html_url
			: `https://github.com/${repo.owner}/${repo.repo}/releases/tag/${data.tag_name || tag}`;
		const payload = {
			local,
			latest: tag,
			updateAvailable: compareSemver(tag, local) > 0,
			releaseUrl,
		};
		cache = { at: now(), payload };
		return payload;
	}
	catch {
		return fail();
	}
}

function resetVersionCacheForTests() {
	cache = null;
}

module.exports = {
	CACHE_TTL_MS,
	getLocalVersion,
	normalizeVersion,
	parseGithubRepo,
	compareSemver,
	getVersionStatus,
	resetVersionCacheForTests,
};
