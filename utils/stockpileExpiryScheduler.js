const { Stockpile, NotificationSubscription } = require('../data/models.js');
const Translate = require('./translations.js');
const { formatForDisplay } = require('./formatLocation.js');
const { safeEscapeMarkdown } = require('./markdown.js');
const { refreshTrackedStockpileLists } = require('./stockpileListSync.js');
const { sendV2, buildV2Payload, separator } = require('./componentsV2.js');

/** Run every 5 minutes. */
const CHECK_INTERVAL_MS = 5 * 60 * 1000;

/** Reminder thresholds: minutes before expiration. Send when minutesLeft <= threshold and not yet in expiry_reminders_sent. */
const REMINDER_WINDOWS = [
	{ label: '12h', minutes: 12 * 60 },
	{ label: '6h', minutes: 6 * 60 },
	{ label: '1h', minutes: 1 * 60 },
	{ label: '30m', minutes: 30 },
];

const WINDOW_LABEL_KEYS = {
	'12h': 'NOTIFICATION_EXPIRING_IN_12H',
	'6h': 'NOTIFICATION_EXPIRING_IN_6H',
	'1h': 'NOTIFICATION_EXPIRING_IN_1H',
	'30m': 'NOTIFICATION_EXPIRING_IN_30M',
};

/**
 * @param {string} window
 * @param {{ translate: (key: string) => string }} translations
 */
function formatWindowLabel(window, translations) {
	const key = WINDOW_LABEL_KEYS[window];
	return key ? translations.translate(key) : window;
}

/**
 * Find stockpiles that are in a reminder window this run, send one message per subscribed channel,
 * then mark those reminders as sent.
 * @param {import('discord.js').Client} client
 */
async function checkExpiringStockpiles(client) {
	if (process.env.APP_ENV === 'dev') {
		console.log('[stockpileExpiryScheduler] check ran at', new Date().toISOString());
	}

	const now = new Date();
	const nowMs = now.getTime();

	const allStocks = await Stockpile.find({
		deleted: false,
		expiresAt: { $gt: now },
	}).lean();

	if (allStocks.length === 0) return;

	// For each stock, send only the closest due reminder: smallest interval for which minutesLeft <= threshold and not yet in expiry_reminders_sent.
	const toNotify = [];
	const windowsAsc = [...REMINDER_WINDOWS].sort((a, b) => a.minutes - b.minutes);
	for (const s of allStocks) {
		const expiresAt = s.expiresAt instanceof Date ? s.expiresAt : new Date(s.expiresAt);
		const minutesLeft = (expiresAt.getTime() - nowMs) / (60 * 1000);
		if (minutesLeft <= 0) continue;
		const remindersSent = s.expiry_reminders_sent || [];
		for (const window of windowsAsc) {
			if (minutesLeft <= window.minutes && !remindersSent.includes(window.label)) {
				toNotify.push({ stock: s, window: window.label });
				break;
			}
		}
	}

	if (toNotify.length === 0) return;

	if (process.env.APP_ENV === 'dev') {
		console.log('[stockpileExpiryScheduler] sending', toNotify.length, 'reminder(s) at', new Date().toISOString());
	}

	// Group by guild_id for subscriptions
	const byGuild = new Map();
	for (const { stock, window } of toNotify) {
		const key = stock.server_id;
		if (!byGuild.has(key)) byGuild.set(key, []);
		byGuild.get(key).push({ stock, window });
	}

	const subscriptions = await NotificationSubscription.find({
		notification_type: 'stockpile_expiring',
		guild_id: { $in: Array.from(byGuild.keys()) },
	}).lean();

	if (process.env.APP_ENV === 'dev') {
		const subscribedGuilds = new Set(subscriptions.map((s) => s.guild_id));
		for (const gid of byGuild.keys()) {
			if (!subscribedGuilds.has(gid)) {
				console.log('[stockpileExpiryScheduler] no channel subscribed for stockpile_expiring on guild', client?.guilds?.cache?.get(gid)?.name ?? gid);
			}
		}
	}

	for (const sub of subscriptions) {
		const items = byGuild.get(sub.guild_id);
		if (!items || items.length === 0) continue;

		const translations = new Translate(client, sub.guild_id);
		const title = translations.translate('NOTIFICATION_STOCKPILE_EXPIRING_ALERT');
		const byWindow = new Map();
		for (const { stock: s, window } of items) {
			if (!byWindow.has(window)) byWindow.set(window, []);
			byWindow.get(window).push(s);
		}
		const windowOrder = ['30m', '1h', '6h', '12h'];
		/** @type {Array<string|object>} */
		const children = [`**${title}**`];
		for (const window of windowOrder) {
			const stocks = byWindow.get(window);
			if (!stocks?.length) continue;
			const windowLabel = formatWindowLabel(window, translations);
			const lines = stocks.map((s) => {
				const region = safeEscapeMarkdown(formatForDisplay(s.region || ''));
				const city = safeEscapeMarkdown(formatForDisplay(s.city || ''));
				const creator = s.owner_id && s.owner_id !== '0' ? `<@${s.owner_id}> ` : '';
				return translations.translate('NOTIFICATION_STOCKPILE_EXPIRING_LINE', {
					creator,
					id: s.id,
					name: safeEscapeMarkdown(s.name),
					region,
					city,
					window: windowLabel,
				});
			});
			children.push(separator());
			children.push(`**${windowLabel}**\n${lines.join('\n')}`);
		}
		const payload = buildV2Payload({
			children,
			accentColor: 0xE67E22,
		});

		try {
			const channel = await client.channels.fetch(sub.channel_id).catch(() => null);
			if (channel?.isSendable()) {
				await sendV2(channel, payload);
			}
		}
		catch (err) {
			console.warn(`[stockpileExpiryScheduler] reminder not sent (guild ${sub.guild_id}, channel ${sub.channel_id}):`, err.message);
		}
	}

	// Mettre à jour les messages de liste des stocks pour chaque serveur concerné
	const guildIds = Array.from(byGuild.keys());
	await refreshTrackedStockpileLists(client, { guildIds });

	// Mark all due intervals as sent (not just the one we notified), so we don't send 12h/6h/1h on next run.
	const toUpdate = new Map();
	for (const { stock } of toNotify) {
		const id = stock._id.toString();
		if (toUpdate.has(id)) continue;
		const expiresAt = stock.expiresAt instanceof Date ? stock.expiresAt : new Date(stock.expiresAt);
		const minutesLeft = (expiresAt.getTime() - nowMs) / (60 * 1000);
		const remindersSent = stock.expiry_reminders_sent || [];
		const allDueLabels = windowsAsc
			.filter((w) => minutesLeft <= w.minutes && !remindersSent.includes(w.label))
			.map((w) => w.label);
		toUpdate.set(id, allDueLabels);
	}
	for (const [stockId, windows] of toUpdate) {
		await Stockpile.findByIdAndUpdate(stockId, { $addToSet: { expiry_reminders_sent: { $each: windows } } });
	}
}

/** A run older than this is considered hung: the next tick starts a new one instead of waiting forever. */
const STALE_RUN_MS = 2 * CHECK_INTERVAL_MS;

let currentRun = null;

/**
 * Run one check unless the previous one is still running (two overlapping runs would send duplicate reminders).
 * A run stuck for more than STALE_RUN_MS is abandoned so reminders cannot stop until the next restart.
 * @param {import('discord.js').Client} client
 */
async function runCheck(client) {
	if (currentRun) {
		if (Date.now() - currentRun.startedAt < STALE_RUN_MS) return;
		console.warn('[stockpileExpiryScheduler] previous check still running after', STALE_RUN_MS / 1000, 's, starting a new one.');
	}

	const run = { startedAt: Date.now() };
	currentRun = run;
	try {
		await checkExpiringStockpiles(client);
	}
	catch (err) {
		console.error('[stockpileExpiryScheduler]', new Date().toISOString(), err);
	}
	finally {
		if (currentRun === run) currentRun = null;
	}
}

/**
 * Start the expiring stockpile check interval. Call once when the client is ready.
 * Timers are .unref()'d so they do not keep the process alive (avoids Jest / test leaks).
 * @param {import('discord.js').Client} client
 */
function start(client) {
	console.log('Stockpile expiry reminders: running at', new Date().toISOString(), '(check every 5 min, reminders at 12h, 6h, 1h, 30min).');

	const timeoutId = setTimeout(() => {
		void runCheck(client);
	}, 60 * 1000);
	timeoutId.unref();

	const intervalId = setInterval(() => {
		void runCheck(client);
	}, CHECK_INTERVAL_MS);
	intervalId.unref();
}

module.exports = { start, runCheck, checkExpiringStockpiles, formatWindowLabel, WINDOW_LABEL_KEYS };
