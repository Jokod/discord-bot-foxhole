const { sendAlert, translateAlert, resetAlertsForTests } = require('../../utils/alerts.js');

const LANGS = ['en', 'fr', 'es', 'ru', 'zh-cn'];

describe('translateAlert', () => {
	afterEach(() => {
		delete process.env.LANGUAGE;
	});

	it('defaults to English and replaces placeholders', () => {
		expect(translateAlert('ALERT_MONGO_UNREACHABLE', { attempts: 3 })).toBe('MongoDB unreachable (3 failed attempts)');
	});

	it('uses LANGUAGE and falls back to English when unknown', () => {
		process.env.LANGUAGE = 'fr';
		expect(translateAlert('ALERT_MONGO_DISCONNECTED')).toBe('MongoDB déconnecté');
		process.env.LANGUAGE = 'xx';
		expect(translateAlert('ALERT_MONGO_DISCONNECTED')).toBe('MongoDB disconnected');
	});

	it('returns the key itself when no language defines it', () => {
		expect(translateAlert('ALERT_DOES_NOT_EXIST')).toBe('ALERT_DOES_NOT_EXIST');
	});

	it('falls back to English when the selected language lacks the key', () => {
		jest.isolateModules(() => {
			jest.doMock('../../languages/fr.js', () => ({}));
			const isolated = require('../../utils/alerts.js');
			process.env.LANGUAGE = 'fr';
			expect(isolated.translateAlert('ALERT_MONGO_DISCONNECTED')).toBe('MongoDB disconnected');
		});
		jest.dontMock('../../languages/fr.js');
	});

	it('has every ALERT_* key in every language', () => {
		const enKeys = Object.keys(require('../../languages/en.js')).filter((k) => k.startsWith('ALERT_'));
		expect(enKeys.length).toBeGreaterThan(0);
		for (const lang of LANGS) {
			const keys = Object.keys(require(`../../languages/${lang}.js`));
			for (const key of enKeys) expect(keys).toContain(key);
		}
	});
});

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
