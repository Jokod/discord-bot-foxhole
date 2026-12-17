'use strict';

const mongoose = require('mongoose');
const { sendAlert } = require('./alerts.js');
const { adminT } = require('./adminI18n.js');

/** Failed startup connection attempts before the first alert is sent. */
const MONGO_ALERT_AFTER_ATTEMPTS = 3;

/** A MongoDB drop that heals within this delay is not worth an alert. */
const MONGO_DISCONNECT_GRACE_MS = 30_000;

const MONGOOSE_CONNECTED = 1;

let processHooksRegistered = false;
let mongoHooksRegistered = false;

/**
 * @param {unknown} reason
 * @returns {boolean}
 */
function isDiscordApiError(reason) {
	return typeof reason?.name === 'string' && reason.name.startsWith('DiscordAPIError');
}

/**
 * Alerts for crashes. Register once, as early as possible.
 */
function registerProcessAlerts() {
	if (processHooksRegistered) return;
	processHooksRegistered = true;

	process.on('unhandledRejection', (reason) => {
		console.error(adminT('LOG_UNHANDLED_REJECTION'), reason);
		// Discord API errors (missing access, deleted message, expired interaction...) are caused by
		// guild/user state, not by the bot: logged only.
		if (isDiscordApiError(reason)) return;
		void sendAlert('ALERT_UNHANDLED_REJECTION', { detail: reason?.stack ?? String(reason) });
	});

	process.on('uncaughtException', async (err) => {
		console.error(adminT('LOG_UNCAUGHT_EXCEPTION'), err);
		await sendAlert('ALERT_UNCAUGHT_EXCEPTION', { detail: err?.stack ?? String(err), cooldownMs: 0 });
		process.exit(1);
	});
}

/**
 * Alerts for MongoDB connection loss after the initial connection succeeded.
 * One alert when the connection stays down past the grace delay, one when it is back.
 * Short drops and the driver's own `error` events (logged only) never alert.
 * Registered only once connected, so startup retries use {@link reportMongoStartupAttempt}.
 */
function registerMongoAlerts() {
	if (mongoHooksRegistered) return;
	mongoHooksRegistered = true;

	let graceTimer = null;
	let outageAlerted = false;

	mongoose.connection.on('disconnected', () => {
		console.error(adminT('LOG_MONGO_DISCONNECTED'));
		if (graceTimer) return;
		graceTimer = setTimeout(() => {
			graceTimer = null;
			if (mongoose.connection.readyState === MONGOOSE_CONNECTED) return;
			outageAlerted = true;
			void sendAlert('ALERT_MONGO_DISCONNECTED', { cooldownMs: 0 });
		}, MONGO_DISCONNECT_GRACE_MS);
		graceTimer.unref?.();
	});
	mongoose.connection.on('error', (err) => {
		console.error(adminT('LOG_MONGO_ERROR'), err.message);
	});
	mongoose.connection.on('reconnected', () => {
		console.log(adminT('LOG_MONGO_RECONNECTED'));
		clearTimeout(graceTimer);
		graceTimer = null;
		if (!outageAlerted) return;
		outageAlerted = false;
		void sendAlert('ALERT_MONGO_RECONNECTED', { cooldownMs: 0 });
	});
}

/**
 * Called by the startup retry loop after each failed attempt / once connected.
 * @param {number} attempt 1-based attempt number
 * @param {Error} [error] set on failure
 */
function reportMongoStartupAttempt(attempt, error) {
	if (error) {
		if (attempt === MONGO_ALERT_AFTER_ATTEMPTS) {
			void sendAlert('ALERT_MONGO_UNREACHABLE', { params: { attempts: attempt }, detail: error.message });
		}
		return;
	}
	if (attempt > MONGO_ALERT_AFTER_ATTEMPTS) {
		void sendAlert('ALERT_MONGO_RECOVERED', { params: { attempts: attempt }, cooldownMs: 0 });
	}
}

module.exports = {
	registerProcessAlerts,
	registerMongoAlerts,
	reportMongoStartupAttempt,
};
