import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { resolveCodexExecutable } from '../src/connector/codex-executable.js';

test('Desktop launches follow the registered package even while older binaries still exist', async (t) => {
  const localAppData = await mkdtemp(join(tmpdir(), 'codex-anywhere-package-'));
  t.after(() => rm(localAppData, { recursive: true, force: true }));
  const cache = join(localAppData, 'OpenAI', 'Codex', 'bin', 'legacy');
  await mkdir(cache, { recursive: true });
  const cached = join(cache, 'codex.exe');
  await writeFile(cached, 'cached');
  let registered = '';
  const options = { platform: 'win32' as const, localAppData, preferDesktopPackage: true,
    desktopPackageLocation: async () => registered };
  for (const version of ['first', 'second']) {
    registered = join(localAppData, version);
    const resources = join(registered, 'app', 'resources');
    await mkdir(resources, { recursive: true });
    const bundled = join(resources, 'codex.exe');
    await writeFile(bundled, version);
    assert.equal(await resolveCodexExecutable('codex', options), bundled);
    assert.equal(await resolveCodexExecutable(cached, options), bundled);
  }
  registered = join(localAppData, 'package-without-bundled-cli');
  assert.equal(await resolveCodexExecutable('codex.exe', options), cached);
  assert.equal(await resolveCodexExecutable('codex', { ...options,
    desktopPackageLocation: async () => { throw new Error('AppX unavailable'); },
  }), cached);
  await rm(cached);
  assert.equal(await resolveCodexExecutable('codex.exe', options), 'codex.exe');
});

test('custom executables, headless mode and other platforms skip Desktop package discovery', async () => {
  let lookups = 0;
  const options = { platform: 'win32' as const, localAppData: '', preferDesktopPackage: true,
    desktopPackageLocation: async () => { lookups++; return ''; } };
  const custom = join(tmpdir(), 'pinned runtime', 'codex.exe');
  assert.equal(await resolveCodexExecutable(custom, options), custom);
  assert.equal(await resolveCodexExecutable('codex-custom', options), 'codex-custom');
  assert.equal(await resolveCodexExecutable('codex', { ...options, preferDesktopPackage: false }), 'codex');
  assert.equal(await resolveCodexExecutable('codex', { ...options, platform: 'linux' }), 'codex');
  assert.equal(lookups, 0);
});

test('Windows Codex Desktop paths are rediscovered after a version directory is replaced', async (t) => {
  const localAppData = await mkdtemp(join(tmpdir(), 'codex-anywhere-bin-'));
  t.after(() => rm(localAppData, { recursive: true, force: true }));
  const root = join(localAppData, 'OpenAI', 'Codex', 'bin');
  const previous = join(root, 'previous', 'codex.exe');
  const current = join(root, 'current', 'codex.exe');
  await mkdir(join(root, 'previous'), { recursive: true });
  await mkdir(join(root, 'current'), { recursive: true });
  await writeFile(previous, 'previous');
  await writeFile(current, 'current');
  await utimes(previous, new Date(1_000), new Date(1_000));
  await utimes(current, new Date(2_000), new Date(2_000));

  assert.equal(await resolveCodexExecutable(previous, { platform: 'win32', localAppData }), current);
  await rm(join(root, 'previous'), { recursive: true, force: true });
  assert.equal(await resolveCodexExecutable(previous, { platform: 'win32', localAppData }), current);
});

test('custom executable commands remain under operator control', async () => {
  assert.equal(await resolveCodexExecutable('codex-custom', {
    platform: 'win32', localAppData: 'C:\\unused',
  }), 'codex-custom');
  assert.equal(await resolveCodexExecutable('/opt/codex/bin/codex', {
    platform: 'linux', localAppData: '',
  }), '/opt/codex/bin/codex');
});
