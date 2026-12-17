const mockConnectionOn = jest.fn();

const mockConnection = { readyState: 1, on: (...args) => mockConnectionOn(...args) };

jest.mock('mongoose', () => ({ connection: mockConnection }));
jest.mock('../../utils/alerts.js', () => ({ sendAlert: jest.fn().mockResolvedValue(true) }));

const { sendAlert } = require('../../utils/alerts.js');
const {
	registerProcessAlerts,
	registerMongoAlerts,
	reportMongoStartupAttempt,
} = require('../../utils/monitoring.js');

describe('reportMongoStartupAttempt', () => {
	beforeEach(() => sendAlert.mockClear());

	it('stays silent for the first failed attempts', () => {
		reportMongoStartupAttempt(1, new Error('x'));
		reportMongoStartupAttempt(2, new Error('x'));
		expect(sendAlert).not.toHaveBeenCalled();
	});

	it('alerts once on the 3rd failed attempt', () => {
		reportMongoStartupAttempt(3, new Error('ECONNREFUSED'));
		reportMongoStartupAttempt(4, new Error('ECONNREFUSED'));
		expect(sendAlert).toHaveBeenCalledTimes(1);
		expect(sendAlert).toHaveBeenCalledWith('ALERT_MONGO_UNREACHABLE', {
			params: { attempts: 3 },
			detail: 'ECONNREFUSED',
		});
	});

	it('no alert on a first-try success', () => {
		reportMongoStartupAttempt(1);
		expect(sendAlert).not.toHaveBeenCalled();
	});

	it('alerts recovery only after an alert was due', () => {
		reportMongoStartupAttempt(5);
		expect(sendAlert).toHaveBeenCalledWith('ALERT_MONGO_RECOVERED', { params: { attempts: 5 }, cooldownMs: 0 });
	});
});

describe('registerMongoAlerts', () => {
	let handlers;

	beforeAll(() => {
		registerMongoAlerts();
		registerMongoAlerts();
		handlers = Object.fromEntries(mockConnectionOn.mock.calls);
	});

	beforeEach(() => {
		jest.useFakeTimers();
		sendAlert.mockClear();
		mockConnection.readyState = 0;
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
		jest.spyOn(console, 'log').mockImplementation(() => undefined);
	});

	afterEach(() => {
		handlers.reconnected();
		jest.useRealTimers();
		jest.restoreAllMocks();
	});

	it('wires each event once', () => {
		expect(mockConnectionOn).toHaveBeenCalledTimes(3);
	});

	it('driver error events are logged only', () => {
		handlers.error(new Error('ECONNRESET'));
		jest.advanceTimersByTime(60_000);
		expect(sendAlert).not.toHaveBeenCalled();
	});

	it('a short drop that heals within the grace delay sends nothing', () => {
		handlers.disconnected();
		mockConnection.readyState = 1;
		jest.advanceTimersByTime(30_000);
		handlers.reconnected();
		expect(sendAlert).not.toHaveBeenCalled();
	});

	it('a drop that heals before the grace delay and is reconnected sends nothing', () => {
		handlers.disconnected();
		jest.advanceTimersByTime(10_000);
		handlers.reconnected();
		jest.advanceTimersByTime(60_000);
		expect(sendAlert).not.toHaveBeenCalled();
	});

	it('alerts once when down past the grace delay, then once when back', () => {
		handlers.disconnected();
		handlers.disconnected();
		jest.advanceTimersByTime(30_000);
		expect(sendAlert).toHaveBeenCalledTimes(1);
		expect(sendAlert).toHaveBeenCalledWith('ALERT_MONGO_DISCONNECTED', { cooldownMs: 0 });

		handlers.reconnected();
		expect(sendAlert).toHaveBeenCalledTimes(2);
		expect(sendAlert).toHaveBeenLastCalledWith('ALERT_MONGO_RECONNECTED', { cooldownMs: 0 });
	});
});

describe('registerProcessAlerts', () => {
	beforeEach(() => {
		sendAlert.mockClear();
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
	});

	afterEach(() => jest.restoreAllMocks());

	it('wires unhandledRejection and uncaughtException once', async () => {
		const handlers = {};
		const on = jest.spyOn(process, 'on').mockImplementation((event, fn) => {
			handlers[event] = fn;
			return process;
		});
		const exit = jest.spyOn(process, 'exit').mockImplementation(() => undefined);

		registerProcessAlerts();
		registerProcessAlerts();
		expect(on).toHaveBeenCalledTimes(2);
		sendAlert.mockClear();

		const discordErr = Object.assign(new Error('Missing Access'), { name: 'DiscordAPIError[50001]' });
		handlers.unhandledRejection(discordErr);
		expect(sendAlert).not.toHaveBeenCalled();

		handlers.unhandledRejection(new Error('late'));
		handlers.unhandledRejection('plain string');
		expect(sendAlert).toHaveBeenCalledWith('ALERT_UNHANDLED_REJECTION', { detail: expect.stringContaining('late') });
		expect(sendAlert).toHaveBeenCalledWith('ALERT_UNHANDLED_REJECTION', { detail: 'plain string' });

		await handlers.uncaughtException(new Error('fatal'));
		expect(sendAlert).toHaveBeenCalledWith('ALERT_UNCAUGHT_EXCEPTION', { detail: expect.stringContaining('fatal'), cooldownMs: 0 });
		expect(exit).toHaveBeenCalledWith(1);

		await handlers.uncaughtException(undefined);
		expect(sendAlert).toHaveBeenCalledWith('ALERT_UNCAUGHT_EXCEPTION', { detail: 'undefined', cooldownMs: 0 });
	});
});
