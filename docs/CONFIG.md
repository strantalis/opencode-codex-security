# Configuration

The plugin passes your settings to the Codex Security SDK and lets the SDK validate them. Every preview shows the provider, endpoint, model and credential source the SDK resolved. To check a change without preparing a scan, ask the session model to call `security_status`; it also lists your Codex profiles and the Node version scans will use. Scans run on the first `node` on the OpenCode server's `PATH`. On macOS, when that `PATH` has no `node`, as can happen when OpenCode is opened from Finder, the plugin adds the standard Homebrew directory or `/usr/local/bin` to the end of it. No separate Codex Security CLI installation is needed.

## Where settings come from

1. **Your Codex config**, `$CODEX_HOME/config.toml` (default `~/.codex/config.toml`). The plugin reads only the routing keys (`model`, `model_reasoning_effort`, `model_provider`, `model_providers`, `openai_base_url`, `daybreak`) and the model's size limits (`model_context_window`, `model_auto_compact_token_limit`, `model_max_output_tokens`). If the file selects a profile with `profile = "name"`, that `[profiles.name]` table applies on top. MCP servers, hooks and everything else are ignored.
2. **`codex-security.json`**, in `$XDG_CONFIG_HOME/opencode/` (default `~/.config/opencode/`). Anything here overrides the Codex config. The file is optional.

There are no per-project settings. Each preview is a snapshot: a scan runs with the settings you approved, even if these two files change afterwards. The exception is a `name.config.toml` file profile, which the SDK reads when the scan starts.

## `codex-security.json`

```json
{
  "codex": {
    "model": "gpt-6.2-sol",
    "model_reasoning_effort": "high"
  },
  "auth": "auto",
  "scan": {
    "mode": "standard",
    "maxCostUsd": 5
  }
}
```

| Key              | Meaning                                                                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `codex`          | Native Codex config keys, passed to the SDK as `codexOverrides`. Set `profile` to choose a `[profiles.name]` table from your Codex config, or a `$CODEX_HOME/name.config.toml` file profile.                        |
| `auth`           | `auto` (default), `chatgpt` or `api-key`. See below.                                                                                                                                                                |
| `scan`           | SDK scan settings: `mode` (`standard` or `deep`), `maxCostUsd`, `maxTimeMinutes`, `cyberAccessProgram`, and the Deep settings `workers` and `subagents`. A mode chosen for one scan overrides `mode` for that scan. |
| `useCodexConfig` | Set to `false` to ignore your Codex config.                                                                                                                                                                         |

## Choosing a model

Without a `model` here or in your Codex config, the SDK uses its own default. In `@openai/codex-security` 0.17.0 that is `gpt-5.6-sol`, which OpenAI [retired for most ChatGPT sign-ins](https://learn.chatgpt.com/docs/models) on December 23, 2026, so the scan stops within seconds and says that the model is not supported. Set `model` to one your plan includes, as in the example above. API keys, gateways and Bedrock are not affected by that change.

The plugin does not pick a replacement for you. Which models an account can use, and what they cost, depends on its plan and access, and the plugin cannot see either before a scan runs.

## When OpenAI stops a scan as a cybersecurity risk

OpenAI's safeguards can stop a security scan with "flagged for possible cybersecurity risk". The scan needs [Trusted Access for Cyber](https://learn.chatgpt.com/docs/cyber-safety), which OpenAI grants to [individuals](https://chatgpt.com/cyber) and [organizations](https://openai.com/form/enterprise-trusted-access-for-cyber/). Applying does not guarantee approval. The plugin does not retry such a scan, and no setting here replaces that access.

## Authentication

The SDK decides how to authenticate from the provider and the `auth` mode:

- **OpenAI, `auto`**: uses `OPENAI_API_KEY`, then `CODEX_API_KEY`, then your Codex Security sign-in.
- **OpenAI, `chatgpt`**: ignores API keys and uses the sign-in.
- **OpenAI, `api-key`**: requires one of the two keys.
- **A custom provider**: uses the environment variable named by its `env_key`.
- **Amazon Bedrock**: uses your AWS credential chain.

### A gateway with no API key

If your gateway identifies you by network (Cloudflare WARP, a VPN, a local proxy), its provider has no `env_key`. The SDK still refuses to start without some credential, so give it a placeholder:

```sh
export CODEX_API_KEY=unused
```

For a Desktop launch on macOS, run `launchctl setenv CODEX_API_KEY unused` and reopen the app. The placeholder is not sent to the gateway. Until it is set, the Security view shows the same instruction next to Credentials.

Environment variables must be visible to the OpenCode process. A desktop launch may not inherit what your shell exports, and the preview marks a key that is not set.

Codex Security keeps its own sign-in, separate from the Codex CLI. If it has none, the SDK copies your Codex CLI sign-in the first time it runs. The two then share one refresh token, and whichever refreshes second can be signed out. To avoid that, sign in once before your first scan. In the terminal view press `l`; in the Desktop panel use "Sign in with ChatGPT" on the setup card. Both run the SDK's own sign-in, in your browser or with a device code for a remote machine. From a shell, `npx @openai/codex-security login` does the same.

The sign-in prompt only appears when your route signs in with ChatGPT. With an API key, a gateway or Bedrock you never see it.

## Examples

A gateway that speaks the Responses API. If this provider is already in your Codex config, you need nothing here.

```json
{
  "codex": {
    "model": "your-gateway-model",
    "model_provider": "gateway",
    "model_providers": {
      "gateway": {
        "name": "Gateway",
        "base_url": "https://gateway.example.com/v1",
        "env_key": "GATEWAY_API_KEY",
        "wire_api": "responses"
      }
    }
  }
}
```

Amazon Bedrock:

```json
{
  "codex": {
    "model": "openai.gpt-daybreak-blue-5.6-sol",
    "model_provider": "amazon-bedrock",
    "model_providers": { "amazon-bedrock": { "aws": { "region": "us-east-2", "profile": "work" } } }
  }
}
```

Daybreak on OpenAI is `"daybreak": true` inside `codex`. On Bedrock it is selected by the model ID, as above. Neither setting grants access your account does not have.

## Context window

A long scan fills the model's context window. Codex compacts the conversation before that happens, but only if it knows how large the window is. It knows this for OpenAI's own model names. For a gateway alias or a Bedrock model ID it may not, and the scan then fails with a context-length error from the provider.

Tell it the window your provider gives that model, and when to compact:

```json
{
  "codex": {
    "model_context_window": 400000,
    "model_auto_compact_token_limit": 320000
  }
}
```

Use the limit your provider reports for the model (the error message states it), and set the compaction limit to roughly 80% of it. These are native Codex settings, so they also work in `~/.codex/config.toml`, including inside a profile.

## Settings for one scan

The scan review lets you change the reasoning effort, cost limit, time limit and model for that scan only. In chat, ask for it: "scan this on low effort, stop at $5". Anything you leave alone comes from the files above.

## Time limits

`scan.maxTimeMinutes` sets how long a scan investigates. A Standard scan has no limit by default and treats the value as a target: the model paces itself, and writing the report can run past it. A Deep scan stops discovery at the limit; without one the SDK's own default applies (96 hours). You can also set it for one scan in the scan review.

## Cost limits

`scan.maxCostUsd` stops a scan or policy draft when the SDK's estimate passes the limit. Requests already in flight can exceed it. The SDK can only enforce a limit for models it has prices for, so a gateway alias it does not recognise fails at preview; remove the limit to run that model. Validation has no cost limit.
