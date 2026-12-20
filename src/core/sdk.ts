import type { CodexSecurityConfig } from '@openai/codex-security';
import { join } from 'node:path';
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

/** Keep the SDK's Python selection and checkout boundaries. Finder-launched OpenCode can
 * omit Homebrew from PATH, so retry the platform's standard Homebrew path if needed. */
export async function pluginPython(
  workspace: string,
  config: CodexSecurityConfig = {},
  signal?: AbortSignal,
) {
  const sdk = await loadSdk();
  const options = {
    protectedRoot: workspace,
    currentDirectory: workspace,
    ...(config.pythonPath !== undefined ? { configuredPath: config.pythonPath } : {}),
    ...(signal ? { signal } : {}),
  };
  try {
    return await sdk.resolvePluginPython(options);
  } catch (error) {
    if (
      !(error instanceof sdk.PluginPythonUnavailableError) ||
      process.platform !== 'darwin' ||
      config.pythonPath !== undefined ||
      process.env.PYTHON?.trim()
    ) {
      throw error;
    }
    const configuredPath =
      process.arch === 'arm64' ? '/opt/homebrew/bin/python3' : '/usr/local/bin/python3';
    try {
      return await sdk.resolvePluginPython({ ...options, configuredPath });
    } catch (fallbackError) {
      if (!(fallbackError instanceof sdk.PluginPythonUnavailableError)) throw fallbackError;
      throw error;
    }
  }
}

/** Pass the same interpreter Setup reports; the SDK rechecks it at execution. */
export async function createRuntimeClient(
  config: CodexSecurityConfig,
  workspace: string,
  signal?: AbortSignal,
) {
  const sdk = await loadSdk();
  if (
    process.platform !== 'darwin' ||
    config.pythonPath !== undefined ||
    process.env.PYTHON?.trim()
  )
    return new sdk.CodexSecurity(config);
  try {
    const pythonPath = await pluginPython(workspace, config, signal);
    return new sdk.CodexSecurity({ ...config, pythonPath });
  } catch (error) {
    if (!(error instanceof sdk.PluginPythonUnavailableError)) throw error;
    // Let the SDK report missing Python when the selected operation actually needs it.
    return new sdk.CodexSecurity(config);
  }
}
