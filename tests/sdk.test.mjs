import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import {
  createRuntimeClient,
  ensureNodeOnPath,
  loadSdk,
  macNodeDirectories,
} from '../src/core/sdk.ts';

test('the SDK helper loads even when the host reports an unresolvable main script', async () => {
  const invoked = process.argv[1];
  // What OpenCode's compiled binary reports: a path that cannot be resolved.
  process.argv[1] = '/$bunfs/root/opencode';
  try {
    const sdk = await loadSdk();
    assert.equal(typeof sdk.CodexSecurity, 'function');
    assert.equal(process.argv[1], '/$bunfs/root/opencode');
    assert.equal(await loadSdk(), sdk);
  } finally {
    process.argv[1] = invoked;
  }
});

/** A directory holding a stand-in `node`. */
async function nodeDirectory(t, installed = true) {
  const directory = await mkdtemp(join(tmpdir(), 'sdk-node-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  if (installed) {
    await writeFile(join(directory, 'node'), '#!/bin/sh\necho v24.15.0\n');
    await chmod(join(directory, 'node'), 0o755);
  }
  return directory;
}

test('macOS looks in Homebrew first on Apple silicon, then where Intel and nodejs.org install', () => {
  assert.deepEqual(macNodeDirectories('arm64'), ['/opt/homebrew/bin', '/usr/local/bin']);
  assert.deepEqual(macNodeDirectories('x64'), ['/usr/local/bin']);
});

test('a Mac without Node on PATH gets the first standard directory that has it, last', async (t) => {
  const [system, missing, homebrew, later] = await Promise.all([
    nodeDirectory(t, false),
    nodeDirectory(t, false),
    nodeDirectory(t),
    nodeDirectory(t),
  ]);
  const environment = { PATH: system };
  const host = { platform: 'darwin', environment, directories: [missing, homebrew, later] };
  // Creating the client a scan uses is what makes Node available to it.
  await (await createRuntimeClient({}, host)).close();
  assert.equal(environment.PATH, [system, homebrew].join(delimiter));
  // Concurrent and repeated lookups add nothing more.
  environment.PATH = system;
  await Promise.all([ensureNodeOnPath(host), ensureNodeOnPath(host)]);
  await ensureNodeOnPath(host);
  assert.equal(environment.PATH, [system, homebrew].join(delimiter));
});

test('PATH is left alone when it has Node, off macOS, and when no Node is installed', async (t) => {
  const [chosen, empty, homebrew] = await Promise.all([
    nodeDirectory(t),
    nodeDirectory(t, false),
    nodeDirectory(t),
  ]);
  for (const [platform, path, directories] of [
    ['darwin', chosen, [homebrew]],
    ['linux', empty, [homebrew]],
    ['darwin', empty, [empty]],
  ]) {
    const environment = { PATH: path };
    await ensureNodeOnPath({ platform, environment, directories });
    assert.equal(environment.PATH, path);
  }
});
