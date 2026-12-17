'use strict';

const { getSecurityWarnings } = require('../../.dashboard/lib/securityWarnings');

describe('getSecurityWarnings', () => {
	it('is silent for a local deployment (no public origin)', () => {
		expect(getSecurityWarnings({ env: {}, isDefault: true })).toEqual([]);
	});

	it('is silent for a hardened public deployment', () => {
		expect(getSecurityWarnings({
			env: { DASHBOARD_PUBLIC_ORIGIN: 'https://stats.example.com', DASHBOARD_TRUST_PROXY: '1' },
		})).toEqual([]);
	});

	it('warns about plain http, missing trust proxy and the default account', () => {
		const warnings = getSecurityWarnings({
			env: { DASHBOARD_PUBLIC_ORIGIN: 'http://stats.example.com' },
			isDefault: true,
		});
		expect(warnings).toHaveLength(3);
		expect(warnings[0]).toMatch(/not https/);
		expect(warnings[1]).toMatch(/TRUST_PROXY/);
		expect(warnings[2]).toMatch(/admin\/admin/);
	});

	it('reads process.env by default', () => {
		const prev = process.env.DASHBOARD_PUBLIC_ORIGIN;
		delete process.env.DASHBOARD_PUBLIC_ORIGIN;
		try {
			expect(getSecurityWarnings()).toEqual([]);
		}
		finally {
			if (prev !== undefined) process.env.DASHBOARD_PUBLIC_ORIGIN = prev;
		}
	});
});
