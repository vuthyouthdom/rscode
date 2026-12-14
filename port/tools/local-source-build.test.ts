import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { portBuiltins } from './shipped-files.ts';
import { rebuildNativeModule } from './app-files.ts';

const root = join(import.meta.dir, '../..');
const product = JSON.parse(readFileSync(join(root, 'port/product.json'), 'utf8'));

test('fork product disables the app update feed even when user settings enable updates', () => {
	expect(product.updateUrl).toBe('');
});

test('stable and development schemas keep extension updates off and signature verification on', () => {
	const core = JSON.parse(readFileSync(join(root, 'native/crates/config/core-settings.json'), 'utf8'));
	const stable = JSON.parse(readFileSync(join(root, 'native/crates/config/core-settings-stable.json'), 'utf8'));
	const port = JSON.parse(readFileSync(join(root, 'native/crates/config/port-settings.json'), 'utf8'));
	for (const schema of [{ ...core, ...port }, { ...core, ...stable, ...port }]) {
		expect(schema['update.mode'].default).toBe('none');
		expect(schema['extensions.autoUpdate'].default).toBe('off');
		expect(schema['extensions.autoCheckUpdates'].default).toBe(false);
		expect(schema['extensions.verifySignature'].default).toBe(true);
	}
});

test('macOS document associations use local data and do not claim default application ownership', () => {
	const types = JSON.parse(readFileSync(join(root, 'port/macos-document-types.json'), 'utf8'));
	expect(types.flatMap((type: any) => type.LSItemContentTypes)).toContain('public.text');
	expect(types.flatMap((type: any) => type.LSItemContentTypes)).toContain('public.folder');
	for (const type of types) {
		expect(type.LSHandlerRank).toBe('Alternate');
		expect(type.CFBundleTypeRole).toBe('Editor');
	}
});

test('packaging refuses missing or wrong-version built-ins and accepts prepared ones', () => {
	const target = `review-test-${crypto.randomUUID()}`;
	const cache = join(root, `native/target/builtInExtensions-${target}`);
	try {
		expect(() => portBuiltins(target)).toThrow('Packaging never downloads extensions');
		expect(existsSync(cache)).toBe(false);
		for (const { name, version } of product.portBuiltInExtensions) {
			mkdirSync(join(cache, name), { recursive: true });
			writeFileSync(join(cache, name, 'package.json'), JSON.stringify({ version }));
		}
		const shipped = portBuiltins(target);
		for (const { name } of product.portBuiltInExtensions) {
			expect(shipped).toContain(join(cache, name));
		}
		writeFileSync(join(cache, product.portBuiltInExtensions[0].name, 'package.json'), '{"version":"wrong"}');
		expect(() => portBuiltins(target)).toThrow('Missing prepared built-in');
	} finally {
		rmSync(cache, { recursive: true, force: true });
	}
});

function fetchFixture(run: (fixture: { folder: string; marker: string; invoke: (allow?: string, metadata?: string) => ReturnType<typeof Bun.spawnSync> }) => void) {
	const temp = mkdtempSync(join(tmpdir(), 'rscode-download-review-'));
	const upstream = join(temp, 'upstream');
	const bin = join(temp, 'bin');
	const folder = join(temp, 'extensions');
	const marker = join(temp, 'network-attempt');
	mkdirSync(upstream);
	mkdirSync(bin);
	writeFileSync(join(upstream, 'product.json'), '{"builtInExtensions":[]}');
	// Every attempted curl stops here, with no network or executable download.
	writeFileSync(join(bin, 'curl'), '#!/bin/sh\nprintf attempted >> "$REVIEW_NETWORK_MARKER"\nif [ -n "$REVIEW_METADATA" ]; then printf "%s" "$REVIEW_METADATA"; exit 0; fi\nexit 99\n', { mode: 0o755 });
	const invoke = (allow = '', metadata = '') => Bun.spawnSync(['/bin/bash', join(root, 'port/tools/fetch-builtin-extensions'), folder, 'darwin-arm64'], {
		env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, VSCODE_SRC: upstream, RSCODE_ALLOW_DOWNLOADS: allow, REVIEW_NETWORK_MARKER: marker, REVIEW_METADATA: metadata },
	});
	try {
		run({ folder, marker, invoke });
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
}

test('missing built-ins never reach curl without explicit opt-in', () => {
	fetchFixture(({ marker, invoke }) => {
		for (const value of ['', '0', 'true']) {
			const result = invoke(value);
			expect(result.exitCode).not.toBe(0);
			expect(result.stderr.toString()).toContain('Refusing to download built-in extension');
			expect(existsSync(marker)).toBe(false);
		}
	});
});

test('cached built-ins need no network permission; changed versions fail closed', () => {
	fetchFixture(({ folder, marker, invoke }) => {
		for (const { name, version } of product.portBuiltInExtensions) {
			mkdirSync(join(folder, name), { recursive: true });
			writeFileSync(join(folder, name, 'package.json'), JSON.stringify({ version }));
		}
		expect(invoke().exitCode).toBe(0);
		expect(existsSync(marker)).toBe(false);
		writeFileSync(join(folder, product.portBuiltInExtensions[0].name, 'package.json'), '{"version":"wrong"}');
		expect(invoke().exitCode).not.toBe(0);
		expect(existsSync(marker)).toBe(false);
	});
});

test('only explicit opt-in reaches the downloader, intercepted locally', () => {
	fetchFixture(({ marker, invoke }) => {
		expect(invoke('1').exitCode).not.toBe(0);
		expect(readFileSync(marker, 'utf8')).toBe('attempted');
	});
});

test('opted-in fetch rejects a non-HTTPS payload URL before a second curl call', () => {
	fetchFixture(({ marker, invoke }) => {
		const result = invoke('1', '{"downloads":{"universal":"http://example.invalid/payload.vsix"}}');
		expect(result.exitCode).not.toBe(0);
		expect(result.stderr.toString()).toContain('Refusing non-HTTPS extension download URL');
		expect(readFileSync(marker, 'utf8')).toBe('attempted');
	});
});

test('notarization refuses implicit credentials before touching a bundle', () => {
	const result = Bun.spawnSync([process.execPath, join(root, 'port/tools/package-app')], {
		cwd: root,
		env: { ...process.env, NOTARIZE: '1', NOTARY_PROFILE: '', IDENTITY: '-' },
	});
	expect(result.exitCode).not.toBe(0);
	expect(result.stderr.toString()).toContain('Notarization requires an explicit NOTARY_PROFILE and Developer ID IDENTITY');
});

test('native module rebuilding refuses npm downloads before reading or copying files', async () => {
	const previous = process.env.RSCODE_ALLOW_DOWNLOADS;
	delete process.env.RSCODE_ALLOW_DOWNLOADS;
	try {
		await expect(rebuildNativeModule('/nonexistent/module.node', '/nonexistent/app', new Map(), [])).rejects.toThrow('Rebuilding native modules requires npm downloads');
	} finally {
		if (previous === undefined) delete process.env.RSCODE_ALLOW_DOWNLOADS;
		else process.env.RSCODE_ALLOW_DOWNLOADS = previous;
	}
});
