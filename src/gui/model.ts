import { asState, type ScanState } from '../types.ts';
import type { ScanInputs, ScanPlan } from '../core/scan-plan';
import type { SecurityOperationInputs, SecurityOperationState } from '../core/security-operations';
import { latestAvailableDraft } from '../plan-view.ts';
import { findingText, splitPaths, userError, type SignInInfo } from '../scan-display.ts';

/** The id of the server part's RPC, as `src/rpc.ts` defines it. */
export const RPC_ID = 'opencode-codex-security';

export interface Catalog {
  engine?: string;
  runs: ScanState[];
  drafts: ScanState[];
  preview?: ScanState;
  maxConcurrent: number;
  historyError?: string;
}
export interface Capabilities {
  policy: boolean;
  validation: boolean;
  fix?: boolean;
}
/** What the server's `setup` RPC returns. */
export interface SetupInfo {
  route: {
    provider: string;
    baseUrl?: string;
    model: string;
    reasoningEffort: string;
    daybreak: boolean;
    auth: string;
  };
  configFile: string;
  codexConfigFile: string;
  profile?: string;
  profiles: string[];
  runtime: { node: string | null; python: string | null };
  signIn?: SignInInfo;
}

export type Mode = 'default' | 'standard' | 'deep';
export type Scope = 'repository' | 'paths' | 'uncommitted' | 'since';
export const formFields = [
  'repository',
  'cost',
  'minutes',
  'focus',
  'paths',
  'base',
  'model',
  'documents',
  'answer',
  'filter',
] as const;
export type FormField = (typeof formFields)[number];
export type Form = Record<FormField, string>;

export interface Composer {
  /** A prepared plan waiting for approval. Absent while the form shows. */
  preview?: ScanPlan;
  mode: Mode;
  effort: string;
  scope: Scope;
  busy: boolean;
  error: string;
}

/** What a workspace needs from the app. The Desktop host and the tests each provide one. */
export interface WorkspaceHost {
  directory: string;
  /** Calls the server part's RPC for this workspace and returns the method's output. */
  rpc(method: string, input?: unknown): Promise<unknown>;
  /** Asks for a redraw after state changed. */
  changed(): void;
  /** The wall clock in milliseconds. */
  now(): number;
  /** Tells the host that `form` was changed by code, so text fields can follow. */
  formChanged?(): void;
  /** The session to hand a finding to, when there is one. */
  sessionId?(): string | undefined;
}

type RpcResponse = { ok: boolean; status: number; json?: unknown; text?: string; error?: string };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Reads the answer of `POST /api/rpc/<id>/<method>`: `{ output }` on success, and an RPC error
 * with a `message` otherwise.
 */
export function readRpcResponse(response: RpcResponse): unknown {
  const body = response.json;
  if (response.ok)
    return isRecord(body) && 'output' in body && Object.keys(body).length === 1
      ? body.output
      : body;
  const message =
    (isRecord(body) && typeof body.message === 'string' && body.message) ||
    response.error ||
    (response.status
      ? `The OpenCode server answered ${response.status}.`
      : 'Could not reach the OpenCode server.');
  throw new Error(message);
}

function readCatalog(value: unknown): Catalog {
  if (!isRecord(value) || !Array.isArray(value.runs))
    throw new Error('Could not read scan history. Update the server plugin and reopen Security.');
  const catalog = value as unknown as Catalog;
  return {
    ...catalog,
    runs: catalog.runs.map(asState),
    drafts: (catalog.drafts ?? []).map(asState),
    maxConcurrent: catalog.maxConcurrent ?? 2,
  };
}
function readOperations(value: unknown): SecurityOperationState[] {
  const list = Array.isArray(value) ? value : isRecord(value) ? value.operations : undefined;
  if (!Array.isArray(list)) throw new Error('Could not read policy and validation operations.');
  return list as SecurityOperationState[];
}
function readSetup(value: unknown): SetupInfo {
  const setup = value as SetupInfo | null;
  if (!setup?.route || !Array.isArray(setup.profiles) || !setup.runtime)
    throw new Error('Could not read the setup. Update the server plugin and reopen Security.');
  return setup;
}

/**
 * Serialises fetches: a request made while one is in flight runs once after it finishes, so the
 * last applied result always started after the last change notification.
 */
function coalesced(task: () => Promise<void>) {
  let running: Promise<void> | undefined;
  let again = false;
  return function request(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await task();
        } while (again);
      } finally {
        running = undefined;
      }
    })();
    return running;
  };
}

const blankForm = (directory: string): Form => ({
  repository: directory,
  cost: '',
  minutes: '',
  focus: '',
  paths: '',
  base: '',
  model: '',
  documents: '',
  answer: '',
  filter: '',
});
const blankComposer = (): Composer => ({
  mode: 'default',
  effort: '',
  scope: 'repository',
  busy: false,
  error: '',
});

/**
 * One workspace's scans, operations and setup, and everything the panel does with them. It owns
 * no UI: the views read `state` and call the actions, and `host.changed()` asks for a redraw.
 */
export function createWorkspace(host: WorkspaceHost) {
  const state = {
    directory: host.directory,
    catalog: { runs: [], drafts: [], maxConcurrent: 2 } as Catalog,
    operations: [] as SecurityOperationState[],
    capabilities: undefined as Capabilities | undefined,
    loaded: false,
    connectionError: '',
    setup: { info: undefined as SetupInfo | undefined, error: '', busy: false },
    selectedRunId: undefined as string | undefined,
    selectedOperationId: undefined as string | undefined,
    composer: undefined as Composer | undefined,
    form: blankForm(host.directory),
    /** Disclosures the user opened or closed, by key. Absent means the default. */
    open: {} as Record<string, boolean>,
    showAllRuns: false,
    /** What is in flight, by key: a run, an operation or a finding. */
    busy: {} as Record<string, string>,
    /** The last error of an action, by the same keys. */
    errors: {} as Record<string, string>,
  };
  let stopped = false;
  const changed = () => {
    if (!stopped) host.changed();
  };
  const setForm = (values: Partial<Form>) => {
    Object.assign(state.form, values);
    host.formChanged?.();
  };

  const refreshScans = coalesced(async () => {
    try {
      const next = readCatalog(await host.rpc('list'));
      if (stopped) return;
      state.catalog = next;
      state.connectionError = '';
      state.loaded = true;
      // With no scans yet, the panel opens on the form.
      if (!state.composer && !next.runs.length) state.composer = blankComposer();
    } catch (error) {
      if (stopped) return;
      state.connectionError = userError(error);
    }
    changed();
  });
  const refreshOperations = coalesced(async () => {
    try {
      const next = readOperations(await host.rpc('operationList'));
      if (stopped) return;
      state.operations = next;
      changed();
    } catch {
      /* Operation errors surface on the action that caused them; scans stay usable. */
    }
  });
  const loadCapabilities = async () => {
    try {
      const flags = (await host.rpc('capabilities')) as Capabilities | null;
      if (stopped || !flags || !(flags.policy || flags.validation)) return;
      state.capabilities = flags;
      changed();
    } catch {
      /* Scans still work without policy and validation. */
    }
  };
  const loadSetup = async () => {
    try {
      const next = readSetup(await host.rpc('setup'));
      if (stopped) return;
      state.setup.info = next;
      state.setup.error = '';
    } catch (error) {
      if (stopped) return;
      state.setup.error = userError(error);
    }
    changed();
  };
  const refresh = () => Promise.all([refreshScans(), refreshOperations()]).then(() => {});

  /** Runs one action for `key`, keeping its busy mark and its error. A second press is ignored. */
  const perform = async (key: string, label: string, action: () => Promise<void>) => {
    if (state.busy[key]) return;
    state.busy[key] = label;
    delete state.errors[key];
    changed();
    try {
      await action();
    } catch (error) {
      state.errors[key] = userError(error);
    } finally {
      delete state.busy[key];
      changed();
    }
  };
  const setupAction = async (action: () => Promise<unknown>, after?: () => void) => {
    if (state.setup.busy) return;
    state.setup.busy = true;
    state.setup.error = '';
    changed();
    try {
      await action();
      await loadSetup();
      after?.();
    } catch (error) {
      state.setup.error = userError(error);
    } finally {
      state.setup.busy = false;
      changed();
    }
  };
  const composerAction = async (action: (composer: Composer) => Promise<void>) => {
    const composer = state.composer;
    if (!composer || composer.busy) return;
    composer.busy = true;
    composer.error = '';
    changed();
    try {
      await action(composer);
    } catch (error) {
      composer.error = userError(error);
    } finally {
      composer.busy = false;
      changed();
    }
  };

  const actions = {
    refresh,
    refreshScans,
    refreshOperations,
    loadSetup,
    /** The first load. Safe to call again after a reconnect. */
    start() {
      void refresh();
      void loadCapabilities();
      void loadSetup();
    },
    stop() {
      stopped = true;
    },
    toggle(key: string, open: boolean) {
      state.open[key] = open;
      changed();
    },
    selectRun(runId: string | undefined) {
      state.selectedRunId = runId;
      changed();
    },
    selectOperation(operationId: string) {
      state.selectedOperationId = operationId;
      changed();
    },
    showAllRuns(all: boolean) {
      state.showAllRuns = all;
      changed();
    },

    /** Opens the form: blank, or filled in from `plan` to change and prepare again. */
    openComposer(plan?: ScanPlan) {
      const changes = plan?.changes;
      state.composer = {
        ...blankComposer(),
        mode: plan?.inputs.mode ?? 'default',
        effort: plan?.inputs.reasoningEffort ?? '',
        scope: changes
          ? changes === 'uncommitted'
            ? 'uncommitted'
            : 'since'
          : plan?.scopePaths.length
            ? 'paths'
            : 'repository',
      };
      setForm({
        repository: plan?.repository ?? state.directory,
        focus: plan?.scanPrompt ?? '',
        paths: plan?.scopePaths.join('\n') ?? '',
        base: changes && changes !== 'uncommitted' ? changes : '',
        documents: plan?.contextFiles.map((file) => file.path).join('\n') ?? '',
        minutes: plan?.inputs.maxTimeMinutes?.toString() ?? '',
        cost: plan?.inputs.maxCostUsd?.toString() ?? '',
        model: plan?.inputs.model ?? '',
      });
      if (plan?.inputs.model) state.open['composer:model'] = true;
      changed();
    },
    /** Opens a prepared plan for approval, such as one a model tool prepared. */
    reviewPlan(plan: ScanPlan) {
      actions.openComposer(plan);
      if (state.composer) state.composer.preview = plan;
      changed();
    },
    closeComposer() {
      if (state.composer?.busy || !state.catalog.runs.length) return;
      state.composer = undefined;
      changed();
    },
    editComposer() {
      if (state.composer) state.composer.preview = undefined;
      changed();
    },
    setComposer(values: Partial<Pick<Composer, 'mode' | 'effort' | 'scope'>>) {
      if (state.composer) Object.assign(state.composer, values);
      changed();
    },
    /** The user typed in a text field. A new repository clears what belonged to the old one. */
    typed(field: FormField, text: string) {
      if (state.form[field] === text) return;
      state.form[field] = text;
      if (field === 'repository' && state.composer) {
        state.composer.scope = 'repository';
        setForm({ paths: '', documents: '' });
      }
      if (field === 'repository' || field === 'filter' || field === 'answer') changed();
    },
    prepare: () =>
      composerAction(async (composer) => {
        const form = state.form;
        const paths = splitPaths(form.paths);
        if (composer.scope === 'paths' && !paths.length)
          throw new Error('Add at least one path, or scan the whole repository.');
        if (composer.scope === 'since' && !form.base.trim())
          throw new Error('Enter the branch or commit to compare with.');
        const input: ScanInputs = {
          repository: form.repository.trim() || state.directory,
          scanPrompt: form.focus,
          ...(composer.scope === 'uncommitted'
            ? { changes: 'uncommitted' }
            : composer.scope === 'since'
              ? { changes: form.base.trim() }
              : { scopePaths: composer.scope === 'paths' ? paths : [] }),
          contextFiles: splitPaths(form.documents),
          ...(composer.mode !== 'default' ? { mode: composer.mode } : {}),
          ...(Number(form.minutes) > 0 ? { maxTimeMinutes: Number(form.minutes) } : {}),
          ...(composer.effort ? { reasoningEffort: composer.effort } : {}),
          ...(Number(form.cost) > 0 ? { maxCostUsd: Number(form.cost) } : {}),
          ...(form.model.trim() ? { model: form.model.trim() } : {}),
        };
        const next = asState(await host.rpc('prepare', input));
        if (!next.plan) throw new Error('The server did not return a scan preview.');
        composer.preview = next.plan;
        void refreshScans();
      }),
    startScan: () =>
      composerAction(async (composer) => {
        if (!composer.preview) return;
        const run = asState(await host.rpc('start', { planId: composer.preview.id }));
        await refreshScans();
        state.selectedRunId = run.runId;
        state.composer = undefined;
      }),

    cancelRun: (runId: string) =>
      perform(`run:${runId}`, 'cancel', async () => {
        await host.rpc('cancel', { runId });
        await refreshScans();
      }),
    resumeRun: (runId: string) =>
      perform(`run:${runId}`, 'resume', async () => {
        const next = asState(await host.rpc('prepare', { resumeRunId: runId }));
        if (next.plan) actions.reviewPlan(next.plan);
      }),

    prepareOperation: (run: ScanState, findingId: string, kind: 'validation' | 'fix') =>
      perform(`finding:${run.runId}:${findingId}`, kind, async () => {
        const finding = run.findings.find((item) => item.id === findingId);
        if (!finding || !run.runId) return;
        const input: SecurityOperationInputs = {
          kind,
          source: { runId: run.runId, findingId },
          repository: run.repository,
          finding: findingText(finding),
        };
        await host.rpc('operationPrepare', input);
        await refreshOperations();
      }),
    discuss: (runId: string, findingId: string) =>
      perform(`finding:${runId}:${findingId}`, 'discuss', async () => {
        const sessionID = host.sessionId?.();
        if (!sessionID) throw new Error('Open a session to discuss this finding.');
        await host.rpc('discuss', { runId, findingId, sessionID });
      }),
    operation: (
      operationId: string,
      method: 'operationStart' | 'operationCancel' | 'operationResolve' | 'operationAnswer',
      input: Record<string, unknown> = {},
    ) =>
      perform(`operation:${operationId}`, method, async () => {
        await host.rpc(method, { operationId, ...input });
        if (method === 'operationAnswer') setForm({ answer: '' });
        await refreshOperations();
        // A fix that was applied or a validation that finished changes the finding's status.
        if (method === 'operationResolve') void refreshScans();
      }),

    setProfile: (profile: string) =>
      setupAction(
        () => host.rpc('setProfile', { profile }),
        () => void refresh(),
      ),
    signIn: (device: boolean) => setupAction(() => host.rpc('signIn', device ? { device } : {})),
    signInCancel: () => setupAction(() => host.rpc('signInCancel')),
  };

  return { state, actions };
}
export type Workspace = ReturnType<typeof createWorkspace>;
export type WorkspaceState = Workspace['state'];

// What the views derive from the state. Pure, so the tests can check them without a host.

export const runningCount = (state: WorkspaceState) =>
  state.catalog.runs.filter((run) => run.status === 'running').length;
export const currentRun = (state: WorkspaceState): ScanState | undefined =>
  state.catalog.runs.find((run) => run.runId === state.selectedRunId) ?? state.catalog.runs[0];
/** A plan a model tool prepared, offered for review while the form is closed. */
export const draftPlan = (state: WorkspaceState, now: number) =>
  state.composer ? undefined : latestAvailableDraft(state.catalog, now)?.plan;
/** Validations and fixes started from a finding are shown on that finding. */
export const unattached = (state: WorkspaceState) =>
  state.operations.filter((op) => !op.plan.source);
export const waitingForAnswers = (state: WorkspaceState) =>
  state.operations.filter((op) => op.status === 'awaiting_answers').length;
export const operationsNeedAttention = (state: WorkspaceState) =>
  unattached(state).some((op) => ['prepared', 'running', 'awaiting_answers'].includes(op.status));
/** The validation and fix buttons a finding offers, in order. */
export const findingActions = (state: WorkspaceState): ('validation' | 'fix')[] =>
  state.capabilities && state.capabilities.validation
    ? (state.capabilities.fix ?? true)
      ? ['validation', 'fix']
      : ['validation']
    : [];
/** The latest validation or fix of this exact finding text. */
export function latestOperation(
  state: WorkspaceState,
  kind: 'validation' | 'fix',
  finding: string,
): SecurityOperationState | undefined {
  return state.operations
    .filter((op) => op.kind === kind && op.plan.finding === finding)
    .reduce<SecurityOperationState | undefined>(
      (best, op) => (!best || op.createdAt > best.createdAt ? op : best),
      undefined,
    );
}
export const operationIdle = (op: SecurityOperationState | undefined) =>
  !op || op.status === 'completed' || op.status === 'cancelled' || op.status === 'error';
/** Whether the elapsed-time labels are moving, so the panel needs a clock. */
export const needsClock = (state: WorkspaceState) =>
  runningCount(state) > 0 ||
  state.operations.some((op) => op.status === 'running' || op.status === 'awaiting_answers');
export const signInPending = (state: WorkspaceState) => !!state.setup.info?.signIn?.pending;
export function setupNeedsAttention(state: WorkspaceState, missingRuntime: number) {
  const signIn = state.setup.info?.signIn;
  return (
    !!state.setup.error ||
    missingRuntime > 0 ||
    signIn?.state === 'needed' ||
    !!signIn?.pending ||
    !!signIn?.error
  );
}
