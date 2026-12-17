'use strict';

/* global AbortSignal */

const { adminT } = require('./adminI18n.js');

const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000;
const WEBHOOK_TIMEOUT_MS = 10_000;
const MAX_DETAIL_LENGTH = 1500;

const lastSent = new Map();

/**
 * Posts an alert to the Discord webhook in ALERT_WEBHOOK_URL.
 * No-op when the variable is unset. Never throws. Rate-limited per translation key.
 * @param {string} key translation key (ALERT_*), also the dedup key
 * @param {object} [options]
 * @param {Record<string, string|number>} [options.params] values for %placeholders% in the message
 * @param {string} [options.detail] raw technical detail (error message, stack), not translated
 * @param {number} [options.cooldownMs] minimum delay between two alerts with the same key (0 = always send)
 * @returns {Promise<boolean>} true when the webhook accepted the alert
 */
async function sendAlert(key, { params = {}, detail = '', cooldownMs = DEFAULT_COOLDOWN_MS } = {}) {
	const url = process.env.ALERT_WEBHOOK_URL;
	if (!url) return false;

	const now = Date.now();
	if (now - (lastSent.get(key) ?? 0) < cooldownMs) return false;
	lastSent.set(key, now);

	const text = detail
		? `🚨 **${adminT(key, params)}**\n\`\`\`\n${String(detail).slice(0, MAX_DETAIL_LENGTH)}\n\`\`\``
		: `🚨 **${adminT(key, params)}**`;

	try {
		const res = await fetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: 'FoxBot',
				content: text,
				allowed_mentions: { parse: [] },
			}),
			signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
		});
		return res.ok;
	}
	catch (err) {
		console.error(adminT('LOG_ALERT_WEBHOOK_FAILED'), err.message);
		return false;
	}
}

function resetAlertsForTests() {
	lastSent.clear();
}

module.exports = { sendAlert, resetAlertsForTests };
