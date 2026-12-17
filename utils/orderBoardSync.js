const { OrderBoard, OrderLine, TrackedMessage, Operation } = require('../data/models.js');
const Translate = require('./translations.js');
const {
	saveTrackedMessage,
	findTrackedMessage,
} = require('./trackedMessage.js');
const {
	MESSAGE_TYPE_BOARD,
	buildOrderMessagePayload,
} = require('../interactions/embeds/orderBoard.js');
const { sortLinesByPriority } = require('./material-priority.js');
const { createLogThread, deleteOrderLogThread } = require('./orderBoardLog.js');
const { adminT } = require('./adminI18n.js');
const {
	sendV2,
	editOrRepostV2,
} = require('./componentsV2.js');
const { withAsyncLock, trackedLockKey } = require('./asyncLock.js');
const {
	botCanPostInChannel,
	isMissingAccessError,
} = require('./discordAccess.js');

const refreshTimers = new Map();
const REFRESH_DEBOUNCE_MS = 300;
/** Discord REST error code: Unknown Channel. */
const DISCORD_UNKNOWN_CHANNEL = 10003;

function guildLabel(client, guildId) {
	return client?.guilds?.cache?.get(guildId)?.name ?? guildId;
}

/**
 * @param {string} guildId
 * @param {string} boardMongoId
 * @returns {Promise<string>}
 */
async function allocateLineId(guildId, boardMongoId) {
	const updated = await OrderBoard.findOneAndUpdate(
		{ _id: boardMongoId, guild_id: guildId },
		{ $inc: { next_line_number: 1 } },
		{ returnDocument: 'after' },
	);
	if (!updated) throw new Error('Order board not found for line id allocation');
	return String(updated.next_line_number);
}

/**
 * @param {import('discord.js').Client} client
 * @param {object} board
 */
async function buildOrderPayload(client, board) {
	const translations = new Translate(client, board.guild_id);
	const rawLines = await OrderLine.find({
		guild_id: board.guild_id,
		board_id: String(board._id),
	}).lean();
	const lines = sortLinesByPriority(rawLines);

	let operationTitle = null;
	if (board.operation_id) {
		const op = await Operation.findOne({
			guild_id: board.guild_id,
			operation_id: board.operation_id,
		}).lean();
		operationTitle = op?.title || board.operation_id;
	}

	const selectedStillExists = board.selected_line_id
		&& lines.some((l) => String(l.line_id) === String(board.selected_line_id));
	if (lines.length && !selectedStillExists) {
		board.selected_line_id = String(lines[0].line_id);
		await OrderBoard.updateOne({ _id: board._id }, { selected_line_id: board.selected_line_id });
	}
	else if (!lines.length && board.selected_line_id) {
		board.selected_line_id = null;
		await OrderBoard.updateOne({ _id: board._id }, { selected_line_id: null });
	}

	const payload = buildOrderMessagePayload(board, lines, translations, operationTitle);
	return { payload, lines, translations };
}

/**
 * @param {import('discord.js').TextChannel} channel
 * @param {import('discord.js').Client} client
 * @param {object} board
 */
async function bootstrapOrderBoard(channel, client, board) {
	const { payload, translations } = await buildOrderPayload(client, board);
	const msg = await sendV2(channel, payload);
	await saveTrackedMessage(
		board.guild_id,
		channel.id,
		msg.id,
		`${MESSAGE_TYPE_BOARD}:${board._id}`,
		TrackedMessage,
	);
	try {
		await createLogThread(channel, board, translations);
	}
	catch (err) {
		console.error(adminT('LOG_ORDER_LOG_THREAD_FAILED', { guild: guildLabel(client, board.guild_id), board: board._id }), err.message);
	}
	return msg;
}

/**
 * Returned (not a failure) when the channel no longer exists and the board was removed: the sync
 * counts it as `removed`, not as a failure, and it is absent from {@link REFRESH_FAIL_REASON_KEYS}.
 */
const REFRESH_BOARD_REMOVED = 'channel_deleted';

/**
 * Why a refresh did not happen (returned, not thrown), mapped to its operator-message key.
 * Thrown errors are classified by {@link classifyRefreshError}.
 */
const REFRESH_FAIL_REASON_KEYS = Object.freeze({
	invalid_board: 'LOG_ORDER_REASON_INVALID_BOARD',
	board_not_found: 'LOG_ORDER_REASON_BOARD_GONE',
	channel_unavailable: 'LOG_ORDER_REASON_CHANNEL_UNAVAILABLE',
	access_denied: 'LOG_ORDER_REASON_ACCESS_DENIED',
	display_limit: 'LOG_ORDER_REASON_DISPLAY_LIMIT',
	error: 'LOG_ORDER_REASON_ERROR',
});

/**
 * @param {unknown} err
 * @returns {keyof typeof REFRESH_FAIL_REASON_KEYS}
 */
function classifyRefreshError(err) {
	if (isMissingAccessError(err)) return 'access_denied';
	if (err?.code === 'V2_LIMIT_EXCEEDED') return 'display_limit';
	return 'error';
}

/**
 * Refresh a board message and report why nothing was refreshed.
 * @param {import('discord.js').Client} client
 * @param {object} board
 * @param {import('discord.js').TextChannel} [channel]
 * @returns {Promise<{ ok: true } | { ok: false, reason: keyof typeof REFRESH_FAIL_REASON_KEYS | typeof REFRESH_BOARD_REMOVED, detail?: string }>}
 */
async function refreshOrderBoardDetailed(client, board, channel) {
	if (!board?._id || !board?.guild_id) return { ok: false, reason: 'invalid_board' };

	const fresh = await OrderBoard.findById(board._id);
	if (!fresh) return { ok: false, reason: 'board_not_found' };

	let textChannel = channel;
	let fetchError = null;
	if (!textChannel) {
		textChannel = await client.channels.fetch(fresh.channel_id).catch((err) => {
			fetchError = err;
			return null;
		});
	}
	if (fetchError?.code === DISCORD_UNKNOWN_CHANNEL) {
		// Channel deleted while the bot was offline (the channelDelete event was missed).
		await deleteOrderBoard(fresh, null, client);
		console.warn(adminT('LOG_ORDER_BOARD_REMOVED', {
			guild: guildLabel(client, fresh.guild_id),
			board: fresh._id,
			channel: fresh.channel_id,
		}));
		return { ok: false, reason: REFRESH_BOARD_REMOVED };
	}
	if (!textChannel?.isTextBased?.()) {
		return {
			ok: false,
			reason: 'channel_unavailable',
			detail: fetchError ? `${fetchError.code ?? ''} ${fetchError.message}`.trim() : undefined,
		};
	}

	const guild = textChannel.guild
		?? client?.guilds?.cache?.get(fresh.guild_id)
		?? null;
	if (!botCanPostInChannel(textChannel, guild)) {
		console.warn(adminT('LOG_ORDER_ACCESS_DENIED', {
			channel: textChannel.id,
			guild: guildLabel(client, fresh.guild_id),
			board: fresh._id,
		}));
		return { ok: false, reason: 'access_denied' };
	}

	const messageType = `${MESSAGE_TYPE_BOARD}:${fresh._id}`;

	return withAsyncLock(trackedLockKey(fresh.guild_id, messageType), async () => {
		const { payload, translations } = await buildOrderPayload(client, fresh);

		const existing = await findTrackedMessage(textChannel, fresh.guild_id, messageType, {
			model: TrackedMessage,
		});

		let usedFallback = false;
		if (existing) {
			const { message, reposted } = await editOrRepostV2(existing, textChannel, payload);
			if (reposted) {
				usedFallback = true;
				await saveTrackedMessage(
					fresh.guild_id,
					textChannel.id,
					message.id,
					messageType,
					TrackedMessage,
				);
			}
		}
		else {
			usedFallback = true;
			const sent = await sendV2(textChannel, payload);
			await saveTrackedMessage(
				fresh.guild_id,
				textChannel.id,
				sent.id,
				messageType,
				TrackedMessage,
			);
		}

		if (usedFallback && !fresh.log_thread_id) {
			await createLogThread(textChannel, fresh, translations).catch(() => undefined);
		}

		return { ok: true };
	});
}

/**
 * @param {import('discord.js').Client} client
 * @param {object} board
 * @param {import('discord.js').TextChannel} [channel]
 * @returns {Promise<boolean>}
 */
async function refreshOrderBoard(client, board, channel) {
	const result = await refreshOrderBoardDetailed(client, board, channel);
	return result.ok;
}

async function deleteOrderTrackedMessages(guildId, boardMongoId, channel = null, client = null) {
	const messageTypes = [`${MESSAGE_TYPE_BOARD}:${boardMongoId}`];
	const tracked = await TrackedMessage.find({
		server_id: guildId,
		message_type: { $in: messageTypes },
	}).lean();

	const resolvedClient = client ?? channel?.client ?? null;

	if (tracked.length > 0 && (channel?.isTextBased?.() || resolvedClient)) {
		await Promise.all(tracked.map(async (doc) => {
			if (!doc.message_id) return;
			try {
				let textChannel = channel;
				if (doc.channel_id && (!textChannel || textChannel.id !== doc.channel_id) && resolvedClient) {
					textChannel = await resolvedClient.channels.fetch(doc.channel_id).catch(() => null);
				}
				if (!textChannel?.isTextBased?.()) return;
				const msg = await textChannel.messages.fetch(doc.message_id);
				await msg.delete();
			}
			catch {
				// already gone
			}
		}));
	}

	await TrackedMessage.deleteMany({
		server_id: guildId,
		message_type: { $in: messageTypes },
	});
}

/**
 * Removes a board everywhere: lines, log thread, tracked Discord messages, then the board itself.
 * @param {object} board
 * @param {import('discord.js').TextChannel|null} [channel] resolved channel, null when it no longer exists
 * @param {import('discord.js').Client|null} [client]
 * @returns {Promise<object>} the deleted board
 */
async function deleteOrderBoard(board, channel = null, client = null) {
	const resolvedClient = client ?? channel?.client ?? null;

	await OrderLine.deleteMany({ guild_id: board.guild_id, board_id: String(board._id) });
	if (resolvedClient) {
		await deleteOrderLogThread(resolvedClient, board);
	}
	await deleteOrderTrackedMessages(board.guild_id, board._id, channel, resolvedClient);
	await OrderBoard.deleteOne({ _id: board._id });
	return board;
}

function refreshOrderBoardDebounced(client, board, channel) {
	const key = String(board._id);
	const existing = refreshTimers.get(key);
	if (existing) {
		clearTimeout(existing.timer);
		existing.resolve(false);
	}

	return new Promise((resolve) => {
		const timer = setTimeout(async () => {
			refreshTimers.delete(key);
			try {
				resolve(await refreshOrderBoard(client, board, channel));
			}
			catch (err) {
				resolve(false);
				const label = adminT('LOG_ORDER_DEBOUNCED_REFRESH_FAILED', { guild: guildLabel(client, board.guild_id), board: key });
				if (isMissingAccessError(err)) console.warn(label, err.message);
				else console.error(label, err.message);
			}
		}, REFRESH_DEBOUNCE_MS);
		refreshTimers.set(key, { timer, resolve });
	});
}

/**
 * One-line, human-readable explanation of why boards failed, grouped by reason.
 * @param {Array<{ reason: keyof typeof REFRESH_FAIL_REASON_KEYS, board: object, detail?: string }>} failures
 * @param {import('discord.js').Client} client
 * @returns {string}
 */
function explainRefreshFailures(failures, client) {
	const byReason = new Map();
	for (const f of failures) {
		if (!byReason.has(f.reason)) byReason.set(f.reason, []);
		byReason.get(f.reason).push(f);
	}
	return [...byReason.entries()].map(([reason, list]) => {
		const shown = list.slice(0, 3).map((f) => `${guildLabel(client, f.board.guild_id)}/board ${f.board._id}`);
		const more = list.length > shown.length ? adminT('LOG_ORDER_FAIL_MORE', { count: list.length - shown.length }) : '';
		const detail = list[0].detail ? `: ${list[0].detail}` : '';
		return adminT('LOG_ORDER_FAIL_GROUP', {
			count: list.length,
			reason: adminT(REFRESH_FAIL_REASON_KEYS[reason]) + detail,
			boards: shown.join(', ') + more,
		});
	}).join(' | ');
}

/**
 * @param {import('discord.js').Client} client
 */
async function syncAllOrderBoards(client) {
	const boards = await OrderBoard.find({ status: { $in: ['open', 'closed'] } }).lean();
	let ok = 0;
	let fail = 0;
	let accessDenied = 0;
	let removed = 0;
	/** @type {Array<{ reason: keyof typeof REFRESH_FAIL_REASON_KEYS, board: object, detail?: string }>} */
	const failures = [];
	for (const board of boards) {
		try {
			const result = await refreshOrderBoardDetailed(client, board);
			if (result.ok) {
				ok += 1;
			}
			else if (result.reason === REFRESH_BOARD_REMOVED) {
				removed += 1;
			}
			else {
				fail += 1;
				if (result.reason === 'access_denied') accessDenied += 1;
				failures.push({ reason: result.reason, board, detail: result.detail });
			}
		}
		catch (err) {
			fail += 1;
			const reason = classifyRefreshError(err);
			failures.push({ reason, board, detail: reason === 'error' ? err.message : undefined });
			const label = adminT('LOG_ORDER_REFRESH_FAILED', { guild: guildLabel(client, board.guild_id), board: board._id });
			if (reason === 'access_denied') {
				accessDenied += 1;
				console.warn(label, err.message);
			}
			else {
				console.error(label, err.message);
			}
		}
	}
	const extras = (accessDenied > 0 ? adminT('LOG_ORDER_SYNC_NOTE_ACCESS_DENIED', { count: accessDenied }) : '')
		+ (removed > 0 ? adminT('LOG_ORDER_SYNC_NOTE_REMOVED', { count: removed }) : '');
	console.log(adminT('LOG_ORDER_SYNC_DONE', { ok, fail, extras, total: boards.length }));
	if (failures.length) {
		console.warn(adminT('LOG_ORDER_FAIL_SUMMARY', { count: fail, reasons: explainRefreshFailures(failures, client) }));
	}
	return { ok, fail, accessDenied, removed, total: boards.length };
}

module.exports = {
	allocateLineId,
	buildOrderPayload,
	bootstrapOrderBoard,
	refreshOrderBoard,
	refreshOrderBoardDetailed,
	REFRESH_FAIL_REASON_KEYS,
	refreshOrderBoardDebounced,
	deleteOrderTrackedMessages,
	deleteOrderBoard,
	syncAllOrderBoards,
};
