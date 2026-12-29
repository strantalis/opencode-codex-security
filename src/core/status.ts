import { execFile } from 'node:child_process';
import { routeFrom, withSdk, type Route } from './scan-plan.ts';
import { codexConfigPath, codexProfiles, loadSettings } from './settings.ts';
import { ensureNodeOnPath } from './sdk.ts';
import type { SignIn, SignInStatus } from './sign-in.ts';

/** The resolved setup, read without preparing a scan. */
export interface SetupStatus {
  route: Route;
  configFile: string;
  codexConfigFile: string;
  profile?: string;
  profiles: string[];
  /** The Node on OpenCode's PATH, which the SDK's scan helpers run on. */
  runtime: { node: string | null };
  /** Present only when the route signs in with ChatGPT. */
  signIn?: SignInStatus;
}

/** The version a command on the process PATH reports, or null when it is missing. */
const version = (command: string) =>
  new Promise<string | null>((resolve) =>
    execFile(command, ['--version'], { timeout: 5000 }, (error, stdout, stderr) =>
      resolve(error ? null : (/\d+\.\d+\.\d+/.exec(`${stdout} ${stderr}`)?.[0] ?? null)),
    ),
  );

/** Offline: the SDK's preflight resolves the route against the workspace, and nothing runs. */
export async function setupStatus(workspace: string, signIn?: SignIn): Promise<SetupStatus> {
  const settings = await loadSettings();
  // The same lookup a scan makes, so Setup reports the Node a scan would use.
  await ensureNodeOnPath();
  const [{ route, signIn: stored }, profiles, node] = await Promise.all([
    withSdk(settings.codex, async (client, sdk) => {
      const preflight = await client.preflight(workspace, { auth: settings.auth });
      return routeFrom(sdk, settings.codex, preflight);
    }),
    codexProfiles(),
    version('node'),
  ]);
  return {
    route,
    configFile: settings.path,
    codexConfigFile: codexConfigPath(),
    ...(settings.profile ? { profile: settings.profile } : {}),
    profiles,
    runtime: { node },
    ...(stored && signIn ? { signIn: await signIn.status() } : {}),
  };
}
