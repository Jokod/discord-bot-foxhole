const DATE_PATTERN = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

/**
 * Parse a `DD/MM/YYYY` date and a `HH:MM` time (server local time) into a Unix timestamp in seconds.
 * Calendar overflow (31/02, 29/02 on a non-leap year) is rejected instead of rolling into the next month.
 * @param {string} dateField
 * @param {string} timeField
 * @returns {{ timestamp: number } | { error: 'date' | 'time' }}
 */
function parseOperationSchedule(dateField, timeField) {
	const dateMatch = DATE_PATTERN.exec(String(dateField ?? ''));
	if (!dateMatch) {
		return { error: 'date' };
	}

	const timeMatch = TIME_PATTERN.exec(String(timeField ?? ''));
	if (!timeMatch || Number(timeMatch[1]) > 23 || Number(timeMatch[2]) > 59) {
		return { error: 'time' };
	}

	const day = Number(dateMatch[1]);
	const month = Number(dateMatch[2]);
	const year = Number(dateMatch[3]);
	const date = new Date(year, month - 1, day, Number(timeMatch[1]), Number(timeMatch[2]), 0);
	const sameCalendarDay = date.getFullYear() === year
		&& date.getMonth() === month - 1
		&& date.getDate() === day;
	if (!sameCalendarDay) {
		return { error: 'date' };
	}

	return { timestamp: Math.floor(date.getTime() / 1000) };
}

module.exports = { parseOperationSchedule };
