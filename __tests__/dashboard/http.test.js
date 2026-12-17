'use strict';

const { Readable } = require('stream');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { createHttpHelpers } = require('../../.dashboard/lib/http');

function mockRes() {
	return {
		statusCode: null,
		headers: null,
		body: null,
		writeHead(status, headers) {
			this.statusCode = status;
			this.headers = headers;
		},
		end(chunk) {
			this.body = chunk;
		},
	};
}

describe('dashboard http helpers', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-http-'));
	const indexPath = path.join(tmp, 'index.html');
	const assetsDir = path.join(tmp, 'assets');
	const warPath = path.join(tmp, 'war-progress.js');

	beforeAll(() => {
		fs.mkdirSync(assetsDir);
		fs.writeFileSync(indexPath, '<html>ok</html>');
		fs.writeFileSync(path.join(assetsDir, 'app.js'), 'console.log(1)');
		fs.writeFileSync(warPath, 'module.exports = {}');
	});

	afterAll(() => {
		fs.rmSync(tmp, { recursive: true, force: true });
	});

	const helpers = createHttpHelpers({
		indexPath,
		assetsDir,
	});

	const iconsDir = path.join(tmp, 'material-icons');
	fs.mkdirSync(iconsDir, { recursive: true });
	fs.writeFileSync(path.join(iconsDir, 'BasicMaterialsIcon.png'), Buffer.from([137, 80, 78, 71]));
	const helpersWithIcons = createHttpHelpers({
		indexPath,
		assetsDir,
		materialIconsDir: iconsDir,
	});

	it('sendJson writes secured json headers', () => {
		const res = mockRes();
		helpers.sendJson(res, 200, { ok: true });
		expect(res.statusCode).toBe(200);
		expect(res.headers['Content-Type']).toContain('application/json');
		expect(res.headers['X-Frame-Options']).toBe('DENY');
		expect(JSON.parse(res.body)).toEqual({ ok: true });
	});

	it('sendJson adds HSTS only when served over https', () => {
		const prev = { o: process.env.DASHBOARD_PUBLIC_ORIGIN, s: process.env.DASHBOARD_COOKIE_SECURE };
		try {
			delete process.env.DASHBOARD_PUBLIC_ORIGIN;
			delete process.env.DASHBOARD_COOKIE_SECURE;
			const plain = mockRes();
			helpers.sendJson(plain, 200, {});
			expect(plain.headers['Strict-Transport-Security']).toBeUndefined();

			process.env.DASHBOARD_PUBLIC_ORIGIN = 'https://stats.example.com';
			const secure = mockRes();
			helpers.sendJson(secure, 200, {});
			expect(secure.headers['Strict-Transport-Security']).toBe('max-age=31536000');

			process.env.DASHBOARD_COOKIE_SECURE = '0';
			const forcedOff = mockRes();
			helpers.sendJson(forcedOff, 200, {});
			expect(forcedOff.headers['Strict-Transport-Security']).toBeUndefined();
		}
		finally {
			if (prev.o === undefined) delete process.env.DASHBOARD_PUBLIC_ORIGIN; else process.env.DASHBOARD_PUBLIC_ORIGIN = prev.o;
			if (prev.s === undefined) delete process.env.DASHBOARD_COOKIE_SECURE; else process.env.DASHBOARD_COOKIE_SECURE = prev.s;
		}
	});

	it('sendUnauthorized returns auth error payload', () => {
		const res = mockRes();
		helpers.sendUnauthorized(res);
		expect(res.statusCode).toBe(401);
		expect(JSON.parse(res.body).code).toBe('error.auth');
	});

	it('sendHtml serves index with CSP', () => {
		const res = mockRes();
		helpers.sendHtml(res);
		expect(res.statusCode).toBe(200);
		expect(res.headers['Content-Security-Policy']).toContain('script-src \'self\'');
		expect(res.headers['Content-Security-Policy']).toContain('sha256-PG9x+1KqJ9AgIB7FzL0YalSXmqEKtvw9Wm9Rb3a9zdU=');
		expect(res.headers['Content-Security-Policy']).toContain('font-src \'self\' data:');
		expect(res.headers['Content-Security-Policy']).not.toContain('jsdelivr');
		expect(res.body).toContain('<html>ok</html>');
	});

	it('sendAsset caches content-hashed assets as immutable, others no-store', () => {
		fs.writeFileSync(path.join(assetsDir, 'index-PCD9qeA6.js'), 'x');
		const hashed = mockRes();
		helpers.sendAsset(hashed, '/assets/index-PCD9qeA6.js');
		expect(hashed.headers['Cache-Control']).toContain('immutable');
		const plain = mockRes();
		helpers.sendAsset(plain, '/assets/app.js');
		expect(plain.headers['Cache-Control']).toBe('no-store');
	});

	it('sendHtml reloads index when the file changes', () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-idx-'));
		const idx = path.join(dir, 'index.html');
		fs.writeFileSync(idx, 'v1');
		const h = createHttpHelpers({ indexPath: idx, assetsDir });
		const a = mockRes();
		h.sendHtml(a);
		expect(a.body).toBe('v1');
		const again = mockRes();
		h.sendHtml(again);
		expect(again.body).toBe('v1');
		fs.writeFileSync(idx, 'v2-longer');
		fs.utimesSync(idx, new Date(), new Date(Date.now() + 5000));
		const b = mockRes();
		h.sendHtml(b);
		expect(b.body).toBe('v2-longer');
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('sendAsset serves files and rejects traversal', () => {
		const ok = mockRes();
		helpers.sendAsset(ok, '/assets/app.js');
		expect(ok.statusCode).toBe(200);
		expect(ok.body.toString()).toBe('console.log(1)');

		const bad = mockRes();
		helpers.sendAsset(bad, '/assets/../index.html');
		expect(bad.statusCode).toBe(404);
	});

	it('sendAsset serves material icons from materialIconsDir', () => {
		const ok = mockRes();
		helpersWithIcons.sendAsset(ok, '/assets/icons/materials/BasicMaterialsIcon.png');
		expect(ok.statusCode).toBe(200);
		expect(ok.headers['Content-Type']).toBe('image/png');
		expect(ok.headers['Cache-Control']).toContain('max-age');

		const encoded = mockRes();
		helpersWithIcons.sendAsset(encoded, '/assets/icons/materials/BasicMaterialsIcon.png');
		expect(encoded.statusCode).toBe(200);

		const traversal = mockRes();
		helpersWithIcons.sendAsset(traversal, '/assets/icons/materials/../app.js');
		expect(traversal.statusCode).toBe(404);

		const missing = mockRes();
		helpersWithIcons.sendAsset(missing, '/assets/icons/materials/Nope.png');
		expect(missing.statusCode).toBe(404);
	});

	it('sendAsset décode %20 et normalise les espaces des icônes matériaux', () => {
		const spacedName = 'Ship With Spaces Icon.png';
		const canonName = 'Ship_With_Spaces_Icon.png';
		fs.writeFileSync(path.join(iconsDir, canonName), Buffer.from([137, 80, 78, 71]));
		const ok = mockRes();
		helpersWithIcons.sendAsset(
			ok,
			`/assets/icons/materials/${encodeURIComponent(spacedName)}`,
		);
		expect(ok.statusCode).toBe(200);
		expect(ok.headers['Content-Type']).toBe('image/png');
	});

	it('sendAsset renvoie 400 si le nom d\'icône est mal encodé', () => {
		const res = mockRes();
		helpersWithIcons.sendAsset(res, '/assets/icons/materials/%E0%A4%A');
		expect(res.statusCode).toBe(400);
		expect(String(res.body)).toContain('Bad request');
	});

	it('sendJson merges extraHeaders', () => {
		const res = mockRes();
		helpers.sendJson(res, 200, { ok: true }, { 'X-Custom': 'yes' });
		expect(res.headers['X-Custom']).toBe('yes');
	});

	it('sendAsset serves unknown extension as octet-stream', () => {
		const binPath = path.join(assetsDir, 'data.bin');
		fs.writeFileSync(binPath, Buffer.from([0, 1, 2]));
		const res = mockRes();
		helpers.sendAsset(res, '/assets/data.bin');
		expect(res.statusCode).toBe(200);
		expect(res.headers['Content-Type']).toBe('application/octet-stream');
	});

	it('sendAsset rejects missing file and directory', () => {
		const missing = mockRes();
		helpers.sendAsset(missing, '/assets/nope.js');
		expect(missing.statusCode).toBe(404);

		const dirRes = mockRes();
		fs.mkdirSync(path.join(assetsDir, 'subdir'), { recursive: true });
		helpers.sendAsset(dirRes, '/assets/subdir');
		expect(dirRes.statusCode).toBe(404);
	});

	it('sendAsset rejects invalid material icon names', () => {
		for (const url of [
			'/assets/icons/materials/',
			'/assets/icons/materials/foo/bar.png',
			'/assets/icons/materials/..png',
		]) {
			const res = mockRes();
			helpersWithIcons.sendAsset(res, url);
			expect(res.statusCode).toBe(404);
		}
	});

	it('sendAsset rejects path traversal via path.join escape', () => {
		const joinSpy = jest.spyOn(path, 'join').mockImplementation((...parts) => {
			if (parts[0] === iconsDir) return '/outside/icon.png';
			return jest.requireActual('path').join(...parts);
		});
		const res = mockRes();
		helpersWithIcons.sendAsset(res, '/assets/icons/materials/icon.png');
		expect(res.statusCode).toBe(404);
		joinSpy.mockRestore();

		const joinSpy2 = jest.spyOn(path, 'join').mockImplementation((...parts) => {
			if (parts[0] === assetsDir) return '/outside/asset.js';
			return jest.requireActual('path').join(...parts);
		});
		const res2 = mockRes();
		helpers.sendAsset(res2, '/assets/app.js');
		expect(res2.statusCode).toBe(404);
		joinSpy2.mockRestore();
	});

	it('sendHtml returns build-required fallback when index missing', () => {
		const missingIndex = createHttpHelpers({
			indexPath: path.join(tmp, 'missing-index.html'),
			assetsDir,
		});
		const res = mockRes();
		missingIndex.sendHtml(res);
		expect(res.body).toContain('Dashboard frontend not built');
	});

	it('sendAsset rejects swagger-ui path outside swaggerAssetsDir', () => {
		const swaggerDir = path.join(tmp, 'swagger-ui-dist');
		fs.mkdirSync(swaggerDir, { recursive: true });
		const actualJoin = path.join.bind(path);
		const joinSpy = jest.spyOn(path, 'join').mockImplementation((...parts) => {
			if (parts[0] === swaggerDir) return '/outside/swagger.css';
			return actualJoin(...parts);
		});
		try {
			const swaggerHelpers = createHttpHelpers({
				indexPath,
				assetsDir,
				swaggerAssetsDir: swaggerDir,
			});
			const res = mockRes();
			swaggerHelpers.sendAsset(res, '/assets/swagger-ui/swagger-ui.css');
			expect(res.statusCode).toBe(404);
		}
		finally {
			joinSpy.mockRestore();
		}
	});

	it('sendAsset serves swagger-ui assets when configured', () => {
		const swaggerDir = path.join(tmp, 'swagger-ui-dist');
		fs.mkdirSync(swaggerDir, { recursive: true });
		fs.writeFileSync(path.join(swaggerDir, 'swagger-ui.css'), 'body{}');
		const swaggerHelpers = createHttpHelpers({
			indexPath,
			assetsDir,
			swaggerAssetsDir: swaggerDir,
		});
		const res = mockRes();
		swaggerHelpers.sendAsset(res, '/assets/swagger-ui/swagger-ui.css');
		expect(res.statusCode).toBe(200);
		expect(res.headers['Content-Type']).toContain('text/css');
		expect(res.headers['Cache-Control']).toContain('max-age');
	});

	it('readJsonBody parses, rejects invalid json and oversized body', async () => {
		const empty = Readable.from([]);
		await expect(helpers.readJsonBody(empty)).resolves.toEqual({});

		const good = Readable.from([Buffer.from('{"a":1}')]);
		await expect(helpers.readJsonBody(good)).resolves.toEqual({ a: 1 });

		const bad = Readable.from([Buffer.from('{nope')]);
		await expect(helpers.readJsonBody(bad)).rejects.toMatchObject({ status: 400, code: 'AUTH_JSON' });

		const huge = Readable.from([Buffer.alloc(100)]);
		await expect(helpers.readJsonBody(huge, 10)).rejects.toMatchObject({ status: 413, code: 'AUTH_BODY_LARGE' });
	});
});
