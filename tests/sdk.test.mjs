import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { project } from './helpers/project.mjs';
import { createRuntimeClient, loadSdk, macPythonFallbacks, pluginPython } from '../src/core/sdk.ts';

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

/** A stand-in interpreter that answers the SDK's readiness probe. */
async function python(directory, name) {
  const path = join(directory, name);
  await writeFile(
    path,
    '#!/bin/sh\nif [ "$1" = "-I" ]; then echo codex-security-python-ok; else echo "Python 3.12.4"; fi\n',
  );
  await chmod(path, 0o755);
  return path;
}

/** A Mac whose app PATH and Codex runtime cache hold no Python, as when Finder starts OpenCode. */
async function finderMac(t) {
  const root = await project(t);
  const empty = await mkdtemp(join(tmpdir(), 'sdk-python-'));
  t.after(() => rm(empty, { recursive: true, force: true }));
  const environment = { PATH: empty, XDG_CACHE_HOME: empty };
  return { root, empty, host: { platform: 'darwin', environment } };
}

test('macOS looks in Homebrew first on Apple silicon, then where Intel and python.org install', () => {
  assert.deepEqual(macPythonFallbacks('arm64'), [
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
  ]);
  assert.deepEqual(macPythonFallbacks('x64'), ['/usr/local/bin/python3']);
});

test('a Mac without Python on PATH uses the first standard location that works', async (t) => {
  const { root, empty, host } = await finderMac(t);
  const installed = await python(empty, 'installed-python');
  const fallbacks = [join(empty, 'missing-python'), installed, await python(empty, 'later-python')];
  assert.equal(await pluginPython(root, {}, undefined, { ...host, fallbacks }), installed);
  // Scans and fixes get the interpreter Setup reports.
  const client = await createRuntimeClient({}, root, undefined, { ...host, fallbacks });
  try {
    assert.equal(client.config.pythonPath, installed);
  } finally {
    await client.close();
  }
});

test('the standard locations never replace an interpreter the user chose', async (t) => {
  const { root, empty, host } = await finderMac(t);
  const fallbacks = [await python(empty, 'installed-python')];
  const missing = join(empty, 'missing-python');
  const { PluginPythonUnavailableError } = await loadSdk();
  await assert.rejects(
    pluginPython(root, { pythonPath: missing }, undefined, { ...host, fallbacks }),
    PluginPythonUnavailableError,
  );
  const chosen = { ...host, environment: { ...host.environment, PYTHON: missing }, fallbacks };
  await assert.rejects(pluginPython(root, {}, undefined, chosen), PluginPythonUnavailableError);
  const client = await createRuntimeClient({}, root, undefined, chosen);
  try {
    assert.equal(client.config.pythonPath, undefined);
  } finally {
    await client.close();
  }
});

test('other systems, and a Mac with no Python at all, keep the SDK error', async (t) => {
  const { root, empty, host } = await finderMac(t);
  const fallbacks = [await python(empty, 'installed-python')];
  const { PluginPythonUnavailableError } = await loadSdk();
  await assert.rejects(
    pluginPython(root, {}, undefined, { ...host, platform: 'linux', fallbacks }),
    PluginPythonUnavailableError,
  );
  const none = { ...host, fallbacks: [join(empty, 'missing-python')] };
  await assert.rejects(pluginPython(root, {}, undefined, none), (error) => {
    assert.ok(error instanceof PluginPythonUnavailableError);
    // The SDK's own account of its search, not the last location tried.
    assert.doesNotMatch(error.message, /missing-python/);
    return true;
  });
  const client = await createRuntimeClient({}, root, undefined, none);
  try {
    assert.equal(client.config.pythonPath, undefined);
  } finally {
    await client.close();
  }
});
