'use strict';

const { execFileSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const GIT_TIMEOUT_MS = 2000;
const FALLBACK_VERSION = 'dev';

/** @type {string | undefined} */
let cached;

/**
 * Release tags are the single source of truth for the version (no version in package.json):
 * 1. `APP_VERSION`, baked into the Docker image from the git tag by the Docker workflow;
 * 2. `git describe --tags` for a local checkout (e.g. "1.0.13-5-gabc1234");
 * 3. "dev" when neither is available.
 * @param {{ env?: NodeJS.ProcessEnv, exec?: typeof execFileSync }} [deps]
 * @returns {string}
 */
function resolveAppVersion({ env = process.env, exec = execFileSync } = {}) {
	const fromEnv = String(env.APP_VERSION ?? '').trim().replace(/^v/i, '');
	if (fromEnv) return fromEnv;

	try {
		const described = String(exec('git', ['describe', '--tags', '--dirty'], {
			cwd: ROOT,
			stdio: ['ignore', 'pipe', 'ignore'],
			timeout: GIT_TIMEOUT_MS,
		})).trim().replace(/^v/i, '');
		return described || FALLBACK_VERSION;
	}
	catch {
		return FALLBACK_VERSION;
	}
}

/** @returns {string} the version of the running app, resolved once. */
function getAppVersion() {
	cached ??= resolveAppVersion();
	return cached;
}

function resetAppVersionForTests() {
	cached = undefined;
}

module.exports = { getAppVersion, resolveAppVersion, resetAppVersionForTests, FALLBACK_VERSION };
