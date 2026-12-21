import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  allText,
  button,
  buttons,
  fields,
  loadDesktopPlugin,
  press,
  pressable,
  select,
  walk,
} from './helpers/desktop-host.mjs';

// These tests run the built Desktop bundle against a stand-in host with synthetic data.
// They never start a scan, call a model or read a real repository.

const directory = '/Projects/atlas';
const list = (items = []) => ({ total: items.length, items, omitted: 0 });
const settings = {
  codex: {
    provider: 'openai',
    model: 'gpt-5.6-sol',
    reasoningEffort: 'xhigh',
    daybreak: false,
    auth: 'Codex Security sign-in',
  },
  scan: { mode: 'standard', maxCostUsd: 1 },
};
const base = Date.parse('2026-12-20T15:00:00Z');
const at = (seconds) => new Date(base + seconds * 1000).toISOString();
const plan = (id, inputs = {}) => ({
  id,
  repository: inputs.repository ?? directory,
  scopePaths: inputs.scopePaths ?? [],
  ...(inputs.changes ? { changes: inputs.changes } : {}),
  scanPrompt: inputs.scanPrompt ?? '',
  contextFiles: (inputs.contextFiles ?? []).map((path) => ({ path })),
  expiresAt: at(600),
  mock: true,
  inputs,
  settings: { ...settings, scan: { ...settings.scan, mode: inputs.mode ?? 'standard' } },
  globalConfigFile: '~/.config/opencode/codex-security.json',
});
const finding = {
  id: 'finding-1',
  title: 'Tenant ID is trusted before access is checked',
  severity: 'high',
  path: 'src/api/projects.ts',
  line: 47,
  cwe: 'CWE-862',
  summary: 'The project handler uses a request tenant ID without checking membership.',
  evidence: 'const project = await db.project.findUnique({ where: { id } });',
  remediation: 'Check tenant membership before returning the project.',
  confidence: 'high',
};
const run = (id, status, focus) => ({
  instanceId: 'test',
  runId: id,
  scanId: `sdk-${id}`,
  revision: 1,
  repository: directory,
  engine: 'codex-security-sdk',
  status,
  mode: 'standard',
  model: settings.codex.model,
  phase: status === 'running' ? 'Reviewing source' : 'Scan complete',
  progress: { done: 18, total: 42, unit: 'files' },
  startedAt: at(-93),
  finishedAt: status === 'running' ? null : at(-18),
  plan: plan(`p-${id}`, { scanPrompt: focus, scopePaths: ['src/api'] }),
  events: [{ time: at(-90), message: 'Preparing repository for review.' }],
  error: null,
  skipped: 0,
  estimatedCostUsd: 0.24,
  telemetry: {
    activity: [
      {
        id: `${id}-reading`,
        kind: 'command',
        status: status === 'running' ? 'running' : 'completed',
        label: 'Reading source',
        detail: 'sed -n "1,260p" src/api/projects.ts',
        paths: ['src/api/projects.ts'],
        worker: 1,
        startedAt: at(-12),
        updatedAt: at(-3),
      },
    ],
    observedWorkers: [1],
    phaseProgress: {
      phase: 'discovery',
      files: { done: 18, total: 42 },
      reviews: { done: 3, total: 10 },
    },
    measurement: {
      coverage: 'complete',
      observedAt: at(0),
      threadCount: 3,
      missingThreadCount: 0,
      usage: { inputTokens: 120000, cachedInputTokens: 80000, outputTokens: 9000 },
      cost: { baselineUsd: 0.24, range: { min: 0.24, max: 0.31 }, model: settings.codex.model },
    },
  },
  assessment:
    status === 'completed'
      ? {
          source: 'final-sdk-result',
          repository: directory,
          returnedFindings: { total: 1, reportable: 1, informational: 0, unclassified: 0 },
          coverage: {
            source: 'manifest-review-state',
            surfaces: {
              ...list([
                {
                  id: 's1',
                  label: 'Webhook request validation',
                  disposition: 'reported',
                  riskArea: 'Access control',
                },
              ]),
              dispositions: {
                reported: 1,
                needs_follow_up: 0,
                no_issue_found: 0,
                rejected: 0,
                not_applicable: 0,
                unknown: 0,
              },
            },
            explicitExclusions: list([{ pattern: 'vendor/**', reason: 'Third-party code' }]),
            deferred: list([
              {
                id: 'd1',
                reason: 'Identity-provider configuration was not available',
                paths: list(['src/auth/provider.ts']),
                surfaceIds: list(['s1']),
              },
            ]),
            resolvedDeferred: list(),
            openQuestions: list([
              { question: 'Does production enforce token audience validation?' },
            ]),
            scopeIncludePaths: list(['src/api']),
            scopeExcludePaths: list(['vendor']),
            reviewExcludedPaths: list(),
            limitations: list(['Static review only; no runtime exploit was executed.']),
          },
          repositoryFindings: {
            ...list(),
            available: true,
            open: 1,
            closed: 0,
            confirmedInLatestScan: 1,
          },
          artifacts: list(),
          notes: ['Repository matching counts describe returned records.'],
        }
      : undefined,
  findings: status === 'completed' ? [finding] : [],
});
const setup = () => ({
  route: settings.codex,
  configFile: '~/.config/opencode/codex-security.json',
  codexConfigFile: '~/.codex/config.toml',
  profiles: [],
  runtime: { node: '24.0.0', python: '3.12.0' },
  signIn: { state: 'signed-in' },
});

/** A synthetic server part: the same RPC methods, answered from memory. */
function fakeServer({
  runs = [],
  setupInfo = setup(),
  capabilities = { policy: true, validation: true, fix: true },
} = {}) {
  const state = { runs, drafts: [], operations: [], setup: setupInfo, sequence: 10, discussed: [] };
  const ok = (output) => ({ ok: true, status: 200, json: { output }, text: '' });
  const fail = (message) => ({
    ok: false,
    status: 400,
    json: { _tag: 'RpcError', type: 'security.setup', message },
    text: '',
  });
  const operation = (input, status) => ({
    operationId: `op-${++state.sequence}`,
    kind: input.kind,
    repository: input.repository ?? directory,
    status,
    phase: 'prepared',
    plan: {
      id: `opplan-${state.sequence}`,
      path: '.',
      finding: input.finding,
      source: input.source,
      expiresAt: at(600),
      mock: true,
      costNotice: 'Estimated cost: under USD 0.10.',
      settings,
    },
    question: null,
    answeredQuestionCount: 0,
    result: null,
    error: null,
    createdAt: at(state.sequence),
    startedAt: null,
    finishedAt: null,
    revision: 1,
  });
  const methods = {
    list: () =>
      ok({
        engine: 'codex-security-sdk',
        runs: state.runs,
        drafts: state.drafts,
        preview: state.drafts.find((draft) => !draft.planConsumed),
        maxConcurrent: 2,
      }),
    operationList: () => ok({ operations: state.operations }),
    capabilities: () => ok(capabilities),
    setup: () => ok(state.setup),
    prepare(input) {
      if (input.scopePaths?.includes('missing')) return fail('Scope path does not exist: missing');
      const draft = {
        ...run('draft', 'idle', ''),
        runId: undefined,
        status: 'idle',
        findings: [],
        plan: plan(`plan-${++state.sequence}`, input),
      };
      state.drafts.unshift(draft);
      return ok(draft);
    },
    start(input) {
      const draft = state.drafts.find((item) => item.plan.id === input.planId);
      if (!draft) return fail('Prepare a scan preview first.');
      draft.planConsumed = true;
      const started = {
        ...run(`run-${++state.sequence}`, 'running', draft.plan.scanPrompt),
        plan: draft.plan,
      };
      state.runs.unshift(started);
      return ok(started);
    },
    cancel(input) {
      const target = state.runs.find((item) => item.runId === input.runId);
      target.status = 'cancelled';
      target.finishedAt = at(0);
      return ok(target);
    },
    operationPrepare(input) {
      const made = operation(input, 'prepared');
      state.operations.unshift(made);
      return ok(made);
    },
    operationStart(input) {
      const target = state.operations.find((item) => item.operationId === input.operationId);
      target.status = 'completed';
      target.result =
        target.kind === 'fix'
          ? {
              kind: 'fix',
              status: 'fixed',
              resolution: 'pending',
              report: 'Added a membership check.',
              diff: '--- a/src/api/projects.ts\n+++ b/src/api/projects.ts\n@@\n+  await assertMember(user, id);\n',
              truncated: false,
            }
          : {
              kind: 'validation',
              disposition: 'reportable',
              report: 'The handler returns the project without a membership check.',
              truncated: false,
            };
      return ok(target);
    },
    operationResolve(input) {
      const target = state.operations.find((item) => item.operationId === input.operationId);
      target.result.resolution = input.action === 'apply' ? 'applied' : 'discarded';
      return ok(target);
    },
    operationCancel: (input) =>
      ok(state.operations.find((item) => item.operationId === input.operationId)),
    operationAnswer(input) {
      const target = state.operations.find((item) => item.operationId === input.operationId);
      target.answers = [...(target.answers ?? []), input];
      target.question = null;
      target.status = 'running';
      return ok(target);
    },
    discuss(input) {
      state.discussed.push(input);
      return ok({});
    },
    setProfile(input) {
      state.setup = { ...state.setup, profile: input.profile };
      return ok({});
    },
    signIn(input) {
      state.setup = {
        ...state.setup,
        signIn: {
          state: 'needed',
          pending: {
            url: 'https://auth.example.test/device',
            ...(input.device ? { code: 'ABCD-1234' } : {}),
          },
        },
      };
      return ok({});
    },
    signInCancel() {
      state.setup = { ...state.setup, signIn: { state: 'needed' } };
      return ok({});
    },
  };
  return {
    state,
    rpc: async (method, input) => {
      if (!methods[method]) return fail(`Unknown method ${method}`);
      // What a real server sends back went through JSON.
      return JSON.parse(JSON.stringify(methods[method](input ?? {})));
    },
  };
}

async function openPanel(options = {}, hostOptions = {}) {
  const server = fakeServer(options);
  const host = loadDesktopPlugin({
    rpc: server.rpc,
    session: { id: 'ses_test', directory },
    ...hostOptions,
  });
  host.focus(directory);
  await host.settle();
  return { server, host, draw: () => host.render(directory) };
}

test('the package points OpenCode Desktop at a Psychoscript manifest beside the built entry', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.exports['./gui-experimental'], './gui/plugin.toml');
  assert.ok(manifest.files.includes('gui/plugin.toml'));
  assert.ok(manifest.files.includes('gui/init.js'));
  const toml = await readFile(new URL('../gui/plugin.toml', import.meta.url), 'utf8');
  const value = (key) => new RegExp(`^${key} = "([^"]*)"$`, 'm').exec(toml)?.[1];
  assert.equal(value('id'), 'opencode-codex-security');
  // The Desktop part and the package are one release.
  assert.equal(value('version'), manifest.version);
  // 1.21 is what OpenCode 2.6.0 shipped; the panel must not need a newer host.
  assert.equal(value('contract'), '1.21');
  assert.equal(value('entry'), 'init.js');
  // It calls this package's own server part and asks for nothing else.
  assert.match(toml, /^capabilities = \["server-rpc"\]$/m);
});

test('the Desktop bundle is one CommonJS file that leaves the host modules external', async () => {
  const bundle = await readFile(new URL('../gui/init.js', import.meta.url), 'utf8');
  const required = [...bundle.matchAll(/\brequire\(["']([^"']+)["']\)/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(required)].sort(), ['@opencode/plugin', '@opencode/ui']);
  assert.match(bundle, /module\.exports = /);
  assert.doesNotMatch(bundle, /^\s*(?:import|export) /m);
  // Limits of the Desktop loader: files under 2 MiB, ES2021 syntax, no Proxy or private fields.
  assert.ok(Buffer.byteLength(bundle) < 2 * 1024 * 1024);
  assert.doesNotMatch(bundle, /\bnew Proxy\b|^\s*#\w+|static \{|\?\?=|\|\|=|&&=/m);
  // Nothing of the server part, its SDK or the old Electron runtime is bundled in.
  assert.doesNotMatch(bundle, /node:|codex-security-sdk-client|solid-js|electron/i);
});

test('Desktop registers one Security panel and a command to open it', async () => {
  const { host } = await openPanel();
  assert.equal(host.half.__opencodeBrand, 'PluginHalf');
  assert.equal(host.panel.id, 'security');
  assert.equal(host.panel.title, 'Security');
  const [command] = host.commands;
  assert.deepEqual(command.slash, { name: 'security' });
  command.run();
  assert.deepEqual(host.opened, ['security']);
});

test('without a local project folder the panel explains itself and calls nothing', async () => {
  const server = fakeServer();
  const remote = loadDesktopPlugin({ rpc: server.rpc, local: false });
  remote.focus(directory);
  await remote.settle();
  assert.match(allText(remote.render(directory)), /Open a local project session to scan it\./);
  const relative = loadDesktopPlugin({ rpc: server.rpc });
  relative.focus('relative/path');
  await relative.settle();
  assert.match(allText(relative.render('relative/path')), /Open a local project session/);
  assert.equal(remote.calls.length + relative.calls.length, 0);
  relative.commands[0].run();
  assert.deepEqual(relative.toasts, ['Open a local project session to use Security']);
});

test('a first render loads the workspace through its own RPC, scoped to its folder', async () => {
  const server = fakeServer();
  const host = loadDesktopPlugin({ rpc: server.rpc, session: { id: 'ses_test', directory } });
  // No focus event first: the render itself must get the workspace loaded.
  assert.match(allText(host.render(directory)), /Loading scans/);
  await host.settle();
  assert.deepEqual(host.calls.map((call) => call.method).sort(), [
    'capabilities',
    'list',
    'operationList',
    'setup',
  ]);
  for (const call of host.calls) {
    assert.equal(call.rpcId, 'opencode-codex-security');
    assert.equal(call.options.directory, directory);
  }
  const text = allText(host.render(directory));
  assert.match(text, /New scan/);
  assert.match(text, /You review what will be sent before it starts\./);
});

test('a scan is prepared from the form, reviewed, and started only on approval', async () => {
  const { server, host, draw } = await openPanel();
  let tree = draw();
  assert.equal(fields(tree).length >= 4, true);
  const [repository, cost, minutes, focus] = host.editors;
  assert.equal(repository.Text(), directory);
  focus.type('authorization and tenant isolation');
  cost.type('2.5');
  minutes.type('20');
  select(tree, 'Scope').props.onChange({ kind: 'change', value: 'paths' });
  tree = draw();
  const paths = host.editors[4];
  paths.type('src/auth\nsrc/api\n');
  select(tree, 'Scan depth').props.onChange({ kind: 'change', value: 'deep' });
  press(button(draw(), 'Review scan'));
  await host.settle();
  const prepared = host.calls.find((call) => call.method === 'prepare');
  assert.deepEqual(prepared.input, {
    repository: directory,
    scanPrompt: 'authorization and tenant isolation',
    scopePaths: ['src/auth', 'src/api'],
    contextFiles: [],
    mode: 'deep',
    maxTimeMinutes: 20,
    maxCostUsd: 2.5,
  });
  assert.equal(server.state.runs.length, 0, 'a preview starts nothing');
  tree = draw();
  const review = allText(tree);
  assert.match(review, /Review scan/);
  assert.match(review, /src\/auth, src\/api/);
  assert.match(review, /Mock scan: synthetic results, no model calls\./);
  press(button(tree, 'Start mock scan'));
  await host.settle();
  assert.equal(server.state.runs.length, 1);
  tree = draw();
  const running = allText(tree);
  assert.doesNotMatch(running, /Review scan/);
  assert.match(running, /authorization and tenant isolation/);
  assert.match(running, /Cancel scan/);
  assert.match(running, /1 running/);
});

test("a server error is shown where the action was taken, in the server's words", async () => {
  const { host, draw } = await openPanel();
  select(draw(), 'Scope').props.onChange({ kind: 'change', value: 'paths' });
  host.editors[4].type('missing');
  press(button(draw(), 'Review scan'));
  await host.settle();
  assert.match(allText(draw()), /Scope path does not exist: missing/);
  // The form checks what the old HTML form marked as required.
  host.editors[4].type('');
  press(button(draw(), 'Review scan'));
  await host.settle();
  assert.match(allText(draw()), /Add at least one path/);
});

test('changing the repository clears the paths and files that belonged to the old one', async () => {
  const { host, draw } = await openPanel();
  select(draw(), 'Scope').props.onChange({ kind: 'change', value: 'paths' });
  const [repository, , , , paths, , , documents] = host.editors;
  paths.type('src/api');
  documents.type('docs/architecture.md');
  repository.type('/Projects/other');
  assert.equal(paths.Text(), '');
  assert.equal(documents.Text(), '');
  assert.equal(select(draw(), 'Scope').props.value, 'repository');
});

test('scans are listed with the running ones first and the selected one in detail', async () => {
  const { host, draw } = await openPanel({
    runs: [
      run('run-3', 'completed', 'Review webhook request validation'),
      run('run-1', 'running', 'Review authorization'),
    ],
  });
  let tree = draw();
  const rows = [...walk(tree)].filter((item) => item.props?.key?.startsWith('run-'));
  assert.deepEqual(
    rows.map((row) => row.props.label),
    ['Review authorization', 'Review webhook request validation'],
  );
  // The first scan in the server's order is selected until the user picks one.
  assert.equal(rows[1].props.selected, true);
  const text = allText(tree);
  assert.match(text, /1 finding/);
  assert.match(text, /Findings/);
  assert.match(text, /1 high/);
  press(pressable(tree, 'Review authorization'));
  tree = draw();
  assert.match(allText(tree), /Cancel scan/);
  assert.match(allText(tree), /Worker 1\nsed -n/, 'activity is open while a scan runs');
  press(button(tree, 'Cancel scan'));
  await host.settle();
  assert.equal(host.calls.filter((call) => call.method === 'cancel')[0].input.runId, 'run-1');
  assert.match(allText(draw()), /Cancelled before it finished/);
});

test('a finding opens to its evidence and fix, and can be validated, fixed and discussed', async () => {
  const { server, host, draw } = await openPanel({
    runs: [run('run-3', 'completed', 'Review webhook request validation')],
  });
  let tree = draw();
  assert.doesNotMatch(allText(tree), /findUnique/, 'a finding is closed until opened');
  press(pressable(tree, finding.title));
  tree = draw();
  const text = allText(tree);
  assert.match(text, /src\/api\/projects\.ts:47 · CWE-862 · high confidence/);
  assert.match(text, /findUnique/);
  assert.match(text, /Check tenant membership/);
  const code = [...walk(tree)].find((item) => item.type === 'code');
  assert.equal(code.props.language, 'ts');

  press(button(tree, 'Validate finding'));
  await host.settle();
  const prepared = host.calls.find((call) => call.method === 'operationPrepare');
  assert.equal(prepared.input.kind, 'validation');
  assert.deepEqual(prepared.input.source, { runId: 'run-3', findingId: 'finding-1' });
  assert.match(prepared.input.finding, /Tenant ID is trusted/);
  tree = draw();
  assert.match(allText(tree), /Mock operation: synthetic results, no model calls\./);
  assert.equal(server.state.operations[0].status, 'prepared', 'nothing runs before approval');
  press(button(tree, 'Start mock run'));
  await host.settle();
  tree = draw();
  assert.match(allText(tree), /Confirmed in source · static source review/);
  assert.match(allText(tree), /Validate again/);

  press(button(tree, 'Propose fix'));
  await host.settle();
  press(button(draw(), 'Start mock run'));
  await host.settle();
  tree = draw();
  assert.match(allText(tree), /assertMember/);
  assert.match(allText(tree), /Applying does not commit\./);
  press(button(tree, 'Apply to working tree'));
  await host.settle();
  const resolved = host.calls.find((call) => call.method === 'operationResolve');
  assert.equal(resolved.input.action, 'apply');
  assert.doesNotMatch(allText(draw()), /Apply to working tree/);

  press(button(draw(), 'Discuss in chat'));
  await host.settle();
  assert.deepEqual(server.state.discussed, [
    { runId: 'run-3', findingId: 'finding-1', sessionID: 'ses_test' },
  ]);
});

test('coverage, usage and history open on demand', async () => {
  const { draw } = await openPanel({
    runs: [run('run-3', 'completed', 'Review webhook request validation')],
  });
  let tree = draw();
  assert.doesNotMatch(allText(tree), /Webhook request validation\nAccess control/);
  press(pressable(tree, 'Coverage'));
  press(pressable(tree, 'Usage and details'));
  press(pressable(tree, 'Activity'));
  tree = draw();
  press(pressable(tree, 'History'));
  const text = allText(draw());
  assert.match(text, /Surfaces reviewed/);
  assert.match(text, /Identity-provider configuration was not available/);
  assert.match(text, /Does production enforce token audience validation\?/);
  assert.match(text, /vendor\/\*\*/);
  assert.match(text, /Known findings in this repository/);
  assert.match(text, /120000 \(80000 cached\)/);
  assert.match(text, /Run ID/);
  assert.match(text, /Preparing repository for review\./);
});

test('server events refresh the workspace they belong to, and the clock ticks while a scan runs', async () => {
  const { server, host, draw } = await openPanel({
    runs: [run('run-1', 'running', 'Review authorization')],
  });
  const before = host.calls.length;
  server.state.runs[0].status = 'completed';
  server.state.runs[0].findings = [finding];
  host.emit('rpc.opencode-codex-security.changed', directory);
  await host.settle();
  assert.deepEqual(
    host.calls.slice(before).map((call) => call.method),
    ['list'],
  );
  assert.match(allText(draw()), /1 finding/);
  host.emit('rpc.opencode-codex-security.operationChanged', directory);
  host.emit('session.updated', directory);
  await host.settle();
  assert.deepEqual(
    host.calls.slice(before + 1).map((call) => call.method),
    ['operationList'],
  );

  // Nothing runs now, so a second passing redraws nothing; with a running scan it does.
  let redraws = host.redraws();
  await host.tick(3);
  assert.equal(host.redraws(), redraws);
  server.state.runs[0].status = 'running';
  host.emit('rpc.opencode-codex-security.changed', directory);
  await host.settle();
  redraws = host.redraws();
  await host.tick(3);
  assert.equal(host.redraws(), redraws + 3);
  // A hidden panel costs nothing: no clock, and events only mark it for a reload.
  host.setPanelState('listed');
  redraws = host.redraws();
  let quiet = host.calls.length;
  await host.tick(60);
  host.emit('rpc.opencode-codex-security.changed', directory);
  host.reconnect();
  await host.settle();
  assert.equal(host.redraws(), redraws);
  assert.equal(host.calls.length, quiet);
  // Showing it again catches up with what it missed.
  host.setPanelState('visible');
  host.focus(directory);
  await host.settle();
  assert.ok(host.calls.slice(quiet).some((call) => call.method === 'list'));
  assert.ok(host.calls.slice(quiet).some((call) => call.method === 'setup'));
  // The slow refresh covers events that were missed while it shows.
  host.setPanelState('visible');
  const calls = host.calls.length;
  await host.tick(30);
  assert.ok(host.calls.slice(calls).some((call) => call.method === 'list'));
  host.dispose();
  assert.equal(host.timers.size, 0);
});

test('setup shows where scans go and walks through a ChatGPT sign-in', async () => {
  const { host, draw } = await openPanel({
    setupInfo: {
      ...setup(),
      profiles: ['work', 'home'],
      profile: 'work',
      signIn: { state: 'needed' },
    },
  });
  let tree = draw();
  let text = allText(tree);
  assert.match(text, /openai · gpt-5\.6-sol · Codex Security sign-in/);
  assert.match(text, /Needs attention/);
  assert.match(text, /Not signed in to Codex Security/);
  select(tree, 'Profile').props.onChange({ kind: 'change', value: 'home' });
  await host.settle();
  assert.deepEqual(host.calls.find((call) => call.method === 'setProfile').input, {
    profile: 'home',
  });
  press(button(draw(), 'Use a device code'));
  await host.settle();
  tree = draw();
  text = allText(tree);
  assert.match(text, /ABCD-1234/);
  press(button(tree, 'Open sign-in page'));
  assert.deepEqual(host.external, ['https://auth.example.test/device']);
  // While a sign-in is open, the panel watches for it to finish.
  const calls = host.calls.length;
  await host.tick(4);
  assert.equal(host.calls.slice(calls).filter((call) => call.method === 'setup').length, 2);
  press(button(draw(), 'Cancel sign-in'));
  await host.settle();
  assert.doesNotMatch(allText(draw()), /ABCD-1234/);
});

test('a policy draft that needs answers is raised, answered and sent', async () => {
  const { server, host, draw } = await openPanel({
    runs: [run('run-3', 'completed', 'Review webhooks')],
  });
  server.state.operations.push({
    operationId: 'op-policy',
    kind: 'policy',
    repository: directory,
    status: 'awaiting_answers',
    phase: 'questions',
    plan: { id: 'pp', path: '.', expiresAt: at(600), mock: true, costNotice: '', settings },
    question: {
      id: 'q1',
      questions: ['Who may report vulnerabilities?', 'What is the response time?'],
    },
    answeredQuestionCount: 0,
    result: null,
    error: null,
    createdAt: at(-30),
    startedAt: at(-20),
    finishedAt: null,
    revision: 1,
  });
  host.emit('rpc.opencode-codex-security.operationChanged', directory);
  await host.settle();
  let tree = draw();
  let text = allText(tree);
  assert.match(text, /A policy draft is waiting for your answers\./);
  assert.match(
    text,
    /Who may report vulnerabilities\?/,
    'it opens by itself when it needs the user',
  );
  assert.equal(button(tree, 'Send answer').props.disabled, true);
  const answer = host.editors[8];
  answer.type('Anyone, by email. Within five working days.');
  tree = draw();
  assert.equal(button(tree, 'Send answer').props.disabled, false);
  press(button(tree, 'Send answer'));
  await host.settle();
  assert.deepEqual(host.calls.find((call) => call.method === 'operationAnswer').input, {
    operationId: 'op-policy',
    questionId: 'q1',
    answer: 'Anyone, by email. Within five working days.',
  });
  assert.equal(answer.Text(), '', 'the answer field is cleared once sent');
});

test('each project keeps its own form when the window moves between sessions', async () => {
  const server = fakeServer();
  const host = loadDesktopPlugin({ rpc: server.rpc, session: { id: 'ses_test', directory } });
  host.focus(directory);
  await host.settle();
  const [repository, , , focus] = host.editors;
  focus.type('tenant isolation');
  host.focus('/Projects/other');
  await host.settle();
  assert.equal(repository.Text(), '/Projects/other');
  assert.equal(focus.Text(), '');
  focus.type('upload handling');
  host.focus(directory);
  await host.settle();
  assert.equal(repository.Text(), directory);
  assert.equal(focus.Text(), 'tenant isolation');
  assert.ok(host.calls.some((call) => call.options.directory === '/Projects/other'));
});

test('the panel draws on the oldest 2.6 host, which has no badge tones', async () => {
  const { draw } = await openPanel(
    { runs: [run('run-3', 'completed', 'Review webhooks')] },
    { contract: '1.21' },
  );
  const badges = [...walk(draw())].filter((item) => item.type === 'badge');
  assert.ok(badges.length > 0);
  for (const badge of badges) assert.deepEqual(Object.keys(badge.props), ['text']);
  assert.ok(buttons(draw()).length > 0);
});
