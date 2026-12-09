import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = fileURLToPath(new URL('..', import.meta.url));
const runtime = join(root, '.runtime');
await mkdir(runtime, { recursive: true });
// A consumer below the checkout could silently resolve missing dependencies
// from the checkout's developer node_modules, hiding packaging regressions.
const temporary = await mkdtemp(join(tmpdir(), 'opencode-security-package-'));
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, env: process.env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}
// Temporary: @opencode/util pins cross-spawn 7.0.6 exactly and pulls tar <8
// through pacote and node-gyp, so a consumer install cannot avoid these
// advisories, and our package.json overrides do not reach consumers. The
// cross-spawn issues affect Windows only, and the plugin never loads the
// @opencode/util modules that use tar or cross-spawn (it imports only
// util/hash and util/runtime-import). Remove each entry once @opencode/util
// ships fixed versions; the audit prints a note when an entry is no longer needed.
const consumerAuditAllowlist = {
  'cross-spawn': ['GHSA-ghv9-86vm-4v8m', 'GHSA-m6qr-m48x-3xhh', 'GHSA-w3gc-668g-rf8f'],
  tar: [
    'GHSA-25mm-r35j-6hgm',
    'GHSA-mhqm-9wj8-w7r4',
    'GHSA-jmj2-9c5q-vw73',
    'GHSA-hqgx-p3r3-2cfg',
    'GHSA-gvrf-jx37-rjv5',
    'GHSA-6wwr-g865-f46r',
    'GHSA-4pf9-5fpx-xmr6',
    'GHSA-3wwj-8j6r-q339',
    'GHSA-98v3-7xjr-fg83',
    'GHSA-wpwg-r92p-fjjh',
    'GHSA-rgjp-p5j7-w36x',
    'GHSA-qv2w-fc3h-pm27',
    'GHSA-mpg7-vg3p-wc3m',
    'GHSA-ffhw-4r4q-5cwv',
    'GHSA-7c32-79xj-j3jp',
    'GHSA-72fp-85cc-g945',
    'GHSA-xm6h-2993-3ch9',
    'GHSA-9hmx-4f52-v64x',
    'GHSA-9239-v992-p74f',
    'GHSA-5qxq-cgm8-6j7r',
    'GHSA-343g-5v7x-x325',
  ],
};
function auditConsumer(consumer) {
  const result = spawnSync('npm', ['audit', '--prefix', consumer, '--omit=dev', '--json'], {
    cwd: root,
    env: process.env,
    encoding: 'utf8',
  });
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    assert.fail(`npm audit did not return JSON:\n${result.stderr || result.stdout}`);
  }
  assert.ok(!report.error, `npm audit failed: ${JSON.stringify(report.error)}`);
  const blocking = [];
  const seen = new Set();
  for (const [name, vulnerability] of Object.entries(report.vulnerabilities ?? {})) {
    for (const advisory of vulnerability.via) {
      if (typeof advisory !== 'object') continue;
      if (advisory.severity !== 'high' && advisory.severity !== 'critical') continue;
      const id = advisory.url?.split('/').pop();
      if (consumerAuditAllowlist[name]?.includes(id)) {
        seen.add(`${name} ${id}`);
        continue;
      }
      blocking.push(`${name}: [${advisory.severity}] ${advisory.title} (${advisory.url})`);
    }
  }
  for (const [name, ids] of Object.entries(consumerAuditAllowlist))
    for (const id of ids)
      if (!seen.has(`${name} ${id}`))
        console.log(`Consumer audit: allowlisted ${name} ${id} no longer reported; remove it.`);
  assert.deepEqual(blocking, [], 'High or critical advisories in the consumer install.');
  if (seen.size) console.log(`Consumer audit: ${seen.size} allowlisted advisories skipped.`);
}
try {
  for (let parent = dirname(await realpath(temporary)); ; parent = dirname(parent)) {
    let hasModules = false;
    try {
      await access(join(parent, 'node_modules'));
      hasModules = true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    assert.ok(!hasModules, 'Choose a neutral TMPDIR without ancestor node_modules.');
    if (parent === dirname(parent)) break;
  }
  const archiveArgument = process.argv.indexOf('--archive');
  let archivePath;
  if (archiveArgument >= 0) {
    assert.ok(process.argv[archiveArgument + 1], 'Provide the tarball path after --archive.');
    archivePath = resolve(process.argv[archiveArgument + 1]);
  } else {
    const [archive] = JSON.parse(
      run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', temporary]),
    );
    archivePath = join(temporary, archive.filename);
  }
  const consumer = join(temporary, 'consumer');
  run('npm', [
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--prefix',
    consumer,
    archivePath,
  ]);
  // The consumer resolves transitive dependencies afresh; audit that tree too.
  auditConsumer(consumer);
  const packageRoot = join(consumer, 'node_modules', 'opencode-codex-security');
  process.stdout.write(run(process.execPath, ['scripts/host-test.mjs', '--package', packageRoot]));
  for (const mode of [[], ['--openai-key']])
    process.stdout.write(
      run('python3', ['scripts/packed-tui-test.py', '--package', packageRoot, ...mode]),
    );
  console.log(
    'Exact packed artifact passed host and native TUI preview tests in OpenCode. Nothing published.',
  );
} finally {
  // These tarball/consumer files are disposable; never remove the supplied archive.
  await rm(temporary, { recursive: true, force: true });
}
