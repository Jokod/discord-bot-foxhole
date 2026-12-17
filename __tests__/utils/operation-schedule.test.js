const { parseOperationSchedule } = require('../../utils/operation-schedule.js');

describe('parseOperationSchedule', () => {
	it('returns the local timestamp in seconds', () => {
		const expected = Math.floor(new Date(2026, 0, 1, 20, 5, 0).getTime() / 1000);
		expect(parseOperationSchedule('01/01/2026', '20:05')).toEqual({ timestamp: expected });
	});

	it('accepts a single-digit hour', () => {
		const expected = Math.floor(new Date(2026, 4, 1, 7, 30, 0).getTime() / 1000);
		expect(parseOperationSchedule('01/05/2026', '7:30')).toEqual({ timestamp: expected });
	});

	it.each([
		['bad', '20:00'],
		['1/1/2026', '20:00'],
		['01-01-2026', '20:00'],
		[undefined, '20:00'],
	])('rejects the malformed date %s', (date, time) => {
		expect(parseOperationSchedule(date, time)).toEqual({ error: 'date' });
	});

	it.each([
		['31/02/2026'],
		['31/04/2026'],
		['29/02/2025'],
		['00/01/2026'],
		['01/13/2026'],
		['01/01/0050'],
	])('rejects the impossible calendar day %s', (date) => {
		expect(parseOperationSchedule(date, '10:00')).toEqual({ error: 'date' });
	});

	it('accepts 29/02 on a leap year', () => {
		expect(parseOperationSchedule('29/02/2028', '10:00')).toHaveProperty('timestamp');
	});

	it.each([['24:00'], ['23:60'], ['99:99'], ['ab:cd'], ['2000'], [undefined]])('rejects the time %s', (time) => {
		expect(parseOperationSchedule('01/01/2026', time)).toEqual({ error: 'time' });
	});
});
