jest.mock('../../utils/translations.js', () => jest.fn().mockImplementation(() => ({
	translate: (key, vars) => {
		if (vars?.title) return `${key}:${vars.title}`;
		return key;
	},
})));

jest.mock('../../utils/orderBoardLog.js', () => ({
	createLogThread: jest.fn().mockResolvedValue({ id: 'th1' }),
	deleteOrderLogThread: jest.fn().mockResolvedValue(undefined),
}));

const mockSaveTracked = jest.fn().mockResolvedValue(undefined);
const mockEditTracked = jest.fn().mockResolvedValue({ usedFallback: false });
const mockFindTracked = jest.fn().mockResolvedValue(null);
jest.mock('../../utils/trackedMessage.js', () => ({
	saveTrackedMessage: (...args) => mockSaveTracked(...args),
	findTrackedMessage: (...args) => mockFindTracked(...args),
	editTrackedOrFallback: (...args) => mockEditTracked(...args),
}));

const mockFindById = jest.fn();
const mockFindOneAndUpdate = jest.fn();
const mockOrderBoardFind = jest.fn();
const mockOrderBoardUpdateOne = jest.fn().mockResolvedValue({});
const mockOrderBoardDeleteOne = jest.fn().mockResolvedValue({});
const mockOrderLineDeleteMany = jest.fn().mockResolvedValue({});
const mockOrderLineFind = jest.fn();
const mockTrackedFind = jest.fn();
const mockTrackedDeleteMany = jest.fn();
const mockOpFindOne = jest.fn();

jest.mock('../../data/models.js', () => ({
	OrderBoard: {
		findById: (...args) => mockFindById(...args),
		findOneAndUpdate: (...args) => mockFindOneAndUpdate(...args),
		find: (...args) => mockOrderBoardFind(...args),
		updateOne: (...args) => mockOrderBoardUpdateOne(...args),
		deleteOne: (...args) => mockOrderBoardDeleteOne(...args),
	},
	OrderLine: {
		find: (...args) => mockOrderLineFind(...args),
		deleteMany: (...args) => mockOrderLineDeleteMany(...args),
	},
	TrackedMessage: {
		find: (...args) => mockTrackedFind(...args),
		deleteMany: (...args) => mockTrackedDeleteMany(...args),
	},
	Operation: {
		findOne: (...args) => mockOpFindOne(...args),
	},
}));


const { MessageFlags } = require('discord.js');
const { getV2Text } = require('../helpers/v2Payload.js');
function v2TrackedMessage(edit = jest.fn().mockResolvedValue(undefined)) {
	return {
		id: 'msg-tracked',
		edit,
		deletable: true,
		delete: jest.fn().mockResolvedValue(undefined),
		flags: { has: (f) => f === MessageFlags.IsComponentsV2 },
	};
}

const {
	allocateLineId,
	buildOrderPayload,
	bootstrapOrderBoard,
	refreshOrderBoard,
	refreshOrderBoardDetailed,
	refreshOrderBoardDebounced,
	deleteOrderTrackedMessages,
	deleteOrderBoard,
	syncAllOrderBoards,
} = require('../../utils/orderBoardSync.js');
const { createLogThread, deleteOrderLogThread } = require('../../utils/orderBoardLog.js');

describe('orderBoardSync', () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mockFindTracked.mockResolvedValue(null);
		mockOrderLineFind.mockReturnValue({
			lean: () => Promise.resolve([]),
		});
		mockOpFindOne.mockReturnValue({ lean: () => Promise.resolve(null) });
	});

	it('allocateLineId incrémente next_line_number', async () => {
		mockFindOneAndUpdate.mockResolvedValue({ next_line_number: 3 });
		await expect(allocateLineId('g1', 'b1')).resolves.toBe('3');
		expect(mockFindOneAndUpdate).toHaveBeenCalledWith(
			{ _id: 'b1', guild_id: 'g1' },
			{ $inc: { next_line_number: 1 } },
			{ returnDocument: 'after' },
		);
	});

	it('allocateLineId throw si board absent', async () => {
		mockFindOneAndUpdate.mockResolvedValue(null);
		await expect(allocateLineId('g1', 'missing')).rejects.toThrow(/not found/);
	});

	it('bootstrapOrderBoard envoie et tracke le message', async () => {
		const send = jest.fn().mockResolvedValue({ id: 'msg1' });
		const channel = { send, id: 'c1' };
		const board = { _id: 'b1', guild_id: 'g1', name: 'OP', kind: 'prod', status: 'open', page: 0 };
		const client = { traductions: new Map() };

		await bootstrapOrderBoard(channel, client, board);

		expect(send).toHaveBeenCalledWith(expect.objectContaining({
			components: expect.any(Array),
			flags: expect.anything(),
		}));
		expect(send.mock.calls[0][0].content).toBeUndefined();
		expect(send.mock.calls[0][0].embeds).toBeUndefined();
		expect(mockSaveTracked).toHaveBeenCalledWith(
			'g1',
			'c1',
			'msg1',
			'order_board:b1',
			expect.anything(),
		);
	});

	it('refreshOrderBoard édite le message tracké', async () => {
		const board = {
			_id: 'b1',
			guild_id: 'g1',
			channel_id: 'c1',
			name: 'OP',
			kind: 'transfer',
			status: 'open',
			page: 0,
		};
		mockFindById.mockResolvedValue(board);
		const edit = jest.fn().mockResolvedValue(undefined);
		mockFindTracked.mockResolvedValue(v2TrackedMessage(edit));
		const channel = { id: 'c1', isTextBased: () => true, send: jest.fn() };
		const client = { traductions: new Map(), channels: { fetch: jest.fn() } };

		const ok = await refreshOrderBoard(client, board, channel);
		expect(ok).toBe(true);
		expect(mockFindTracked).toHaveBeenCalled();
		expect(edit).toHaveBeenCalledWith(expect.objectContaining({
			components: expect.any(Array),
			flags: expect.anything(),
		}));
	});

	it('refreshOrderBoard cutover legacy: saveTracked après repost', async () => {
		const board = {
			_id: 'b1',
			guild_id: 'g1',
			channel_id: 'c1',
			name: 'OP',
			kind: 'transfer',
			status: 'open',
			page: 0,
			log_thread_id: 'th-existing',
		};
		mockFindById.mockResolvedValue(board);
		const del = jest.fn().mockResolvedValue(undefined);
		mockFindTracked.mockResolvedValue({
			id: 'old',
			delete: del,
			flags: { has: () => false },
		});
		const send = jest.fn().mockResolvedValue({ id: 'msg-new' });
		const channel = { id: 'c1', isTextBased: () => true, send };
		const client = { traductions: new Map(), channels: { fetch: jest.fn() } };

		const ok = await refreshOrderBoard(client, board, channel);
		expect(ok).toBe(true);
		expect(del).toHaveBeenCalled();
		expect(send).toHaveBeenCalled();
		expect(mockSaveTracked).toHaveBeenCalledWith(
			'g1',
			'c1',
			'msg-new',
			'order_board:b1',
			expect.anything(),
		);
		expect(createLogThread).not.toHaveBeenCalled();
	});

	it('refreshOrderBoard retourne false si board absent', async () => {
		mockFindById.mockResolvedValue(null);
		const ok = await refreshOrderBoard({}, { _id: 'x', guild_id: 'g1' });
		expect(ok).toBe(false);
	});

	it('deleteOrderTrackedMessages fetch+delete puis purge DB', async () => {
		mockTrackedFind.mockReturnValue({
			lean: () => Promise.resolve([
				{ message_id: 'm1', channel_id: 'c1' },
			]),
		});
		mockTrackedDeleteMany.mockResolvedValue({});
		const msgDelete = jest.fn().mockResolvedValue(undefined);
		const channel = {
			id: 'c1',
			isTextBased: () => true,
			client: {},
			messages: {
				fetch: jest.fn().mockResolvedValue({ delete: msgDelete }),
			},
		};

		await deleteOrderTrackedMessages('g1', 'b1', channel);

		expect(msgDelete).toHaveBeenCalled();
		expect(mockTrackedDeleteMany).toHaveBeenCalledWith({
			server_id: 'g1',
			message_type: { $in: ['order_board:b1'] },
		});
	});

	it('refreshOrderBoardDebounced résout false si supersédé', async () => {
		jest.useFakeTimers();
		const board = { _id: 'b1', guild_id: 'g1', channel_id: 'c1', name: 'OP', kind: 'prod', status: 'open' };
		mockFindById.mockResolvedValue(board);
		const channel = { id: 'c1', isTextBased: () => true, send: jest.fn().mockResolvedValue({ id: 'msg-new' }) };
		const client = { traductions: new Map() };

		const first = refreshOrderBoardDebounced(client, board, channel);
		const second = refreshOrderBoardDebounced(client, board, channel);
		await jest.runAllTimersAsync();
		await expect(first).resolves.toBe(false);
		await expect(second).resolves.toBe(true);
		jest.useRealTimers();
	});

	describe('buildOrderPayload', () => {
		it('trie les lignes par priorité puis line_id', async () => {
			mockFindTracked.mockResolvedValue(null);
			mockOrderLineFind.mockReturnValue({
				lean: () => Promise.resolve([
					{ line_id: '2', priority: 'low' },
					{ line_id: '1', priority: 'high' },
					{ line_id: '3', priority: 'high' },
				]),
			});
			const board = {
				_id: 'b1',
				guild_id: 'g1',
				name: 'OP',
				kind: 'prod',
				status: 'open',
				page: 0,
				selected_line_id: '1',
			};
			const client = { traductions: new Map() };

			const { lines } = await buildOrderPayload(client, board);

			expect(lines.map((l) => l.line_id)).toEqual(['1', '3', '2']);
		});

		it('utilise le titre opération ou fallback operation_id', async () => {
			mockFindTracked.mockResolvedValue(null);
			mockOrderLineFind.mockReturnValue({ lean: () => Promise.resolve([]) });
			const board = {
				_id: 'b1',
				guild_id: 'g1',
				name: 'OP',
				kind: 'prod',
				status: 'open',
				page: 0,
				operation_id: 'op-42',
			};
			const client = { traductions: new Map() };

			mockOpFindOne.mockReturnValue({ lean: () => Promise.resolve({ title: 'Assault' }) });
			const withTitle = await buildOrderPayload(client, board);
			expect(getV2Text(withTitle.payload)).toContain('Assault');

			mockOpFindOne.mockReturnValue({ lean: () => Promise.resolve(null) });
			const withFallback = await buildOrderPayload(client, board);
			expect(getV2Text(withFallback.payload)).toContain('op-42');
		});

		it('auto-sélectionne la première ligne si sélection invalide', async () => {
			mockFindTracked.mockResolvedValue(null);
			mockOrderLineFind.mockReturnValue({
				lean: () => Promise.resolve([
					{ line_id: '10', priority: 'neutral' },
					{ line_id: '20', priority: 'low' },
				]),
			});
			const board = {
				_id: 'b1',
				guild_id: 'g1',
				name: 'OP',
				kind: 'prod',
				status: 'open',
				page: 0,
				selected_line_id: 'gone',
			};
			const client = { traductions: new Map() };

			await buildOrderPayload(client, board);

			expect(board.selected_line_id).toBe('10');
			expect(mockOrderBoardUpdateOne).toHaveBeenCalledWith(
				{ _id: 'b1' },
				{ selected_line_id: '10' },
			);
		});

		it('efface la sélection quand il n’y a plus de lignes', async () => {
			mockFindTracked.mockResolvedValue(null);
			mockOrderLineFind.mockReturnValue({ lean: () => Promise.resolve([]) });
			const board = {
				_id: 'b1',
				guild_id: 'g1',
				name: 'OP',
				kind: 'prod',
				status: 'open',
				page: 0,
				selected_line_id: '5',
			};
			const client = { traductions: new Map() };

			await buildOrderPayload(client, board);

			expect(board.selected_line_id).toBeNull();
			expect(mockOrderBoardUpdateOne).toHaveBeenCalledWith(
				{ _id: 'b1' },
				{ selected_line_id: null },
			);
		});
	});

	it('bootstrapOrderBoard log console.error si createLogThread échoue', async () => {
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		createLogThread.mockRejectedValueOnce(new Error('thread fail'));
		const send = jest.fn().mockResolvedValue({ id: 'msg1' });
		const channel = { send, id: 'c1' };
		const board = { _id: 'b1', guild_id: 'g1', name: 'OP', kind: 'prod', status: 'open', page: 0 };
		const client = { traductions: new Map() };

		await bootstrapOrderBoard(channel, client, board);

		expect(errSpy).toHaveBeenCalledWith(
			expect.stringContaining('[OrderBoard] log thread failed for guild g1 (board b1):'),
			'thread fail',
		);
		errSpy.mockRestore();
	});

	describe('deleteOrderBoard', () => {
		beforeEach(() => {
			mockTrackedFind.mockReturnValue({ lean: () => Promise.resolve([]) });
			mockTrackedDeleteMany.mockResolvedValue({});
		});

		it('removes lines, log thread, tracked messages and the board', async () => {
			const board = { _id: 'b1', guild_id: 'g1', log_thread_id: 'th1' };
			const client = { channels: { fetch: jest.fn() } };

			await expect(deleteOrderBoard(board, null, client)).resolves.toBe(board);

			expect(mockOrderLineDeleteMany).toHaveBeenCalledWith({ guild_id: 'g1', board_id: 'b1' });
			expect(deleteOrderLogThread).toHaveBeenCalledWith(client, board);
			expect(mockTrackedDeleteMany).toHaveBeenCalledWith({
				server_id: 'g1',
				message_type: { $in: ['order_board:b1'] },
			});
			expect(mockOrderBoardDeleteOne).toHaveBeenCalledWith({ _id: 'b1' });
		});

		it('takes the client from the channel when none is given', async () => {
			const board = { _id: 'b1', guild_id: 'g1' };
			const client = { channels: { fetch: jest.fn() } };

			await deleteOrderBoard(board, { client });

			expect(deleteOrderLogThread).toHaveBeenCalledWith(client, board);
		});

		it('skips the log thread without any client', async () => {
			await deleteOrderBoard({ _id: 'b1', guild_id: 'g1' });

			expect(deleteOrderLogThread).not.toHaveBeenCalled();
			expect(mockOrderBoardDeleteOne).toHaveBeenCalledWith({ _id: 'b1' });
		});
	});

	describe('refreshOrderBoardDetailed channel failures', () => {
		const board = { _id: 'b9', guild_id: 'g1', channel_id: 'c9', name: 'OP', kind: 'prod', status: 'open', page: 0 };
		let warn;

		beforeEach(() => {
			mockFindById.mockResolvedValue(board);
			warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		});

		afterEach(() => warn.mockRestore());

		it('reports the Discord error code when the channel cannot be fetched', async () => {
			const err = Object.assign(new Error('Missing Access'), { code: 50001 });
			const client = { traductions: new Map(), channels: { fetch: jest.fn().mockRejectedValue(err) } };

			await expect(refreshOrderBoardDetailed(client, board)).resolves.toEqual({
				ok: false,
				reason: 'channel_unavailable',
				detail: '50001 Missing Access',
			});
			expect(mockOrderBoardDeleteOne).not.toHaveBeenCalled();
		});

		it('reports an error without code', async () => {
			const client = { traductions: new Map(), channels: { fetch: jest.fn().mockRejectedValue(new Error('boom')) } };

			await expect(refreshOrderBoardDetailed(client, board)).resolves.toEqual({
				ok: false,
				reason: 'channel_unavailable',
				detail: 'boom',
			});
		});

		it('has no detail when the channel resolves to null', async () => {
			const client = { traductions: new Map(), channels: { fetch: jest.fn().mockResolvedValue(null) } };

			await expect(refreshOrderBoardDetailed(client, board)).resolves.toEqual({
				ok: false,
				reason: 'channel_unavailable',
				detail: undefined,
			});
		});

		it('removes the board when Discord says the channel is gone (10003)', async () => {
			const err = Object.assign(new Error('Unknown Channel'), { code: 10003 });
			const client = { traductions: new Map(), channels: { fetch: jest.fn().mockRejectedValue(err) } };

			await expect(refreshOrderBoardDetailed(client, board)).resolves.toEqual({ ok: false, reason: 'channel_deleted' });
			expect(mockOrderBoardDeleteOne).toHaveBeenCalledWith({ _id: 'b9' });
			expect(warn).toHaveBeenCalledWith('[OrderBoard] Board removed for guild g1 (board b9): channel c9 was deleted');
		});

		it('counts removed boards apart from failures and keeps them out of the summary', async () => {
			const err = Object.assign(new Error('Unknown Channel'), { code: 10003 });
			const client = { traductions: new Map(), channels: { fetch: jest.fn().mockRejectedValue(err) } };
			mockOrderBoardFind.mockReturnValue({ lean: () => Promise.resolve([board]) });
			const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

			const result = await syncAllOrderBoards(client);

			expect(result).toEqual({ ok: 0, fail: 0, accessDenied: 0, removed: 1, total: 1 });
			expect(log).toHaveBeenCalledWith('[OrderBoard] syncAllOrderBoards done: ok=0 fail=0 removed=1 total=1');
			expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('Why'));
		});

		it('shows the Discord detail in the sync summary', async () => {
			const err = Object.assign(new Error('Missing Access'), { code: 50001 });
			const client = { traductions: new Map(), channels: { fetch: jest.fn().mockRejectedValue(err) } };
			mockOrderBoardFind.mockReturnValue({ lean: () => Promise.resolve([board]) });
			jest.spyOn(console, 'log').mockImplementation(() => undefined);

			await syncAllOrderBoards(client);

			expect(warn).toHaveBeenCalledWith(
				'[OrderBoard] Why 1 failed: 1× channel deleted or not text-based: 50001 Missing Access [g1/board b9]',
			);
		});
	});

	it('refreshOrderBoard fetch le channel si omis', async () => {
		const board = {
			_id: 'b1',
			guild_id: 'g1',
			channel_id: 'c1',
			name: 'OP',
			kind: 'prod',
			status: 'open',
			page: 0,
		};
		mockFindById.mockResolvedValue(board);
		const channel = { id: 'c1', isTextBased: () => true, send: jest.fn().mockResolvedValue({ id: 'msg-new' }) };
		const fetch = jest.fn().mockResolvedValue(channel);
		const client = { traductions: new Map(), channels: { fetch } };

		const ok = await refreshOrderBoard(client, board);

		expect(fetch).toHaveBeenCalledWith('c1');
		expect(ok).toBe(true);
	});

	it('refreshOrderBoard recrée le log thread après usedFallback', async () => {
		mockFindTracked.mockResolvedValueOnce(null);
		const board = {
			_id: 'b1',
			guild_id: 'g1',
			channel_id: 'c1',
			name: 'OP',
			kind: 'prod',
			status: 'open',
			page: 0,
		};
		mockFindById.mockResolvedValue({ ...board });
		const channel = { id: 'c1', isTextBased: () => true, send: jest.fn().mockResolvedValue({ id: 'msg-new' }) };
		const client = { traductions: new Map() };

		await refreshOrderBoard(client, board, channel);

		expect(createLogThread).toHaveBeenCalledWith(channel, expect.objectContaining({ _id: 'b1' }), expect.anything());
	});

	it('deleteOrderTrackedMessages fetch un autre channel via client', async () => {
		mockTrackedFind.mockReturnValue({
			lean: () => Promise.resolve([
				{ message_id: 'm2', channel_id: 'c2' },
			]),
		});
		const msgDelete = jest.fn().mockResolvedValue(undefined);
		const otherChannel = {
			id: 'c2',
			isTextBased: () => true,
			messages: {
				fetch: jest.fn().mockResolvedValue({ delete: msgDelete }),
			},
		};
		const fetch = jest.fn().mockResolvedValue(otherChannel);
		const client = { channels: { fetch } };

		await deleteOrderTrackedMessages('g1', 'b1', { id: 'c1', isTextBased: () => true }, client);

		expect(fetch).toHaveBeenCalledWith('c2');
		expect(msgDelete).toHaveBeenCalled();
	});

	it('refreshOrderBoardDebounced résout false si refresh échoue', async () => {
		jest.useFakeTimers();
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		mockFindById.mockRejectedValue(new Error('db down'));
		const board = { _id: 'b1', guild_id: 'g1', channel_id: 'c1', name: 'OP', kind: 'prod', status: 'open' };
		const channel = { id: 'c1', isTextBased: () => true, send: jest.fn().mockResolvedValue({ id: 'msg-new' }) };
		const client = { traductions: new Map() };

		const promise = refreshOrderBoardDebounced(client, board, channel);
		await jest.runAllTimersAsync();
		await expect(promise).resolves.toBe(false);
		expect(errSpy).toHaveBeenCalledWith(
			expect.stringContaining('[OrderBoard] debounced refresh failed for guild g1 (board b1):'),
			'db down',
		);
		jest.useRealTimers();
		errSpy.mockRestore();
	});

	it('syncAllOrderBoards compte ok et fail et explique l\'échec dans un log suivant', async () => {
		const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const boards = [
			{ _id: 'b1', guild_id: 'g1', channel_id: 'c1', name: 'A', kind: 'prod', status: 'open', page: 0 },
			{ _id: 'b2', guild_id: 'g2', channel_id: 'c2', name: 'B', kind: 'prod', status: 'open', page: 0 },
		];
		mockOrderBoardFind.mockReturnValue({ lean: () => Promise.resolve(boards) });
		mockFindById
			.mockResolvedValueOnce(boards[0])
			.mockResolvedValueOnce(null);
		const channel = { id: 'c1', isTextBased: () => true, send: jest.fn().mockResolvedValue({ id: 'msg-new' }) };
		const client = {
			traductions: new Map(),
			channels: { fetch: jest.fn().mockResolvedValue(channel) },
		};

		const result = await syncAllOrderBoards(client);

		expect(result).toEqual({ ok: 1, fail: 1, accessDenied: 0, removed: 0, total: 2 });
		expect(logSpy).toHaveBeenCalledWith('[OrderBoard] syncAllOrderBoards done: ok=1 fail=1 total=2');
		expect(warnSpy).toHaveBeenCalledWith(
			'[OrderBoard] Why 1 failed: 1× board no longer exists in the database [g2/board b2]',
		);
		// Explanation comes right after the summary line.
		expect(logSpy.mock.invocationCallOrder[logSpy.mock.calls.findIndex(([m]) => String(m).includes('done:'))])
			.toBeLessThan(warnSpy.mock.invocationCallOrder[0]);
		logSpy.mockRestore();
		warnSpy.mockRestore();
	});

	it('syncAllOrderBoards explique chaque cause (canal, accès, limite V2, erreur) et plafonne la liste', async () => {
		const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const boards = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'].map((id) => ({
			_id: id, guild_id: 'g1', channel_id: 'c1', name: id, kind: 'prod', status: 'open', page: 0,
		}));
		boards.push({ _id: 'bi' });
		mockOrderBoardFind.mockReturnValue({ lean: () => Promise.resolve(boards) });
		mockFindById
			.mockResolvedValueOnce(boards[0])
			.mockResolvedValueOnce(boards[1])
			.mockResolvedValueOnce(boards[2])
			.mockResolvedValueOnce(boards[3])
			.mockResolvedValueOnce(boards[4])
			.mockResolvedValueOnce(boards[5]);
		const client = {
			guilds: { cache: new Map([['g1', { name: 'Guild One' }]]) },
			channels: { fetch: jest.fn()
				.mockResolvedValueOnce({ isTextBased: () => false })
				.mockResolvedValueOnce({ isTextBased: () => false })
				.mockResolvedValueOnce({ isTextBased: () => false })
				.mockResolvedValueOnce({ isTextBased: () => false })
				.mockRejectedValueOnce(new Error('x'))
				.mockResolvedValueOnce({ isTextBased: () => true, id: 'c1', send: jest.fn() }) },
		};
		// b6 reaches the lock → force a V2 limit error from the build step.
		mockOrderLineFind.mockImplementationOnce(() => { throw Object.assign(new Error('too big'), { code: 'V2_LIMIT_EXCEEDED' }); });

		const result = await syncAllOrderBoards(client);

		expect(result.fail).toBe(7);
		const why = warnSpy.mock.calls.map(([m]) => String(m)).find((m) => m.startsWith('[OrderBoard] Why 7 failed:'));
		expect(why).toContain('5× channel deleted or not text-based [Guild One/board b1, Guild One/board b2, Guild One/board b3, +2 more]');
		expect(why).toContain('1× invalid board reference [');
		expect(why).toContain('1× content exceeds the Components V2 limit (4000 text chars / 40 components per message) [Guild One/board b6]');
		logSpy.mockRestore();
		warnSpy.mockRestore();
		errSpy.mockRestore();
	});

	it('syncAllOrderBoards: pas de log d\'explication quand tout réussit, et accès refusé retourné compté', async () => {
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
		const board = { _id: 'b1', guild_id: 'g1', channel_id: 'c1', name: 'A', kind: 'prod', status: 'open', page: 0 };
		mockOrderBoardFind.mockReturnValue({ lean: () => Promise.resolve([board]) });
		mockFindById.mockResolvedValue(board);
		const okChannel = { id: 'c1', isTextBased: () => true, send: jest.fn().mockResolvedValue({ id: 'm1' }) };
		await syncAllOrderBoards({ traductions: new Map(), channels: { fetch: jest.fn().mockResolvedValue(okChannel) } });
		expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('Why'));

		const deniedChannel = {
			id: 'c1',
			isTextBased: () => true,
			guild: { members: { me: {} } },
			permissionsFor: () => ({ has: () => false }),
		};
		const result = await syncAllOrderBoards({ traductions: new Map(), channels: { fetch: jest.fn().mockResolvedValue(deniedChannel) } });
		expect(result).toMatchObject({ fail: 1, accessDenied: 1 });
		expect(warnSpy).toHaveBeenCalledWith('[OrderBoard] Why 1 failed: 1× bot lacks View/Send permission in the channel [g1/board b1]');
		warnSpy.mockRestore();
		logSpy.mockRestore();
	});

	it('syncAllOrderBoards explique une erreur inattendue avec son message', async () => {
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
		mockOrderBoardFind.mockReturnValue({ lean: () => Promise.resolve([{ _id: 'b1', guild_id: 'g1', channel_id: 'c1' }]) });
		mockFindById.mockRejectedValue(new Error('db down'));
		await syncAllOrderBoards({ traductions: new Map(), channels: { fetch: jest.fn() } });
		expect(warnSpy).toHaveBeenCalledWith('[OrderBoard] Why 1 failed: 1× unexpected error: db down [g1/board b1]');
		warnSpy.mockRestore();
		errSpy.mockRestore();
		logSpy.mockRestore();
	});

	it('refreshOrderBoard retourne false sans board._id ou guild_id', async () => {
		expect(await refreshOrderBoard({}, { guild_id: 'g1' })).toBe(false);
		expect(await refreshOrderBoard({}, { _id: 'b1' })).toBe(false);
	});

	it('refreshOrderBoard retourne false si channel non textuel', async () => {
		const board = { _id: 'b1', guild_id: 'g1', channel_id: 'c1', name: 'OP', kind: 'prod', status: 'open', page: 0 };
		mockFindById.mockResolvedValue(board);
		const client = {
			traductions: new Map(),
			channels: { fetch: jest.fn().mockResolvedValue({ isTextBased: () => false }) },
		};
		expect(await refreshOrderBoard(client, board)).toBe(false);
	});

	it('refreshOrderBoard envoie un nouveau message si aucun tracké', async () => {
		const send = jest.fn().mockResolvedValue({ id: 'msg-new' });
		mockFindTracked.mockResolvedValueOnce(null);
		const board = { _id: 'b1', guild_id: 'g1', channel_id: 'c1', name: 'OP', kind: 'prod', status: 'open', page: 0, log_thread_id: 'th1' };
		mockFindById.mockResolvedValue(board);
		const channel = { id: 'c1', isTextBased: () => true, send };
		const client = { traductions: new Map() };

		await refreshOrderBoard(client, board, channel);

		expect(send).toHaveBeenCalledWith(expect.objectContaining({
			components: expect.any(Array),
			flags: expect.anything(),
		}));
		expect(mockSaveTracked).toHaveBeenCalled();
		expect(createLogThread).not.toHaveBeenCalled();
	});

	it('syncAllOrderBoards log erreur si refresh throw', async () => {
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		mockOrderBoardFind.mockReturnValue({
			lean: () => Promise.resolve([{ _id: 'b1', guild_id: 'g1', channel_id: 'c1' }]),
		});
		mockFindById.mockRejectedValue(new Error('boom'));
		const client = { traductions: new Map(), channels: { fetch: jest.fn() } };

		const result = await syncAllOrderBoards(client);

		expect(result).toEqual({ ok: 0, fail: 1, accessDenied: 0, removed: 0, total: 1 });
		expect(errSpy).toHaveBeenCalledWith(
			expect.stringContaining('[OrderBoard] refresh failed for guild g1 (board b1):'),
			'boom',
		);
		errSpy.mockRestore();
	});

	it('syncAllOrderBoards log warn si Missing Access', async () => {
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
		mockOrderBoardFind.mockReturnValue({
			lean: () => Promise.resolve([{ _id: 'b1', guild_id: 'g1', channel_id: 'c1' }]),
		});
		mockFindById.mockRejectedValue(Object.assign(new Error('Missing Access'), { code: 50001 }));
		const client = { traductions: new Map(), channels: { fetch: jest.fn() } };

		const result = await syncAllOrderBoards(client);

		expect(result).toEqual({ ok: 0, fail: 1, accessDenied: 1, removed: 0, total: 1 });
		expect(warnSpy).toHaveBeenCalledWith(
			expect.stringContaining('[OrderBoard] refresh failed'),
			'Missing Access',
		);
		expect(errSpy).not.toHaveBeenCalled();
		expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('access_denied=1'));
		errSpy.mockRestore();
		warnSpy.mockRestore();
		logSpy.mockRestore();
	});

	it('refreshOrderBoard retourne false et warn si botCanPostInChannel refuse', async () => {
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const board = { _id: 'b1', guild_id: 'g1', channel_id: 'c1', name: 'OP', kind: 'prod', status: 'open', page: 0 };
		mockFindById.mockResolvedValue(board);
		const channel = {
			id: 'c1',
			isTextBased: () => true,
			guild: { members: { me: { id: 'bot' } } },
			permissionsFor: () => ({ has: () => false }),
			send: jest.fn(),
		};
		const client = { traductions: new Map(), guilds: { cache: new Map() } };

		await expect(refreshOrderBoard(client, board, channel)).resolves.toBe(false);
		expect(channel.send).not.toHaveBeenCalled();
		expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('access denied'));
		warnSpy.mockRestore();
	});

	it('refreshOrderBoard retourne false si fetch channel reject', async () => {
		const board = { _id: 'b1', guild_id: 'g1', channel_id: 'c1', name: 'OP', kind: 'prod', status: 'open', page: 0 };
		mockFindById.mockResolvedValue(board);
		const client = {
			traductions: new Map(),
			channels: { fetch: jest.fn().mockReturnValue(Promise.reject(new Error('no channel'))) },
		};
		expect(await refreshOrderBoard(client, board)).toBe(false);
	});

	it('deleteOrderTrackedMessages sans channel ni client ne supprime pas Discord', async () => {
		mockTrackedFind.mockReturnValue({
			lean: () => Promise.resolve([{ message_id: 'm1', channel_id: 'c1' }]),
		});
		await deleteOrderTrackedMessages('g1', 'b1');
		expect(mockTrackedDeleteMany).toHaveBeenCalled();
	});

	it('buildOrderPayload conserve selected_line_id valide', async () => {
		mockFindTracked.mockResolvedValue(null);
		mockOrderLineFind.mockReturnValue({
			lean: () => Promise.resolve([
				{ line_id: '10', priority: 'neutral' },
				{ line_id: '20', priority: 'low' },
			]),
		});
		const board = {
			_id: 'b1',
			guild_id: 'g1',
			name: 'OP',
			kind: 'prod',
			status: 'open',
			page: 0,
			selected_line_id: '10',
		};
		await buildOrderPayload({ traductions: new Map() }, board);
		expect(board.selected_line_id).toBe('10');
		expect(mockOrderBoardUpdateOne).not.toHaveBeenCalled();
	});

	it('buildOrderPayload sortLines avec lines null', async () => {
		mockFindTracked.mockResolvedValue(null);
		mockOrderLineFind.mockReturnValue({ lean: () => Promise.resolve(null) });
		const board = {
			_id: 'b1',
			guild_id: 'g1',
			name: 'OP',
			kind: 'prod',
			status: 'open',
			page: 0,
			selected_line_id: '99',
		};
		await buildOrderPayload({ traductions: new Map() }, board);
		expect(mockOrderBoardUpdateOne).toHaveBeenCalledWith(
			{ _id: 'b1' },
			{ selected_line_id: null },
		);
	});

	it('deleteOrderTrackedMessages ignore entrées sans message_id', async () => {
		mockTrackedFind.mockReturnValue({
			lean: () => Promise.resolve([
				{ message_id: null, channel_id: 'c1' },
				{ channel_id: 'c1' },
			]),
		});
		const deleteMsg = jest.fn();
		const channel = {
			id: 'c1',
			isTextBased: () => true,
			messages: { fetch: jest.fn().mockResolvedValue({ delete: deleteMsg }) },
		};
		await deleteOrderTrackedMessages('g1', 'b1', channel);
		expect(deleteMsg).not.toHaveBeenCalled();
		expect(mockTrackedDeleteMany).toHaveBeenCalled();
	});

	it('deleteOrderTrackedMessages fetch channel catch retourne null', async () => {
		mockTrackedFind.mockReturnValue({
			lean: () => Promise.resolve([{ message_id: 'm2', channel_id: 'c2' }]),
		});
		const client = {
			channels: {
				fetch: jest.fn().mockReturnValue(Promise.reject(new Error('no channel'))),
			},
		};
		await deleteOrderTrackedMessages('g1', 'b1', { id: 'c1', isTextBased: () => true }, client);
		expect(mockTrackedDeleteMany).toHaveBeenCalled();
	});

	it('deleteOrderTrackedMessages résout channel alternatif via client', async () => {
		mockTrackedFind.mockReturnValue({
			lean: () => Promise.resolve([{ message_id: 'm1', channel_id: 'c2' }]),
		});
		const deleteMsg = jest.fn().mockResolvedValue(undefined);
		const altChannel = {
			id: 'c2',
			isTextBased: () => true,
			messages: { fetch: jest.fn().mockResolvedValue({ delete: deleteMsg }) },
		};
		const client = { channels: { fetch: jest.fn().mockResolvedValue(altChannel) } };
		await deleteOrderTrackedMessages('g1', 'b1', { id: 'c1', isTextBased: () => true }, client);
		expect(deleteMsg).toHaveBeenCalled();
	});

	it('refreshOrderBoardDebounced exécute le timer callback', async () => {
		jest.useFakeTimers();
		mockFindById.mockResolvedValue({
			_id: 'b1',
			guild_id: 'g1',
			channel_id: 'c1',
		});
		mockFindTracked.mockResolvedValue(null);
		mockOrderLineFind.mockReturnValue({ lean: () => Promise.resolve([]) });
		const channel = { id: 'c1', isTextBased: () => true, send: jest.fn().mockResolvedValue({ id: 'msg-new' }) };
		const client = { traductions: new Map(), channels: { fetch: jest.fn() } };
		const p = refreshOrderBoardDebounced(client, { _id: 'b1', guild_id: 'g1' }, channel);
		jest.runAllTimersAsync();
		await expect(p).resolves.toBe(true);
		jest.useRealTimers();
	});

	it('refreshOrderBoardDebounced resolve false si timer remplacé', async () => {
		jest.useFakeTimers();
		const client = { traductions: new Map(), channels: { fetch: jest.fn() } };
		const board = { _id: 'b1', guild_id: 'g1' };
		const p1 = refreshOrderBoardDebounced(client, board);
		const p2 = refreshOrderBoardDebounced(client, board);
		jest.runAllTimersAsync();
		await expect(p1).resolves.toBe(false);
		await expect(p2).resolves.toBe(false);
		jest.useRealTimers();
	});

	it('refreshOrderBoardDebounced resolve false si refresh throw', async () => {
		jest.useFakeTimers();
		mockFindById.mockRejectedValue(new Error('db down'));
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const client = { traductions: new Map(), channels: { fetch: jest.fn() } };
		const p = refreshOrderBoardDebounced(client, { _id: 'b1', guild_id: 'g1' });
		jest.runAllTimersAsync();
		await expect(p).resolves.toBe(false);
		errSpy.mockRestore();
		jest.useRealTimers();
	});

	it('refreshOrderBoardDebounced warn si Missing Access', async () => {
		jest.useFakeTimers();
		mockFindById.mockRejectedValue(Object.assign(new Error('Missing Access'), { code: 50001 }));
		const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const client = { traductions: new Map(), channels: { fetch: jest.fn() } };
		const p = refreshOrderBoardDebounced(client, { _id: 'b1', guild_id: 'g1' });
		jest.runAllTimersAsync();
		await expect(p).resolves.toBe(false);
		expect(warnSpy).toHaveBeenCalledWith(
			expect.stringContaining('[OrderBoard] debounced refresh failed'),
			'Missing Access',
		);
		expect(errSpy).not.toHaveBeenCalled();
		errSpy.mockRestore();
		warnSpy.mockRestore();
		jest.useRealTimers();
	});

	it('refreshOrderBoard createLogThread catch ignore erreur', async () => {
		createLogThread.mockRejectedValueOnce(new Error('thread fail'));
		mockFindTracked.mockResolvedValueOnce(null);
		const board = {
			_id: 'b1',
			guild_id: 'g1',
			channel_id: 'c1',
			name: 'OP',
			kind: 'prod',
			status: 'open',
			page: 0,
		};
		mockFindById.mockResolvedValue({ ...board });
		const channel = { id: 'c1', isTextBased: () => true, send: jest.fn().mockResolvedValue({ id: 'msg-new' }) };
		const client = { traductions: new Map() };
		await expect(refreshOrderBoard(client, board, channel)).resolves.toBe(true);
	});

	it('deleteOrderTrackedMessages ignore delete message en échec', async () => {
		mockTrackedFind.mockReturnValue({
			lean: () => Promise.resolve([{ message_id: 'm1', channel_id: 'c1' }]),
		});
		const deleteMsg = jest.fn().mockRejectedValue(new Error('gone'));
		const channel = {
			id: 'c1',
			isTextBased: () => true,
			messages: { fetch: jest.fn().mockResolvedValue({ delete: deleteMsg }) },
		};
		await deleteOrderTrackedMessages('g1', 'b1', channel);
		expect(mockTrackedDeleteMany).toHaveBeenCalled();
	});
});
