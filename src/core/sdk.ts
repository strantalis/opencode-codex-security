import type { CodexSecurityConfig } from '@openai/codex-security';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';

let ready: Promise<typeof import('@openai/codex-security')> | undefined;

/**
 * The SDK, with its bundled helper module already loaded.
 *
 * On load the helper compares `process.argv[1]` with its own path to see whether it is the main
 * script. Inside OpenCode's compiled binary that argument is a virtual path that exists but
 * cannot be resolved, so the load throws, and the SDK reports it as a scan that "completed
 * without required artifacts". Loading the helper once with the argument blanked avoids that;
 * later imports reuse the loaded module.
 */
export function loadSdk() {
  return (ready ??= (async () => {
    const sdk = await import('@openai/codex-security');
    const helper = pathToFileURL(join(await sdk.bundledPluginRoot(), 'mcp/helpers.mjs')).href;
    const invoked = process.argv[1];
    process.argv[1] = '';
    try {
      await import(helper);
    } finally {
      process.argv[1] = invoked!;
    }
    return sdk;
  })());
}

/** Where Node usually lives on macOS when the app's PATH lacks it: Homebrew on Apple silicon,
 * then /usr/local/bin, which Intel Homebrew and the nodejs.org installer both use. */
export const macNodeDirectories = (arch: string = process.arch): readonly string[] =>
  arch === 'arm64' ? ['/opt/homebrew/bin', '/usr/local/bin'] : ['/usr/local/bin'];

/** What the Node lookup reads from the machine. Tests replace it to reach the macOS path. */
export interface NodeHost {
  platform?: NodeJS.Platform;
  environment?: Record<string, string | undefined>;
  directories?: readonly string[];
}

/**
 * Inside OpenCode the SDK runs its scan helpers on the `node` it finds on PATH, and has no setting
 * for another one. OpenCode opened from Finder can lack Homebrew on PATH, so on macOS, when PATH
 * has no `node` at all, add the first standard directory that does. It goes last, so it never
 * changes which program an existing command runs.
 */
export async function ensureNodeOnPath(host: NodeHost = {}): Promise<void> {
  const environment = host.environment ?? process.env;
  const path = environment.PATH;
  if ((host.platform ?? process.platform) !== 'darwin' || !path) return;
  const hasNode = (directory: string) =>
    access(join(directory, 'node'), constants.X_OK).then(
      () => true,
      () => false,
    );
  for (const directory of path.split(delimiter))
    if (directory && (await hasNode(directory))) return;
  for (const directory of host.directories ?? macNodeDirectories())
    if (await hasNode(directory)) {
      // Another call may have added it while this one was looking.
      const entries = environment.PATH?.split(delimiter) ?? [];
      if (!entries.includes(directory)) environment.PATH = [...entries, directory].join(delimiter);
      return;
    }
}

/** A client for work that runs the SDK's helpers: scans, policies, validation and fixes. */
export async function createRuntimeClient(config: CodexSecurityConfig, host: NodeHost = {}) {
  const sdk = await loadSdk();
  await ensureNodeOnPath(host);
  return new sdk.CodexSecurity(config);
}
