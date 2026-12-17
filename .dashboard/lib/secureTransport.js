'use strict';

/**
 * Whether the dashboard is served over HTTPS: `DASHBOARD_COOKIE_SECURE=1` forces it,
 * `=0` forces it off, otherwise an https `DASHBOARD_PUBLIC_ORIGIN` implies it.
 * Single source of truth for the `Secure` cookie flag and the HSTS header.
 */
function isSecureTransport(env = process.env) {
	const flag = env.DASHBOARD_COOKIE_SECURE;
	if (flag === '1') return true;
	if (flag === '0') return false;
	return String(env.DASHBOARD_PUBLIC_ORIGIN || '').trim().toLowerCase().startsWith('https://');
}

module.exports = { isSecureTransport };
