import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * A stand-in for OpenCode Desktop's plugin host, enough to load the built `gui/init.js` in Node
 * and draw its panel as a plain tree. It follows the Psychoscript contract the plugin targets:
 * a node function the contract lacks throws here too. It is not the real app.
 */

/** `ui.*` node functions of plugin contract 1.21, the oldest that OpenCode 2.6 shipped. */
const nodes = [
  'box',
  'row',
  'col',
  'frame',
  'spacer',
  'divider',
  'text',
  'rich',
  'icon',
  'image',
  'button',
  'iconButton',
  'switch',
  'checkbox',
  'radio',
  'field',
  'listbox',
  'option',
  'select',
  'segmented',
  'loader',
  'progressCircle',
  'pill',
  'badge',
  'tooltip',
  'code',
  'markdown',
  'virtualList',
];
const leaves = new Set(['text', 'icon', 'rich']);

function makeUi() {
  const ui = {};
  for (const type of nodes)
    ui[type] = (first, second) => {
      if (leaves.has(type)) return { type, content: first, props: second ?? {}, children: [] };
      const children = Array.isArray(second) ? second : [];
      for (const child of children)
        if (child && typeof child === 'object' && typeof child.type !== 'string')
          throw new Error(`${type} got a child that is not a node`);
      return { type, props: first ?? {}, children: children.filter(Boolean) };
    };
  ui.hex = (color) => color;
  ui.each = (items, _key, _version, build) => items.map(build);
  return ui;
}

function signal() {
  const listeners = new Set();
  let version = 0;
  return {
    Connect(callback) {
      listeners.add(callback);
      return { Connected: true, Disconnect: () => listeners.delete(callback) };
    },
    Fire(...args) {
      version += 1;
      for (const listener of [...listeners]) listener(...args);
    },
    Version: () => version,
  };
}

function editor(initial = '') {
  let text = initial;
  const Changed = signal();
  return {
    Text: () => text,
    SetText(next) {
      if (next === text) return;
      text = next;
      Changed.Fire(text);
    },
    Changed,
    /** What a user's typing does. Test-only. */
    type(next) {
      text = next;
      Changed.Fire(text);
    },
  };
}

/**
 * Loads the bundle and runs its window half.
 * `rpc(method, input, options)` answers the server part's RPC with a `ServerResponse`.
 */
export function loadDesktopPlugin({ rpc, local = true, contract = '1.22', session } = {}) {
  const file = fileURLToPath(new URL('../../gui/init.js', import.meta.url));
  const source = readFileSync(file, 'utf8');
  const ui = makeUi();
  const calls = [];
  const events = signal();
  const connected = signal();
  const disposing = signal();
  const changed = [];
  const editors = [];
  const toasts = [];
  const opened = [];
  const external = [];
  const timers = new Set();
  const deferred = [];
  let half;
  let panelState = 'visible';
  let now = Date.parse('2026-12-20T15:00:00Z');

  const services = {
    Server: {
      IsLocal: () => local,
      async RpcAsync(rpcId, method, input, options) {
        calls.push({ rpcId, method, input, options });
        return rpc(method, input, options);
      },
      OnEvent: (prefix) => ({
        Connect: (callback) =>
          events.Connect((event) => {
            if (event.type.startsWith(prefix)) callback(event);
          }),
      }),
      Connected: connected,
    },
    Sessions: { Routed: () => session },
    Layout: {
      PanelState: () => panelState,
      OpenPanel: (id) => opened.push(id),
    },
    Toast: { Info: (title) => toasts.push(title) },
    System: {
      Now: () => now,
      UtcOffset: () => 0,
      OpenExternal: (url) => external.push(url),
    },
    I18n: {
      Date: (ms) => new Date(ms).toISOString().slice(11, 16),
      Number: (value) => String(value),
    },
  };
  const contributions = { panels: [], commands: [] };
  const ctx = {
    id: 'opencode-codex-security',
    half: 'window',
    contract,
    options: {},
    GetService(name) {
      if (!services[name]) throw new Error(`The test host has no ${name} service`);
      return services[name];
    },
    CreateSignal() {
      const made = signal();
      changed.push(made);
      return made;
    },
    CreateEditor(initial) {
      const made = editor(initial);
      editors.push(made);
      return made;
    },
    AddPanel: (spec) => contributions.panels.push(spec),
    AddCommand: (spec) => contributions.commands.push(spec),
    Disposing: disposing,
  };

  const modules = {
    '@opencode/plugin': {
      contract,
      defineWindow: (setup) => ({ __opencodeBrand: 'PluginHalf', setup }),
    },
    '@opencode/ui': ui,
  };
  const require = (id) => {
    if (!modules[id]) throw new Error(`The Desktop bundle required ${id}, which the host lacks`);
    return modules[id];
  };
  const module = { exports: {} };
  const task = {
    defer: (callback, ...args) => deferred.push(() => callback(...args)),
    spawn: (callback, ...args) => callback(...args),
  };
  const setIntervalFake = (callback) => {
    timers.add(callback);
    return callback;
  };
  const clearIntervalFake = (id) => timers.delete(id);
  // The bundle is CommonJS for the host's loader, so it gets the host's globals and nothing else.
  new Function(
    'require',
    'module',
    'exports',
    'task',
    'setInterval',
    'clearInterval',
    'setTimeout',
    'clearTimeout',
    source,
  )(
    require,
    module,
    module.exports,
    task,
    setIntervalFake,
    clearIntervalFake,
    setTimeout,
    clearTimeout,
  );
  half = module.exports;
  half.setup(ctx);

  const view = {
    dark: true,
    reducedMotion: false,
    Memo: (_key, _version, build) => build(),
    Handler: (f) => f,
  };
  const panel = contributions.panels[0];
  /** Lets pending RPC answers and deferred work finish. */
  const settle = async () => {
    for (let round = 0; round < 20; round++) {
      while (deferred.length) deferred.shift()();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return {
    half,
    panel,
    commands: contributions.commands,
    calls,
    editors,
    toasts,
    opened,
    external,
    settle,
    redraws: () => changed.reduce((sum, item) => sum + item.Version(), 0),
    /** Draws the panel for a session in `directory`. */
    render: (directory, sessionId = 'ses_test') =>
      panel.render(view, {
        sessionId,
        directory,
        active: true,
        placement: 'side',
        width: 580,
        height: 900,
      }),
    focus: (directory, sessionId = 'ses_test') =>
      panel.onFocus?.({
        sessionId,
        directory,
        active: true,
        placement: 'side',
        width: 580,
        height: 900,
      }),
    emit: (type, directory) => events.Fire({ type, data: {}, serverId: 'local', directory }),
    reconnect: () => connected.Fire(true),
    /** Advances the wall clock and runs the plugin's interval timers once per second. */
    async tick(seconds = 1) {
      for (let i = 0; i < seconds; i++) {
        now += 1000;
        for (const timer of [...timers]) timer();
      }
      await settle();
    },
    setPanelState: (state) => (panelState = state),
    dispose: () => disposing.Fire('disable'),
    timers,
  };
}

// Reading the drawn tree.

export function* walk(node) {
  if (!node) return;
  yield node;
  for (const child of node.children ?? []) yield* walk(child);
}
/** Every piece of text a user could read, in order: text nodes, labels of controls, badges. */
export function texts(node) {
  const out = [];
  for (const item of walk(node)) {
    if (item.type === 'text') out.push(String(item.content));
    else if (item.type === 'button' || item.type === 'badge') out.push(item.props.text);
    else if (item.type === 'markdown') out.push(item.props.source);
    else if (item.type === 'code') out.push(item.props.content);
  }
  return out.filter((value) => value !== undefined && value !== '');
}
export const allText = (node) => texts(node).join('\n');
export const buttons = (node) => [...walk(node)].filter((item) => item.type === 'button');
export function button(node, text) {
  const found = buttons(node).find((item) => item.props.text === text);
  if (!found)
    throw new Error(
      `No button "${text}". Buttons: ${buttons(node)
        .map((b) => b.props.text)
        .join(', ')}`,
    );
  return found;
}
/** Anything pressable that carries this accessible label, such as a list row or a disclosure. */
export function pressable(node, label) {
  const found = [...walk(node)].find(
    (item) => typeof item.props?.onPress === 'function' && item.props.label === label,
  );
  if (!found) throw new Error(`Nothing pressable is labelled "${label}"`);
  return found;
}
export const press = (item) => item.props.onPress({ kind: 'press' });
export const fields = (node) => [...walk(node)].filter((item) => item.type === 'field');
export function select(node, label) {
  const found = [...walk(node)].find(
    (item) => item.type === 'select' && item.props.label === label,
  );
  if (!found) throw new Error(`No select labelled "${label}"`);
  return found;
}
