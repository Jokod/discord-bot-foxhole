const { adminT, resolveAdminLanguage } = require('../../utils/adminI18n.js');

const LANGS = ['en', 'fr', 'es', 'ru', 'zh-cn'];
const adminKeys = (lang) => Object.keys(require(`../../languages/${lang}.js`))
	.filter((k) => k.startsWith('ALERT_') || k.startsWith('LOG_'));
const placeholders = (lang, key) => (require(`../../languages/${lang}.js`)[key].match(/%\w+%/g) ?? []).sort();

describe('resolveAdminLanguage', () => {
	it.each([
		['fr', 'fr'],
		['zh-cn', 'zh-cn'],
		['zh_CN', 'zh-cn'],
		['fr_FR.UTF-8', 'fr'],
		['fr_FR:fr', 'fr'],
		['xx_XX:es', 'es'],
		['RU', 'ru'],
	])('%s -> %s', (raw, expected) => {
		expect(resolveAdminLanguage(raw)).toBe(expected);
	});

	it.each(['', 'C', 'POSIX', 'xx', undefined])('falls back to English for %p', (raw) => {
		expect(resolveAdminLanguage(raw)).toBe('en');
	});

	it('falls back to English when LANGUAGE is not set', () => {
		delete process.env.LANGUAGE;
		try {
			expect(resolveAdminLanguage()).toBe('en');
			expect(resolveAdminLanguage(null)).toBe('en');
		}
		finally {
			process.env.LANGUAGE = 'en';
		}
	});

	it('reads LANGUAGE by default', () => {
		process.env.LANGUAGE = 'es';
		try {
			expect(resolveAdminLanguage()).toBe('es');
		}
		finally {
			process.env.LANGUAGE = 'en';
		}
	});
});

describe('adminT', () => {
	afterEach(() => {
		process.env.LANGUAGE = 'en';
	});

	it('defaults to English and replaces every placeholder occurrence', () => {
		expect(adminT('ALERT_MONGO_UNREACHABLE', { attempts: 3 })).toBe('MongoDB unreachable (3 failed attempts)');
	});

	it('keeps replacement patterns in values literal', () => {
		expect(adminT('LOG_ORDER_BOARD_REMOVED', { guild: 'A$&B$\'C', board: 'b1', channel: 'c1' }))
			.toBe('[OrderBoard] Board removed for server A$&B$\'C (board b1): channel c1 was deleted');
	});

	it('uses LANGUAGE', () => {
		process.env.LANGUAGE = 'fr';
		expect(adminT('ALERT_MONGO_DISCONNECTED')).toBe('MongoDB déconnecté');
	});

	it('returns the key itself when no language defines it', () => {
		expect(adminT('LOG_DOES_NOT_EXIST')).toBe('LOG_DOES_NOT_EXIST');
	});

	it('falls back to English when the selected language lacks the key', () => {
		jest.isolateModules(() => {
			jest.doMock('../../languages/fr.js', () => ({}));
			const isolated = require('../../utils/adminI18n.js');
			process.env.LANGUAGE = 'fr';
			expect(isolated.adminT('ALERT_MONGO_DISCONNECTED')).toBe('MongoDB disconnected');
		});
		jest.dontMock('../../languages/fr.js');
	});

	it('every ALERT_* / LOG_* key exists in every language with the same placeholders', () => {
		const enKeys = adminKeys('en');
		expect(enKeys.length).toBeGreaterThan(0);
		for (const lang of LANGS) {
			expect(adminKeys(lang).sort()).toEqual([...enKeys].sort());
			for (const key of enKeys) {
				expect({ lang, key, vars: placeholders(lang, key) })
					.toEqual({ lang, key, vars: placeholders('en', key) });
			}
		}
	});
});
