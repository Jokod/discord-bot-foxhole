const { sendAlert, resetAlertsForTests } = require('../../utils/alerts.js');

describe('sendAlert', () => {
	const realFetch = global.fetch;

	beforeEach(() => {
		resetAlertsForTests();
		global.fetch = jest.fn().mockResolvedValue({ ok: true });
		process.env.ALERT_WEBHOOK_URL = 'https://example.test/hook';
	});

	afterEach(() => {
		global.fetch = realFetch;
		delete process.env.ALERT_WEBHOOK_URL;
		jest.restoreAllMocks();
	});

	it('is a no-op without ALERT_WEBHOOK_URL', async () => {
		delete process.env.ALERT_WEBHOOK_URL;
		expect(await sendAlert('ALERT_MONGO_DISCONNECTED')).toBe(false);
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it('posts a translated message with detail, once per key within the cooldown', async () => {
		expect(await sendAlert('ALERT_MONGO_DISCONNECTED', { detail: 'ECONNREFUSED' })).toBe(true);
		expect(await sendAlert('ALERT_MONGO_DISCONNECTED')).toBe(false);
		expect(global.fetch).toHaveBeenCalledTimes(1);
		const body = JSON.parse(global.fetch.mock.calls[0][1].body);
		expect(body.content).toContain('MongoDB disconnected');
		expect(body.content).toContain('ECONNREFUSED');
		expect(body.allowed_mentions).toEqual({ parse: [] });
	});

	it('cooldownMs 0 always sends', async () => {
		await sendAlert('ALERT_MONGO_RECONNECTED', { cooldownMs: 0 });
		await sendAlert('ALERT_MONGO_RECONNECTED', { cooldownMs: 0 });
		expect(global.fetch).toHaveBeenCalledTimes(2);
	});

	it('never throws when fetch fails', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
		global.fetch.mockRejectedValue(new Error('boom'));
		expect(await sendAlert('ALERT_MONGO_DISCONNECTED')).toBe(false);
	});
});
