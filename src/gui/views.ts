import ui from '@opencode/ui';
import type { Finding, ScanState } from '../types.ts';
import type { ScanPlan } from '../core/scan-plan';
import type { SecurityOperationState } from '../core/security-operations';
import { describeCostLimit, describeInferenceRoute, inferenceDestination } from '../plan-view.ts';
import {
  activityActor,
  activityRows,
  activityStatusLabel,
  activityText,
  coverageLabel,
  deepProgressLabel,
  depthLabel,
  dispatchLabel,
  dispositionLabel,
  elapsedLabel,
  findingStatus,
  findingText,
  findingsPendingLabel,
  fixStatusLabel,
  hasDeterminateProgress,
  hasPhaseProgress,
  latestUpdate,
  partialLabel,
  phaseCounts,
  phaseLabel,
  progressLabel,
  projectName,
  reasoningEfforts,
  reconnectLabel,
  resultCountsLabel,
  resumeProblem,
  runPhaseLabel,
  runTitle,
  runtimeProblems,
  scanScope,
  scopeItems,
  scopeLabel,
  severitySummary,
  signInLabel,
  sortedFindings,
  targetChangedLabel,
  timeLimitLabel,
  trustedAccessLabel,
  usageContext,
  usageLabel,
  usageRangeLabel,
  workerActivityRows,
  workerSummary,
} from '../scan-display.ts';
import {
  alert,
  badge,
  body,
  bullets,
  button,
  callout,
  card,
  chips,
  disclosureRow,
  facts,
  group,
  heading,
  line,
  link,
  mono,
  muted,
  progress,
  severityBadge,
  stack,
  stats,
  statusBadge,
  toneBadge,
  type Child,
} from './kit.ts';
import {
  currentRun,
  draftPlan,
  findingActions,
  latestOperation,
  operationIdle,
  operationsNeedAttention,
  runningCount,
  setupNeedsAttention,
  unattached,
  waitingForAnswers,
  type FormField,
  type Mode,
  type Scope,
  type Workspace,
} from './model.ts';

/** What the views need from the app besides the workspace. */
export interface ViewEnv {
  /** The host's text fields, one per form field. */
  editors: Record<FormField, Editor>;
  /** The wall clock in milliseconds, read once per render. */
  now: number;
  /** A time of day, as the app writes it. */
  time(value: string | null): string;
  /** A time of day with seconds. */
  clock(value: string): string;
  /** A count with the language's separators. */
  number(value: number): string;
  openExternal(url: string): void;
}

const statusLabels: Record<string, string> = {
  idle: 'Ready',
  prepared: 'Ready to start',
  running: 'Running',
  awaiting_answers: 'Needs your answer',
  completed: 'Done',
  cancelled: 'Cancelled',
  error: 'Failed',
};
const statusLabel = (status: string) => statusLabels[status] ?? status;
const operationKinds = { policy: 'Policy draft', validation: 'Validation', fix: 'Fix' } as const;
const credentialLabels: Record<string, string> = {
  chatgpt: 'ChatGPT sign-in',
  'api-key': 'API key from the environment',
  aws: 'AWS credentials',
};
/** The file extension, which the host's highlighter accepts as a language. */
const language = (path: string) => /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase();

/** A section that opens and closes. Its open state lives in the workspace, so it survives a redraw. */
function disclosure(
  ws: Workspace,
  key: string,
  title: string,
  children: () => Child[],
  options: { open?: boolean; badge?: string } = {},
) {
  const open = ws.state.open[key] ?? options.open ?? false;
  return disclosureRow(
    key,
    title,
    open,
    () => ws.actions.toggle(key, !open),
    options.badge,
    open ? children() : [],
  );
}

/** A labelled form control with an optional hint under it. */
const labeled = (label: string, control: Child, help?: string, note?: string) =>
  stack(
    [
      line([
        ui.text(label, { size: 12, weight: 'medium', color: 'text-strong' }),
        note ? muted(note) : null,
      ]),
      control,
      help ? muted(help) : null,
    ],
    { gap: 4 },
  );

/** The whole panel for one workspace. */
export function securityPanel(ws: Workspace, env: ViewEnv): UiNode {
  const { state, actions } = ws;
  const running = runningCount(state);
  const run = currentRun(state);
  const draft = draftPlan(state, env.now);
  const showOperations = !!state.capabilities && state.loaded;
  const other = unattached(state);
  return ui.col({ w: 'full', h: 'full', scrollY: true, fill: 'bg-base', label: 'Security' }, [
    ui.col({ w: 'full', pad: 16, gap: 14 }, [
      line(
        [
          ui.col({ grow: 1, shrink: true, gap: 2 }, [
            heading('Security', 16),
            muted(`${projectName(state.directory)}${running ? ` · ${running} running` : ''}`, {
              help: state.directory,
            }),
          ]),
          state.composer
            ? null
            : button('New scan', () => actions.openComposer(), { variant: 'primary' }),
        ],
        { align: 'start' },
      ),
      setupCard(ws, env),
      state.connectionError
        ? alert(
            state.connectionError,
            link('Retry', () => void actions.refresh()),
          )
        : null,
      waitingForAnswers(state) && showOperations
        ? callout(
            'info',
            'A policy draft is waiting for your answers.',
            button('Answer', () => actions.toggle('other', true)),
          )
        : null,
      state.catalog.historyError ? alert(state.catalog.historyError) : null,
      draft
        ? callout(
            'info',
            `A prepared scan is ready: ${draft.repository}`,
            button('Review', () => actions.reviewPlan(draft)),
          )
        : null,
      state.composer ? composer(ws, env) : null,
      state.catalog.runs.length ? runList(ws, env, run) : null,
      run ? runDetail(ws, env, run) : null,
      showOperations && other.length
        ? disclosure(
            ws,
            'other',
            'Policy drafts and other activity',
            () => [operations(ws, env, other)],
            { open: operationsNeedAttention(state), badge: String(other.length) },
          )
        : null,
    ]),
  ]);
}

/** Shown where the session has no local project folder to scan. */
export const noProject = () =>
  ui.col({ w: 'full', pad: 24, gap: 8 }, [
    heading('Security', 16),
    muted('Open a local project session to scan it.', { size: 13 }),
  ]);

/** Shown for the moment before a workspace's first answer from the server. */
export const loadingPanel = () =>
  ui.col({ w: 'full', pad: 16, gap: 8 }, [heading('Security', 16), muted('Loading scans…')]);

/** Where scans go and with what credentials, plus a profile switch when there is a choice. */
function setupCard(ws: Workspace, env: ViewEnv) {
  const { state, actions } = ws;
  const { info, error, busy } = state.setup;
  const missing = info ? runtimeProblems(info.runtime) : [];
  const attention = setupNeedsAttention(state, missing.length);
  const title = info
    ? [
        info.route.provider,
        info.route.model,
        credentialLabels[info.route.auth] ?? info.route.auth,
      ].join(' · ')
    : 'Setup';
  const signIn = info?.signIn;
  return disclosure(
    ws,
    'setup',
    title,
    () => [
      error
        ? alert(
            error,
            link('Retry', () => void actions.loadSetup()),
          )
        : null,
      missing.length ? alert(`Scans need ${missing.join(' and ')} on OpenCode's PATH.`) : null,
      info
        ? facts([
            [
              'Provider',
              [info.route.provider, info.route.baseUrl ? mono(info.route.baseUrl) : null],
            ],
            [
              'Model',
              `${info.route.model} · ${info.route.reasoningEffort}${info.route.daybreak ? ' · Daybreak' : ''}`,
            ],
            ['Credentials', credentialLabels[info.route.auth] ?? info.route.auth],
            info.profiles.length > 1 && [
              'Profile',
              ui.select({
                key: 'setup-profile',
                label: 'Profile',
                value: info.profile ?? '',
                placeholder: 'Choose a profile',
                disabled: busy,
                options: info.profiles.map((profile) => ({ value: profile, label: profile })),
                onChange: (event) => {
                  if (event.value) void actions.setProfile(event.value);
                },
              }),
            ],
          ])
        : null,
      signIn && (signIn.state !== 'signed-in' || signIn.pending)
        ? card(
            signIn.pending
              ? [
                  signIn.pending.code
                    ? line(
                        [
                          body('Enter code'),
                          ui.text(signIn.pending.code, {
                            mono: true,
                            weight: 'semibold',
                            selectable: true,
                          }),
                          body('at:'),
                        ],
                        { wrap: true },
                      )
                    : body('Finish signing in in your browser. If it did not open:'),
                  mono(signIn.pending.url, { color: 'text-interactive' }),
                  line([
                    button('Open sign-in page', () => env.openExternal(signIn.pending!.url)),
                    link('Cancel sign-in', () => void actions.signInCancel(), { disabled: busy }),
                  ]),
                ]
              : [
                  signIn.state === 'needed'
                    ? callout('warning', signInLabel(signIn))
                    : muted(signInLabel(signIn)),
                  line([
                    button('Sign in with ChatGPT', () => void actions.signIn(false), {
                      disabled: busy,
                    }),
                    link('Use a device code', () => void actions.signIn(true), { disabled: busy }),
                  ]),
                ],
            { fill: 'surface-2' },
          )
        : null,
      info
        ? disclosure(ws, 'setup:files', 'Configuration files', () => [
            mono(info.configFile),
            mono(info.codexConfigFile),
          ])
        : null,
    ],
    { open: attention, badge: attention ? 'Needs attention' : undefined },
  );
}

/** The new-scan form, or the review of what it prepared. */
function composer(ws: Workspace, env: ViewEnv) {
  const { state, actions } = ws;
  const form = state.composer!;
  const closable = state.catalog.runs.length > 0;
  const field = (name: FormField, props: Partial<UiFieldProps> = {}) =>
    ui.field({
      key: `field-${name}`,
      w: 'full',
      editor: env.editors[name],
      disabled: form.busy,
      ...props,
    });
  const select = (
    key: string,
    label: string,
    value: string,
    options: [string, string][],
    onPick: (value: string) => void,
  ) =>
    ui.select({
      key,
      label,
      w: 'full',
      value,
      disabled: form.busy,
      options: options.map(([id, text]) => ({ value: id, label: text })),
      onChange: (event) => onPick(event.value ?? value),
    });
  return card([
    line([
      ui.col({ grow: 1 }, [heading('New scan')]),
      closable ? link('Close', () => actions.closeComposer(), { disabled: form.busy }) : null,
    ]),
    !closable && !form.preview
      ? muted(
          'Scan a repository for security issues. You review what will be sent before it starts.',
          { size: 13 },
        )
      : null,
    form.error ? alert(form.error) : null,
    form.preview
      ? scanReview(ws, env, form.preview)
      : stack(
          [
            labeled(
              'Repository',
              field('repository', { label: 'Repository', mono: true }),
              'Changing the repository clears paths and files.',
            ),
            labeled(
              'Depth',
              select(
                'composer-mode',
                'Scan depth',
                form.mode,
                [
                  ['default', 'Default from settings'],
                  ['standard', 'Standard'],
                  ['deep', 'Deep'],
                ],
                (value) => actions.setComposer({ mode: value as Mode }),
              ),
              'Deep takes longer and costs more.',
            ),
            labeled(
              'Reasoning effort',
              select(
                'composer-effort',
                'Reasoning effort',
                form.effort,
                [
                  ['', 'Default from settings'],
                  ...reasoningEfforts.map((level): [string, string] => [level, level]),
                ],
                (value) => actions.setComposer({ effort: value }),
              ),
              'Lower is faster and cheaper; higher looks harder.',
            ),
            labeled(
              'Cost limit',
              field('cost', {
                label: 'Cost limit in US dollars',
                placeholder: 'Default from settings',
              }),
              'Stops the scan when its estimated cost passes this.',
              'US dollars, optional',
            ),
            labeled(
              'Time limit',
              field('minutes', { label: 'Time limit in minutes', placeholder: 'No limit' }),
              'A Standard scan has no limit unless you set one, and treats it as a target.',
              'minutes, optional',
            ),
            labeled(
              'Focus',
              field('focus', {
                label: 'Scan focus',
                multiline: true,
                placeholder: 'For example: authorization and tenant isolation',
              }),
              undefined,
              'optional',
            ),
            labeled(
              'What to scan',
              select(
                'composer-scope',
                'Scope',
                form.scope,
                [
                  ['repository', 'Whole repository'],
                  ['paths', 'Selected paths'],
                  ['uncommitted', 'Uncommitted changes'],
                  ['since', 'Changes since a branch or commit'],
                ],
                (value) => actions.setComposer({ scope: value as Scope }),
              ),
            ),
            form.scope === 'paths'
              ? labeled(
                  'Paths',
                  field('paths', {
                    label: 'Scope paths',
                    multiline: true,
                    mono: true,
                    placeholder: 'src/auth\nsrc/api',
                  }),
                  'One path per line, relative to the repository.',
                )
              : null,
            form.scope === 'since'
              ? labeled(
                  'Compare with',
                  field('base', { label: 'Base ref', mono: true, placeholder: 'origin/main' }),
                  'Scans what changed between this ref and HEAD.',
                )
              : null,
            form.scope === 'uncommitted' || form.scope === 'since'
              ? muted('Change scans run at Standard depth.')
              : null,
            disclosure(ws, 'composer:model', 'Model', () => [
              labeled(
                'Model',
                field('model', {
                  label: 'Model',
                  mono: true,
                  placeholder: 'Default from settings',
                }),
                'For this scan only. Your provider must offer it.',
              ),
            ]),
            disclosure(ws, 'composer:context', 'Context files', () => [
              labeled(
                'Context files',
                field('documents', {
                  label: 'Context files',
                  multiline: true,
                  mono: true,
                  placeholder: 'docs/architecture.md\nSECURITY.md',
                }),
                'Documents that explain the system, one per line.',
              ),
            ]),
            line([
              button(form.busy ? 'Preparing…' : 'Review scan', () => void actions.prepare(), {
                variant: 'primary',
                loading: form.busy,
                disabled: !state.loaded,
              }),
            ]),
          ],
          { gap: 12 },
        ),
  ]);
}

function scanReview(ws: Workspace, env: ViewEnv, plan: ScanPlan) {
  const { state, actions } = ws;
  const busy = !!state.composer?.busy;
  const expired = Date.parse(plan.expiresAt) <= env.now;
  const full = runningCount(state) >= state.catalog.maxConcurrent;
  const { codex, scan } = plan.settings;
  return stack(
    [
      heading(plan.resume ? 'Resume scan' : 'Review scan', 13),
      plan.resume
        ? callout(
            'info',
            'Continues the interrupted scan in its original session. Work it had finished is kept.',
          )
        : null,
      facts([
        ['Repository', mono(plan.repository, { color: 'text-base' })],
        ['Scope', scopeLabel(plan)],
        ['Depth', scan.mode === 'deep' ? 'Deep' : 'Standard'],
        ['Time limit', timeLimitLabel(scan)],
        plan.scanPrompt ? ['Focus', plan.scanPrompt] : null,
        plan.contextFiles.length
          ? ['Context files', plan.contextFiles.map((file) => file.path).join(', ')]
          : null,
        [
          'Model',
          `${codex.model} · ${codex.reasoningEffort} reasoning${codex.daybreak ? ' · Daybreak' : ''}`,
        ],
      ]),
      card(
        [
          ...(plan.mock
            ? [body('Mock scan: synthetic results, no model calls.')]
            : [
                body(
                  `Approving sends source from this repository and the listed files to ${inferenceDestination(plan.settings)}. Results are saved on this machine.`,
                ),
                body(describeCostLimit(scan.maxCostUsd)),
              ]),
          disclosure(ws, 'review:route', 'Route and configuration', () => [
            body(describeInferenceRoute(plan.settings)),
            mono(plan.globalConfigFile),
          ]),
        ],
        { fill: 'surface-2' },
      ),
      full
        ? callout(
            'warning',
            `${state.catalog.maxConcurrent} scans are running. Start this one when a scan finishes.`,
          )
        : null,
      expired
        ? callout('danger', 'This preview has expired. Edit the scan to prepare it again.')
        : null,
      line([
        button(
          busy
            ? 'Starting…'
            : plan.mock
              ? 'Start mock scan'
              : plan.resume
                ? 'Approve and resume'
                : 'Approve and start',
          () => void actions.startScan(),
          { variant: 'primary', loading: busy, disabled: full || expired },
        ),
        plan.resume ? null : button('Edit scan', () => actions.editComposer(), { disabled: busy }),
      ]),
    ],
    { gap: 12 },
  );
}

const shownRuns = 3;
/** Enough scans that scrolling to find one is slower than typing. */
const filterFrom = 5;
const outcome = (run: ScanState) =>
  run.status === 'completed' || run.partial
    ? `${run.findings.length} ${run.findings.length === 1 ? 'finding' : 'findings'}${run.partial ? ' so far' : ''}`
    : statusLabel(run.status);

/** Every scan at a glance: running ones first, the selected one highlighted. */
function runList(ws: Workspace, env: ViewEnv, selected: ScanState | undefined) {
  const { state, actions } = ws;
  const runs = state.catalog.runs;
  const words = state.form.filter.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (run: ScanState) => {
    const text = [
      runTitle(run),
      run.repository,
      run.plan?.scopePaths.join(' '),
      run.plan?.changes,
      depthLabel(run),
      outcome(run),
      statusLabel(run.status),
    ]
      .join(' ')
      .toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const ordered = [
    ...runs.filter((run) => run.status === 'running'),
    ...runs.filter((run) => run.status !== 'running'),
  ];
  // The selected scan is always in view, even when it is further down than the short list.
  const visible = words.length
    ? ordered.filter(matches)
    : state.showAllRuns
      ? ordered
      : ordered.filter((run, index) => index < shownRuns || run.runId === selected?.runId);
  const hidden = ordered.length - visible.length;
  // Only worth a line when the scans are not all of the same repository.
  const several = new Set(runs.map((run) => run.repository)).size > 1;
  return stack(
    [
      runs.length >= filterFrom
        ? ui.field({
            key: 'field-filter',
            w: 'full',
            editor: env.editors.filter,
            icon: 'magnifying-glass',
            clearable: !!state.form.filter,
            label: 'Filter scans',
            placeholder: `Filter ${runs.length} scans by repository, title or status`,
          })
        : null,
      words.length && !visible.length ? muted(`No scan matches “${state.form.filter}”.`) : null,
      ui.col(
        { w: 'full', gap: 4, role: 'list', label: 'Scans' },
        visible.map((run) =>
          ui.frame(
            {
              key: `run-${run.runId}`,
              direction: 'row',
              w: 'full',
              px: 10,
              py: 8,
              gap: 10,
              radius: 6,
              align: 'center',
              role: 'button',
              label: runTitle(run),
              focusable: true,
              fill: 'surface-1',
              hover: 'surface-hover',
              press: 'surface-press',
              selected: run.runId === selected?.runId,
              border: run.runId === selected?.runId ? 'border-strong' : 'border-weak',
              onPress: () => actions.selectRun(run.runId),
            },
            [
              ui.col({ grow: 1, shrink: true, gap: 2 }, [
                ui.text(runTitle(run), { weight: 'medium', truncate: true }),
                muted(`${depthLabel(run)} · ${scanScope(run)} · ${env.time(run.startedAt)}`, {
                  wrap: false,
                  truncate: true,
                }),
                several ? mono(run.repository, { wrap: false, truncate: true }) : null,
              ]),
              statusBadge(run.status, outcome(run)),
            ],
          ),
        ),
      ),
      !words.length && (hidden > 0 || state.showAllRuns)
        ? line([
            link(state.showAllRuns ? 'Show fewer' : `Show ${hidden} more`, () =>
              actions.showAllRuns(!state.showAllRuns),
            ),
          ])
        : null,
    ],
    { gap: 8 },
  );
}

const maxPaths = 3;

/** One scan: what it covers, how far it is, and what it found. */
function runDetail(ws: Workspace, env: ViewEnv, run: ScanState) {
  const { state, actions } = ws;
  const id = run.runId ?? '';
  const paths = scopeItems(run)
    .filter((item) => item.path)
    .map((item) => item.text);
  const allPaths = state.open[`paths:${id}`] ?? false;
  const busy = state.busy[`run:${id}`];
  const error = state.errors[`run:${id}`] || run.error;
  const model = run.model ?? run.plan?.settings.codex.model;
  const counts = phaseCounts(run);
  const plan = run.plan;
  return card(
    [
      stack(
        [
          heading(runTitle(run), 15),
          line(
            [
              badge(`${depthLabel(run)} scan`, 'accent'),
              muted(
                [
                  paths.length
                    ? `${paths.length} ${paths.length === 1 ? 'path' : 'paths'}`
                    : scanScope(run),
                  model,
                  run.startedAt ? `started ${env.time(run.startedAt)}` : '',
                ]
                  .filter(Boolean)
                  .join(' · '),
              ),
            ],
            { wrap: true },
          ),
          paths.length
            ? line(
                [
                  ...(allPaths ? paths : paths.slice(0, maxPaths)).map((path) =>
                    badge(path, 'subtle', { mono: true }),
                  ),
                  paths.length > maxPaths
                    ? link(allPaths ? 'Show fewer' : `Show all ${paths.length}`, () =>
                        actions.toggle(`paths:${id}`, !allPaths),
                      )
                    : null,
                ],
                { wrap: true, gap: 4 },
              )
            : null,
          mono(run.repository),
        ],
        { gap: 6 },
      ),
      line([
        ui.col({ grow: 1, shrink: true }, [
          ui.text(runPhaseLabel(run), {
            weight: 'semibold',
            role: 'status',
            color:
              run.status === 'error'
                ? 'status-danger'
                : run.status === 'completed'
                  ? 'status-success'
                  : 'text-strong',
          }),
        ]),
        muted(
          `${elapsedLabel(run.startedAt, run.finishedAt, env.now)}${
            plan?.settings.scan.maxTimeMinutes
              ? ` · limit ${timeLimitLabel(plan.settings.scan)}`
              : ''
          }`,
          { tabular: true, wrap: false },
        ),
      ]),
      hasDeterminateProgress(run)
        ? progress(counts.done, counts.total, `${runPhaseLabel(run)} progress`)
        : null,
      hasPhaseProgress(run) ? muted(progressLabel(run)) : null,
      line([
        ui.col({ grow: 1, shrink: true }, [muted(usageLabel(run), { tabular: true })]),
        run.status === 'running'
          ? link(
              busy === 'cancel' ? 'Stopping…' : 'Cancel scan',
              () => void actions.cancelRun(id),
              {
                disabled: !!busy,
              },
            )
          : null,
        !resumeProblem(run)
          ? link('Resume', () => void actions.resumeRun(id), { disabled: !!busy })
          : null,
        run.status !== 'running' && plan
          ? link('Run again', () => actions.openComposer(plan))
          : null,
      ]),
      error ? alert(error) : null,
      run.status === 'running' ? body(findingsPendingLabel(run)) : null,
      run.status === 'cancelled' && !run.partial
        ? callout('warning', 'Cancelled before it finished, so results are incomplete.')
        : null,
      partialLabel(run) ? callout('warning', partialLabel(run)!) : null,
      run.status === 'completed' && run.findings.length === 0
        ? stack(
            [
              heading('No findings reported', 13),
              muted('Check coverage to see what was reviewed.'),
            ],
            { gap: 2 },
          )
        : null,
      run.findings.length ? findings(ws, env, run) : null,
      run.status === 'completed' || run.partial ? coverage(ws, run) : null,
      runActivity(ws, env, run),
      runInfo(ws, env, run),
    ],
    { key: `detail-${id}`, gap: 12, label: 'Selected scan' },
  );
}

function findings(ws: Workspace, env: ViewEnv, run: ScanState) {
  return stack([
    line([ui.col({ grow: 1 }, [heading('Findings', 13)]), muted(severitySummary(run))]),
    ...sortedFindings(run).map((finding) => findingRow(ws, env, run, finding)),
  ]);
}

function findingRow(ws: Workspace, env: ViewEnv, run: ScanState, finding: Finding) {
  const { state, actions } = ws;
  const key = `finding:${run.runId}:${finding.id}`;
  const open = state.open[key] ?? false;
  const status = findingStatus(run, finding.id);
  return ui.frame(
    { key, w: 'full', radius: 6, fill: 'surface-2', border: 'border-weak', clip: 6 },
    [
      ui.row(
        {
          w: 'full',
          px: 10,
          py: 8,
          gap: 8,
          align: 'center',
          role: 'button',
          label: finding.title,
          focusable: true,
          hover: 'surface-hover',
          onPress: () => actions.toggle(key, !open),
        },
        [
          ui.icon(open ? 'chevron-down' : 'chevron-right', { size: 14, color: 'icon-weak' }),
          severityBadge(finding.severity),
          ui.text(finding.title, { grow: 1, shrink: true, weight: 'medium', wrap: true }),
          status ? toneBadge(status.label, status.tone) : null,
        ],
      ),
      open
        ? stack(
            [
              mono(
                `${finding.path}:${finding.line} · ${finding.cwe} · ${finding.confidence} confidence`,
              ),
              body(finding.summary),
              ...(finding.evidence
                ? (finding.snippets ?? [{ path: '', line: 0, code: finding.evidence }]).flatMap(
                    (snippet) => [
                      snippet.path
                        ? mono(`${snippet.path}${snippet.line ? `:${snippet.line}` : ''}`)
                        : null,
                      ui.code({
                        w: 'full',
                        content: snippet.code,
                        language: language(snippet.path || finding.path),
                        wrap: true,
                      }),
                    ],
                  )
                : []),
              heading('Suggested fix', 12),
              ui.markdown({ w: 'full', source: finding.remediation, size: 13 }),
              findingActionsRow(ws, env, run, finding),
            ],
            { px: 10, pb: 10, gap: 8 },
          )
        : null,
    ],
  );
}

/** Results of the latest validation and fix for this exact finding text, then one row of actions. */
function findingActionsRow(ws: Workspace, env: ViewEnv, run: ScanState, finding: Finding) {
  const { state, actions } = ws;
  const key = `finding:${run.runId}:${finding.id}`;
  const busy = state.busy[key];
  const text = findingText(finding);
  const shown = findingActions(state).map((kind) => ({
    kind,
    latest: latestOperation(state, kind, text),
  }));
  const label = (kind: 'validation' | 'fix', again: boolean) =>
    busy === kind
      ? 'Preparing…'
      : kind === 'fix'
        ? again
          ? 'Propose another fix'
          : 'Propose fix'
        : again
          ? 'Validate again'
          : 'Validate finding';
  return stack([
    ...shown.map(({ latest }) => (latest ? operationDetail(ws, env, latest, true) : null)),
    state.errors[key] ? alert(state.errors[key]) : null,
    line(
      [
        ...shown.map(({ kind, latest }) =>
          operationIdle(latest)
            ? button(
                label(kind, !!latest),
                () => void actions.prepareOperation(run, finding.id, kind),
                {
                  disabled: !!busy,
                  help:
                    kind === 'fix'
                      ? 'Writes a fix in a copy of the last commit. You review the diff first.'
                      : 'Checks the finding against the source. You approve first.',
                },
              )
            : null,
        ),
        button('Discuss in chat', () => void actions.discuss(run.runId ?? '', finding.id), {
          disabled: !!busy,
          help: "Asks this session's model to explain it.",
        }),
      ],
      { wrap: true },
    ),
  ]);
}

const operationTitle = (op: SecurityOperationState) =>
  op.kind !== 'policy'
    ? (op.plan.finding?.split('\n')[0] ?? 'Finding')
    : `Policy · ${projectName(op.repository)}${op.plan.path && op.plan.path !== '.' ? ` / ${op.plan.path}` : ''}`;

/** Policy drafts, and validations or fixes that belong to no scan shown above. */
function operations(ws: Workspace, env: ViewEnv, list: SecurityOperationState[]) {
  const { state, actions } = ws;
  const current =
    list.find((op) => op.operationId === state.selectedOperationId) ??
    list.find((op) => op.status === 'awaiting_answers') ??
    list[0];
  return stack([
    list.length > 1
      ? ui.col(
          { w: 'full', gap: 4, role: 'list', label: 'Recent operations' },
          list.map((op) =>
            ui.frame(
              {
                key: `op-${op.operationId}`,
                w: 'full',
                px: 10,
                py: 8,
                gap: 2,
                radius: 6,
                role: 'button',
                label: operationTitle(op),
                focusable: true,
                fill: 'surface-1',
                hover: 'surface-hover',
                selected: op.operationId === current?.operationId,
                border: op.operationId === current?.operationId ? 'border-strong' : 'border-weak',
                onPress: () => actions.selectOperation(op.operationId),
              },
              [
                line([
                  ui.text(operationTitle(op), {
                    grow: 1,
                    shrink: true,
                    weight: 'medium',
                    truncate: true,
                  }),
                  statusBadge(op.status, statusLabel(op.status)),
                ]),
                muted(`${operationKinds[op.kind]} · ${env.time(op.createdAt)}`),
              ],
            ),
          ),
        )
      : null,
    current
      ? stack([
          current.kind !== 'policy' ? heading(operationTitle(current), 13) : null,
          operationDetail(ws, env, current, false),
        ])
      : null,
  ]);
}

/** One policy draft, validation or fix: approval, progress, owner questions and result. */
function operationDetail(
  ws: Workspace,
  env: ViewEnv,
  op: SecurityOperationState,
  compact: boolean,
) {
  const { state, actions } = ws;
  const key = `operation:${op.operationId}`;
  const busy = !!state.busy[key];
  const error = state.errors[key] || op.error;
  const active = op.status === 'running' || op.status === 'awaiting_answers';
  const expired = Date.parse(op.plan.expiresAt) <= env.now;
  const { codex } = op.plan.settings;
  const result = op.result;
  const act = (method: Parameters<typeof actions.operation>[1], input?: Record<string, unknown>) =>
    void actions.operation(op.operationId, method, input);
  return card(
    [
      line([
        ui.col({ grow: 1 }, [ui.text(operationKinds[op.kind], { weight: 'semibold' })]),
        statusBadge(op.status, statusLabel(op.status)),
      ]),
      compact
        ? null
        : muted(
            `${op.repository}${op.plan.path && op.plan.path !== '.' ? ` / ${op.plan.path}` : ''}`,
          ),
      error ? alert(error) : null,
      ...(op.status === 'prepared'
        ? [
            ...(op.plan.mock
              ? [body('Mock operation: synthetic results, no model calls.')]
              : [
                  body(
                    `Approving sends repository source${op.kind === 'policy' ? '' : ', this finding'} and any context files to ${inferenceDestination(op.plan.settings)}.`,
                  ),
                  ui.text(op.plan.costNotice, { weight: 'semibold', wrap: true }),
                  op.kind === 'policy'
                    ? body('You get a draft to review. Nothing is written to the repository.')
                    : null,
                  op.kind === 'fix'
                    ? body(
                        'The fix is written in a copy of the last commit. Your files change only if you apply the diff.',
                      )
                    : null,
                ]),
            disclosure(ws, `${key}:route`, 'Model and route', () => [
              body(`${codex.model} · ${codex.reasoningEffort} reasoning`),
              body(describeInferenceRoute(op.plan.settings)),
            ]),
            expired ? callout('danger', 'This preview has expired. Prepare it again.') : null,
            line([
              button(
                busy ? 'Starting…' : op.plan.mock ? 'Start mock run' : 'Approve and start',
                () => act('operationStart'),
                { variant: 'primary', loading: busy, disabled: expired },
              ),
            ]),
          ]
        : []),
      active
        ? muted(
            `${phaseLabel(op.phase)} · ${elapsedLabel(op.startedAt, null, env.now)}${
              op.estimatedCostUsd !== undefined
                ? ` · estimated USD ${op.estimatedCostUsd.toFixed(2)}`
                : ''
            }`,
            { tabular: true },
          )
        : null,
      op.question
        ? stack([
            heading('Questions from the policy draft', 12),
            ...op.question.questions.map((question, index) =>
              ui.row({ w: 'full', gap: 8, align: 'start' }, [
                ui.text(`${index + 1}.`, { color: 'text-weak', tabular: true }),
                ui.col({ grow: 1, shrink: true }, [body(question)]),
              ]),
            ),
            labeled(
              'Your answer',
              ui.field({
                key: `field-answer-${op.operationId}`,
                w: 'full',
                editor: env.editors.answer,
                label: 'Answer security questions',
                multiline: true,
                disabled: busy,
              }),
              `Answer each question, or say you don't know. Sent to ${inferenceDestination(op.plan.settings)}.`,
            ),
            line([
              button(
                'Send answer',
                () =>
                  act('operationAnswer', {
                    questionId: op.question!.id,
                    answer: state.form.answer.slice(0, 8000),
                  }),
                { variant: 'primary', disabled: busy || !state.form.answer.trim() },
              ),
            ]),
          ])
        : null,
      active ? line([button('Cancel', () => act('operationCancel'), { disabled: busy })]) : null,
      result?.kind === 'fix'
        ? stack([
            ui.text(
              `${fixStatusLabel(result.status)}${
                result.resolution === 'applied' || result.resolution === 'discarded'
                  ? ` · ${result.resolution}`
                  : ''
              }`,
              { weight: 'semibold' },
            ),
            result.report ? body(result.report) : null,
            result.diff ? diff(result.diff, 'Proposed change') : muted('No files were changed.'),
            result.truncated
              ? callout('warning', 'Diff truncated here; applying uses the whole change.')
              : null,
            result.resolution === 'pending'
              ? line(
                  [
                    button(
                      'Apply to working tree',
                      () => act('operationResolve', { action: 'apply' }),
                      {
                        variant: 'primary',
                        disabled: busy,
                      },
                    ),
                    button('Discard', () => act('operationResolve', { action: 'discard' }), {
                      disabled: busy,
                    }),
                    muted('Applying does not commit.'),
                  ],
                  { wrap: true },
                )
              : null,
          ])
        : null,
      result?.kind === 'validation'
        ? stack([
            ui.text(`${dispositionLabel(result.disposition)} · static source review`, {
              weight: 'semibold',
              wrap: true,
            }),
            body(result.report),
            result.truncated
              ? callout('warning', 'Preview truncated. The full result is in the local SDK output.')
              : null,
          ])
        : null,
      result?.kind === 'policy'
        ? stack([
            muted(
              `Draft for ${result.targetPath}. Not written to disk; copy what you want to keep.`,
            ),
            ui.code({ w: 'full', content: result.content, language: 'markdown', wrap: true }),
            result.diff
              ? disclosure(ws, `${key}:diff`, 'Changes to the existing SECURITY.md', () => [
                  diff(result.diff!, 'Policy changes'),
                ])
              : null,
            ...(result.reviewNotes ?? []).map((item) => muted(item)),
            result.truncated
              ? callout('warning', 'Preview truncated. The full result is in the local SDK output.')
              : null,
          ])
        : null,
    ],
    { key: `card-${key}`, fill: compact ? 'surface-1' : 'surface-2' },
  );
}

/** A unified diff, highlighted by the host. */
const diff = (content: string, label: string) =>
  ui.code({ w: 'full', label, content, language: 'diff' });

const dispositions: Record<string, { label: string; tone?: 'good' | 'warn' }> = {
  reported: { label: 'Finding reported', tone: 'warn' },
  needs_follow_up: { label: 'Needs follow-up', tone: 'warn' },
  no_issue_found: { label: 'No issue found', tone: 'good' },
  rejected: { label: 'Rejected' },
  not_applicable: { label: 'Not applicable' },
};

function coverage(ws: Workspace, run: ScanState) {
  const reported = run.assessment?.coverage;
  const c = reported && reported.source !== 'unavailable' ? reported : undefined;
  const matching = run.assessment?.repositoryFindings;
  type Counted = { total: number | null; items: unknown[]; omitted: number };
  /** One titled block of coverage. Hidden when the scan reported nothing for it. */
  const block = (title: string, list: Counted, children: Child[]) =>
    list.total
      ? group(
          title,
          [...children, list.omitted ? muted(`${list.omitted} more not shown.`) : null],
          list.total,
        )
      : null;
  const empty = c
    ? (
        [
          ['review surfaces', c.surfaces],
          ['deferred work', c.deferred],
          ['open questions', c.openQuestions],
          ['exclusions', c.explicitExclusions],
          ['limitations', c.limitations],
        ] as const
      )
        .filter(([, list]) => !list.total)
        .map(([name]) => name)
    : [];
  return stack([
    muted(resultCountsLabel(run)),
    disclosure(
      ws,
      `coverage:${run.runId}`,
      'Coverage',
      () => [
        ...(c
          ? [
              stats([
                ['Surfaces reviewed', c.surfaces.total],
                ['Deferred', c.deferred.total],
                ['Open questions', c.openQuestions.total],
              ]),
              block('Review surfaces', c.surfaces, [
                stack(
                  c.surfaces.items.map((surface) =>
                    line(
                      [
                        ui.col({ grow: 1, shrink: true, gap: 2 }, [
                          body(surface.label ?? 'Unnamed surface'),
                          surface.riskArea ? muted(surface.riskArea) : null,
                        ]),
                        toneBadge(
                          dispositions[surface.disposition]?.label ?? 'Unknown',
                          dispositions[surface.disposition]?.tone,
                        ),
                      ],
                      { align: 'start' },
                    ),
                  ),
                  { gap: 6 },
                ),
              ]),
              block('Deferred work', c.deferred, [
                bullets(
                  c.deferred.items.map((item) =>
                    stack(
                      [
                        body(item.reason ?? 'No reason reported'),
                        item.paths.items.length ? chips(item.paths.items) : null,
                      ],
                      { gap: 4 },
                    ),
                  ),
                ),
              ]),
              block('Open questions', c.openQuestions, [
                bullets(
                  c.openQuestions.items.map(
                    (item) => item.question ?? 'Question details unavailable',
                  ),
                ),
              ]),
              c.scopeIncludePaths.total ||
              c.scopeExcludePaths.total ||
              c.reviewExcludedPaths.total ||
              c.explicitExclusions.total
                ? group('Scope', [
                    facts([
                      c.scopeIncludePaths.total
                        ? ['Included', chips(c.scopeIncludePaths.items)]
                        : null,
                      c.scopeExcludePaths.total || c.reviewExcludedPaths.total
                        ? [
                            'Excluded',
                            chips([...c.scopeExcludePaths.items, ...c.reviewExcludedPaths.items]),
                          ]
                        : null,
                      ...c.explicitExclusions.items.map(
                        (item) =>
                          [
                            'Skipped',
                            [
                              chips([item.pattern ?? 'Unspecified']),
                              item.reason ? muted(item.reason) : null,
                            ],
                          ] as const,
                      ),
                    ]),
                  ])
                : null,
              block('Limitations', c.limitations, [bullets(c.limitations.items)]),
              empty.length ? muted(`Nothing reported for ${empty.join(', ')}.`) : null,
            ]
          : [muted('The scan did not report what it reviewed.')]),
        matching?.available
          ? group('Known findings in this repository', [
              stats([
                ['Open', matching.open],
                ['Closed', matching.closed],
                ['Seen in this scan', matching.confirmedInLatestScan],
              ]),
            ])
          : null,
        ...(run.assessment?.notes ?? []).map((item) => muted(item)),
        run.skipped || run.assessment?.returnedFindings.informational
          ? muted(
              'Informational and unclassified items are not listed here. They are in the full local SDK result.',
            )
          : null,
      ],
      { badge: coverageLabel(run) || undefined },
    ),
  ]);
}

function runActivity(ws: Workspace, env: ViewEnv, run: ScanState) {
  const rows = activityRows(run);
  const summary = [workerSummary(run), dispatchLabel(run)].filter(Boolean).join(' · ');
  return disclosure(
    ws,
    `activity:${run.runId}`,
    'Activity',
    () => [
      latestUpdate(run) ? body(latestUpdate(run)!) : null,
      summary ? muted(summary) : null,
      rows.length
        ? stack(
            workerActivityRows(run)
              .slice(0, 4)
              .map((activity) =>
                line(
                  [
                    ui.text(activityActor(activity.worker), {
                      w: 72,
                      size: 12,
                      color: 'text-weak',
                    }),
                    ui.col({ grow: 1, shrink: true }, [body(activityText(activity))]),
                    statusBadge(activity.status, activityStatusLabel(activity.status, run)),
                  ],
                  { align: 'start' },
                ),
              ),
            { gap: 6 },
          )
        : muted(run.status === 'running' ? 'Waiting for activity.' : 'No activity recorded.'),
      rows.length || run.events.length
        ? disclosure(ws, `history:${run.runId}`, 'History', () => [
            stack(
              [
                ...rows.map((activity) =>
                  timelineRow(env.clock(activity.updatedAt), [
                    body(
                      `${activityActor(activity.worker)} · ${activityText(activity)} · ${activityStatusLabel(activity.status, run)}`,
                    ),
                    activity.paths.length ? mono(activity.paths.join(', ')) : null,
                  ]),
                ),
                ...[...run.events]
                  .reverse()
                  .slice(0, 20)
                  .map((event) => timelineRow(env.clock(event.time), [body(event.message)])),
              ],
              { gap: 6 },
            ),
          ])
        : null,
    ],
    { open: run.status === 'running' },
  );
}
const timelineRow = (time: string, children: Child[]) =>
  ui.row({ w: 'full', gap: 10, align: 'start' }, [
    ui.text(time, { w: 64, size: 12, color: 'text-weak', tabular: true, mono: true }),
    ui.col({ grow: 1, shrink: true, gap: 2 }, children),
  ]);

function runInfo(ws: Workspace, env: ViewEnv, run: ScanState) {
  const usage = run.telemetry?.measurement?.usage;
  const cost = run.telemetry?.measurement?.cost;
  const model = run.model ?? run.plan?.settings.codex.model;
  const notices = [trustedAccessLabel(run), targetChangedLabel(run)].filter(
    (notice): notice is string => !!notice,
  );
  return disclosure(ws, `info:${run.runId}`, 'Usage and details', () => [
    group('Usage', [
      facts([
        ['Cost', [usageLabel(run), muted(usageContext(run))]],
        usageRangeLabel(run) ? ['Range', usageRangeLabel(run)] : null,
        usage
          ? [
              'Input tokens',
              `${env.number(usage.inputTokens)} (${env.number(usage.cachedInputTokens)} cached)`,
            ]
          : null,
        usage ? ['Output tokens', env.number(usage.outputTokens)] : null,
        cost?.model || cost?.pricingAsOf
          ? ['Priced as', [cost?.model, cost?.pricingAsOf].filter(Boolean).join(', prices of ')]
          : null,
      ]),
    ]),
    group('Scan', [
      facts([
        ['Repository', mono(run.repository, { color: 'text-base' })],
        [
          'Scope',
          scopeItems(run).map((item) =>
            item.path ? mono(item.text, { color: 'text-base' }) : body(item.text),
          ),
        ],
        model ? ['Model', model] : null,
        run.telemetry?.authentication ? ['Signed in with', run.telemetry.authentication] : null,
        run.plan?.scanPrompt ? ['Focus', run.plan.scanPrompt] : null,
        run.plan?.contextFiles.length
          ? [
              'Context files',
              run.plan.contextFiles.map((file) => mono(file.path, { color: 'text-base' })),
            ]
          : null,
        run.deepProgress ? ['Deep review', deepProgressLabel(run)] : null,
        reconnectLabel(run) ? ['Connection', reconnectLabel(run)] : null,
        notices.length ? ['Notices', notices] : null,
      ]),
    ]),
    group('Reference', [
      facts([
        ['Run ID', mono(run.runId ?? '', { color: 'text-base' })],
        run.scanId ? ['SDK scan ID', mono(run.scanId, { color: 'text-base' })] : null,
        run.scanDirectory ? ['Saved files', mono(run.scanDirectory, { color: 'text-base' })] : null,
      ]),
    ]),
    run.archived ? muted('Restored from local history.') : null,
  ]);
}
