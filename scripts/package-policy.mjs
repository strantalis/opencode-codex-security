import assert from 'node:assert/strict';

const allowedDocs = new Set([
  'LICENSE',
  'DISCLOSURE',
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'docs/CONFIG.md',
]);

export function assertPackagePolicy(archive, manifest) {
  assert.equal(manifest.private, false, 'Public package readiness must be explicit.');
  assert.deepEqual(manifest.contentPolicy, { class: 'dual-use' });
  assert.deepEqual(manifest.publishConfig, {
    access: 'public',
    registry: 'https://registry.npmjs.org/',
  });
  for (const hook of [
    'preinstall',
    'install',
    'postinstall',
    'prepare',
    'prepublish',
    'prepublishOnly',
    'publish',
    'postpublish',
    'prepack',
    'postpack',
  ]) {
    assert.ok(!Object.hasOwn(manifest.scripts ?? {}, hook), `Forbidden lifecycle hook: ${hook}`);
  }
  assert.equal(
    manifest.license,
    'Apache-2.0',
    'License changes require an explicit maintainer decision.',
  );
  assert.equal(archive.name, 'opencode-codex-security');
  assert.equal(archive.version, manifest.version);
  assert.equal(archive.filename, `opencode-codex-security-${manifest.version}.tgz`);
  assert.ok(
    /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(manifest.version),
    'Unsafe package version.',
  );
  const paths = archive.files.map((file) => file.path);
  assert.ok(paths.includes('LICENSE'), 'Apache 2.0 license must accompany the package.');
  assert.ok(paths.includes('DISCLOSURE'), 'Dual-use disclosure must accompany every version.');
  for (const entry of Object.values(manifest.exports)) {
    assert.ok(paths.includes(entry.replace(/^\.\//, '')), `Missing export: ${entry}`);
  }
  // OpenCode Desktop loads the folder of the manifest it is pointed at, so the entry goes with it.
  if (manifest.exports['./gui-experimental']) {
    assert.equal(manifest.exports['./gui-experimental'], './gui/plugin.toml');
    assert.ok(paths.includes('gui/init.js'), 'Missing Desktop entry: gui/init.js');
  }
  for (const path of paths) {
    assert.ok(
      !path.split('/').some((part) => part.startsWith('.') || !part),
      `Hidden/unsafe path: ${path}`,
    );
    const allowed =
      path === 'package.json' ||
      path === 'gui/plugin.toml' ||
      path === 'gui/init.js' ||
      path === 'dist/tui.js' ||
      allowedDocs.has(path) ||
      /^src\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:ts|tsx)$/.test(path);
    assert.ok(allowed, `File outside package allowlist: ${path}`);
    assert.ok(!/(^|\/)(?:auth|credentials|secrets?)\./i.test(path), `Credential path: ${path}`);
  }
  assert.ok(archive.unpackedSize < 2_000_000, 'Package unexpectedly exceeds 2 MB.');
}
