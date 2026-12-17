const {
	getAppVersion,
	resolveAppVersion,
	resetAppVersionForTests,
	FALLBACK_VERSION,
} = require('../../utils/version.js');

describe('resolveAppVersion', () => {
	it('uses APP_VERSION and strips a leading v', () => {
		const exec = jest.fn();
		expect(resolveAppVersion({ env: { APP_VERSION: ' v1.2.3 ' }, exec })).toBe('1.2.3');
		expect(resolveAppVersion({ env: { APP_VERSION: '1.1.0-rc.1' }, exec })).toBe('1.1.0-rc.1');
		expect(exec).not.toHaveBeenCalled();
	});

	it('falls back to git describe when APP_VERSION is empty or unset', () => {
		const exec = jest.fn().mockReturnValue('v1.0.13-5-gabc1234\n');
		expect(resolveAppVersion({ env: { APP_VERSION: '' }, exec })).toBe('1.0.13-5-gabc1234');
		expect(resolveAppVersion({ env: {}, exec })).toBe('1.0.13-5-gabc1234');
		expect(exec).toHaveBeenCalledWith('git', ['describe', '--tags', '--dirty'], expect.objectContaining({ timeout: 2000 }));
	});

	it('falls back to "dev" when git is missing or prints nothing', () => {
		expect(resolveAppVersion({ env: {}, exec: () => { throw new Error('git: not found'); } })).toBe(FALLBACK_VERSION);
		expect(resolveAppVersion({ env: {}, exec: () => '  \n' })).toBe(FALLBACK_VERSION);
	});

	it('runs the real git describe without throwing', () => {
		expect(typeof resolveAppVersion({ env: {} })).toBe('string');
	});
});

describe('getAppVersion', () => {
	const prev = process.env.APP_VERSION;

	beforeEach(() => resetAppVersionForTests());

	afterAll(() => {
		if (prev === undefined) delete process.env.APP_VERSION;
		else process.env.APP_VERSION = prev;
		resetAppVersionForTests();
	});

	it('resolves once and caches', () => {
		process.env.APP_VERSION = '9.9.9';
		expect(getAppVersion()).toBe('9.9.9');
		process.env.APP_VERSION = '1.0.0';
		expect(getAppVersion()).toBe('9.9.9');
	});
});
