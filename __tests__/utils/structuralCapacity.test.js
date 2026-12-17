'use strict';

/**
 * Structural capacity only (no character budget).
 */

const { MAX_ORDER_LINES, isOrderBoardFull } = require('../../utils/order-limits.js');
const { STOCKPILE_MAX_ACTIVE } = require('../../utils/constants.js');
const { getOrderAddCapacity, ORDER_NEW_LINE_RESERVE_CHARS } = require('../../interactions/embeds/orderBoard.js');
const en = require('../../languages/en.js');
const fr = require('../../languages/fr.js');
const es = require('../../languages/es.js');
const ru = require('../../languages/ru.js');
const zh = require('../../languages/zh-cn.js');

describe('structural capacity', () => {
	it.each([
		['en', en],
		['fr', fr],
		['es', es],
		['ru', ru],
		['zh-cn', zh],
	])('%s expose ORDER_FULL / STOCKPILE_MAX / DISPLAY_UPDATE_FAILED', (_code, L) => {
		expect(L.ORDER_FULL).toMatch(/order create/i);
		expect(L.ORDER_FULL_BANNER).toBeTruthy();
		expect(L.STOCKPILE_MAX_REACHED).toMatch(/stockpile manage/i);
		expect(L.DISPLAY_UPDATE_FAILED).toBeTruthy();
	});

	it('plafonds Discord UI', () => {
		expect(MAX_ORDER_LINES).toBe(50);
		expect(STOCKPILE_MAX_ACTIVE).toBe(15);
		expect(isOrderBoardFull(49)).toBe(false);
		expect(isOrderBoardFull(50)).toBe(true);
	});

	it('getOrderAddCapacity is count-only without translations', () => {
		const board = { _id: 'b1', name: 'OP', kind: 'prod', status: 'open' };
		const lines = Array.from({ length: 40 }, (_, i) => ({
			line_id: String(i + 1),
			name: `Material With A Fairly Long Name ${i + 1}`,
			current: 999999,
			target: 999999,
			priority: 'critical',
		}));
		const cap = getOrderAddCapacity(board, lines);
		expect(cap).toEqual({ count: 40, max: 50, full: false, textFull: false, textLength: null });
		expect(getOrderAddCapacity(board, Array.from({ length: 50 }, (_, i) => ({
			line_id: String(i + 1),
			name: 'x',
			current: 0,
			target: 1,
			priority: 'neutral',
		}))).full).toBe(true);
	});

	it('getOrderAddCapacity is text-aware with translations (no truncation, refuse instead)', () => {
		const translations = { translate: (key) => key };
		const board = { _id: 'b1', name: 'OP', kind: 'prod', status: 'open' };
		const mk = (n, name) => Array.from({ length: n }, (_, i) => ({
			line_id: String(i + 1), name, current: 0, target: 1, priority: 'neutral',
		}));
		const small = getOrderAddCapacity(board, mk(5, 'Bmats'), translations);
		expect(small.full).toBe(false);
		expect(small.textFull).toBe(false);
		expect(small.textLength).toBeGreaterThan(0);

		const big = getOrderAddCapacity(board, mk(40, 'N'.repeat(100)), translations);
		expect(big).toMatchObject({ full: true, textFull: true, count: 40 });

		// Near the budget: still renders, but the reserve for one more line is gone.
		const near = getOrderAddCapacity(board, mk(26, 'N'.repeat(100)), translations);
		expect(near.textLength).not.toBeNull();
		expect(near.textLength).toBeLessThanOrEqual(4000);
		expect(near.textLength + ORDER_NEW_LINE_RESERVE_CHARS > 4000).toBe(near.textFull);

		// Structural limit wins and skips the (costly) render.
		expect(getOrderAddCapacity(board, mk(50, 'x'), translations)).toMatchObject({ full: true, textFull: false, textLength: null });
	});

	it('getOrderAddCapacity treats an already-oversized board as full and rethrows unrelated errors', () => {
		const board = { _id: 'b1', name: 'OP', kind: 'prod', status: 'open' };
		const lines = [{ line_id: '1', name: 'a', current: 0, target: 1, priority: 'neutral' }];
		const hugeText = { translate: (key) => (['ORDER_SUMMARY', 'ORDER_FOOTER'].includes(key) ? 'x'.repeat(2500) : key) };
		const huge = getOrderAddCapacity(board, lines, hugeText);
		expect(huge).toMatchObject({ full: true, textFull: true });
		expect(huge.textLength).toBeNull();

		expect(() => getOrderAddCapacity(board, lines, { translate: () => { throw new Error('i18n broken'); } }))
			.toThrow('i18n broken');
	});
});
