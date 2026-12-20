import plugin from '@opencode/plugin';
import { isAbsoluteLocalDirectory } from '../plan-view.ts';
import { setContract } from './kit.ts';
import {
  RPC_ID,
  createWorkspace,
  formFields,
  needsClock,
  readRpcResponse,
  signInPending,
  type FormField,
  type Workspace,
} from './model.ts';
import { loadingPanel, noProject, securityPanel, type ViewEnv } from './views.ts';

const PANEL = 'security';
/** Seconds between refreshes when no server event arrived. */
const fallbackSeconds = 30;
const two = (value: number) => String(value).padStart(2, '0');

/**
 * The Desktop part: one Security tab in a session's side region. OpenCode Desktop runs this once
 * per window. All scan work happens in the server part; this draws its state and calls its RPC.
 */
export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService('Server');
  const Sessions = ctx.GetService('Sessions');
  const Layout = ctx.GetService('Layout');
  const Toast = ctx.GetService('Toast');
  const System = ctx.GetService('System');
  const I18n = ctx.GetService('I18n');
  setContract(plugin.contract);

  /** Fired after anything the panel draws has changed. Its version is the render's memo key. */
  const changed = ctx.CreateSignal();
  const workspaces = new Map<string, Workspace>();
  /** The workspace whose form the text fields show. */
  let active: Workspace | undefined;

  // The host owns the text of a field. Each field follows the active workspace's form.
  const editors = {} as Record<FormField, Editor>;
  for (const name of formFields) editors[name] = ctx.CreateEditor('');
  const showForm = () => {
    if (!active) return;
    for (const name of formFields) {
      const text = active.state.form[name];
      if (editors[name].Text() !== text) editors[name].SetText(text);
    }
  };
  for (const name of formFields)
    editors[name].Changed.Connect((text) => active?.actions.typed(name, text));

  const open = (directory: string) => {
    const existing = workspaces.get(directory);
    if (existing) return existing;
    const workspace: Workspace = createWorkspace({
      directory,
      // Every call is scoped to this workspace, never to the server's default folder.
      rpc: async (method, input = {}) =>
        readRpcResponse(await Server.RpcAsync(RPC_ID, method, input, { directory, timeout: 120 })),
      changed: () => changed.Fire(),
      now: () => System.Now(),
      formChanged: () => {
        if (active === workspace) showForm();
      },
      sessionId: () => {
        const session = Sessions.Routed();
        return session && session.directory === directory ? session.id : undefined;
      },
    });
    workspaces.set(directory, workspace);
    workspace.actions.start();
    return workspace;
  };
  /** Workspaces whose server state changed while their panel was not showing. */
  const stale = new Set<Workspace>();
  const showing = () => {
    const shown = Layout.PanelState(PANEL);
    return shown === 'visible' || shown === 'selected';
  };
  /** Reloads a workspace now if its panel shows, and otherwise when it next does. */
  const reload = (workspace: Workspace, load: () => void) => {
    if (workspace === active && showing()) load();
    else stale.add(workspace);
  };
  const activate = (directory: string) => {
    const workspace = open(directory);
    if (stale.delete(workspace)) workspace.actions.start();
    if (active === workspace) return;
    active = workspace;
    showForm();
    changed.Fire();
  };

  /** A render must not change state, so loading and the text fields wait until it is over. */
  const afterRender = (directory: string) => {
    try {
      task.defer(activate, directory);
    } catch {
      setTimeout(activate, 0, directory);
    }
  };

  /** Only a local session's own folder may be scanned; never a remote server's or a default home. */
  const localDirectory = (props: { directory: string }) =>
    Server.IsLocal() && isAbsoluteLocalDirectory(props.directory) ? props.directory : undefined;

  const env = (now: number): ViewEnv => ({
    editors,
    now,
    time: (value) => {
      const at = value ? Date.parse(value) : Number.NaN;
      return Number.isFinite(at) ? I18n.Date(at, 'time') : '';
    },
    clock: (value) => {
      const at = Date.parse(value);
      if (!Number.isFinite(at)) return '';
      const local = new Date(at + System.UtcOffset(at) * 1000);
      return `${two(local.getUTCHours())}:${two(local.getUTCMinutes())}:${two(local.getUTCSeconds())}`;
    },
    number: (value) => I18n.Number(value),
    openExternal: (url) => {
      if (/^https:\/\//.test(url)) System.OpenExternal(url);
    },
  });

  // Scan and operation updates arrive as events of the server part's RPC.
  Server.OnEvent(`rpc.${RPC_ID}.`).Connect((event) => {
    const exact = event.directory ? workspaces.get(event.directory) : undefined;
    const operations = event.type.endsWith('.operationChanged');
    for (const workspace of exact ? [exact] : workspaces.values())
      reload(workspace, () =>
        operations
          ? void workspace.actions.refreshOperations()
          : void workspace.actions.refreshScans(),
      );
  });
  // A server that came back, such as after a restart, may have missed events.
  Server.Connected.Connect((up) => {
    if (up) for (const workspace of workspaces.values()) reload(workspace, workspace.actions.start);
  });

  // One clock: elapsed-time labels, a sign-in in progress, and a slow refresh for missed events.
  let seconds = 0;
  const clock = setInterval(() => {
    seconds += 1;
    if (!active || !showing()) return;
    if (stale.delete(active)) active.actions.start();
    if (needsClock(active.state)) changed.Fire();
    if (signInPending(active.state) && seconds % 2 === 0) void active.actions.loadSetup();
    if (seconds % fallbackSeconds === 0) void active.actions.refresh();
  }, 1000);
  ctx.Disposing.Connect(() => {
    clearInterval(clock);
    for (const workspace of workspaces.values()) workspace.actions.stop();
  });

  ctx.AddPanel({
    id: PANEL,
    title: 'Security',
    description: 'Scan this project with Codex Security',
    icon: 'shield',
    width: 580,
    onFocus: (props) => {
      const directory = localDirectory(props);
      if (directory) activate(directory);
    },
    render: (view, props) => {
      const directory = localDirectory(props);
      if (!directory) return view.Memo('no-project', 0, noProject);
      const workspace = workspaces.get(directory);
      if (!workspace || workspace !== active || stale.has(workspace)) afterRender(directory);
      if (!workspace) return view.Memo('loading', 0, loadingPanel);
      const now = System.Now();
      return view.Memo('security', `${directory}\n${changed.Version()}`, () =>
        securityPanel(workspace, env(now)),
      );
    },
  });

  ctx.AddCommand({
    id: 'open',
    title: 'Security: open scans',
    group: 'Security',
    slash: { name: 'security' },
    run: () => {
      if (Sessions.Routed()) Layout.OpenPanel(PANEL);
      else Toast.Info('Open a local project session to use Security');
    },
  });
});
