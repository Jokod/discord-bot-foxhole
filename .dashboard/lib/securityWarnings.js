'use strict';

/**
 * Startup warnings for deployments that look exposed to the Internet
 * (a public origin is configured). Pure: returns the messages, the caller logs them.
 * @param {{ env?: NodeJS.ProcessEnv, isDefault?: boolean }} [opts]
 * @returns {string[]}
 */
function getSecurityWarnings({ env = process.env, isDefault = false } = {}) {
	const origin = String(env.DASHBOARD_PUBLIC_ORIGIN || '').trim();
	if (!origin) return [];

	const warnings = [];
	if (!origin.toLowerCase().startsWith('https://')) {
		warnings.push('DASHBOARD_PUBLIC_ORIGIN is not https:// — passwords and session cookies travel in clear text.');
	}
	if (env.DASHBOARD_TRUST_PROXY !== '1') {
		warnings.push('DASHBOARD_TRUST_PROXY is not 1 — behind a reverse proxy every client shares the proxy address: '
			+ 'login rate limits are shared and the default admin login is refused for everyone.');
	}
	if (isDefault) {
		warnings.push('The default admin/admin account is still active and is refused from non-local addresses: '
			+ 'change the password from the local network, or delete the dashboard_auth credentials document and restart with DASHBOARD_ADMIN_PASSWORD.');
	}
	return warnings;
}

module.exports = { getSecurityWarnings };
