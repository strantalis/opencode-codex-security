/** A problem with the user's input or configuration; the message is shown as written. */
export class SecurityInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecurityInputError';
  }
}

/**
 * Messages worth showing: our own input errors and the SDK's typed errors, which the
 * SDK's CLI prints to users as-is. Anything else (bugs, raw OS errors) gets the fallback.
 */
export function userMessage(error: unknown, fallback: string): string {
  if (error instanceof SecurityInputError) return error.message;
  for (let type = error && Object.getPrototypeOf(error); type; type = Object.getPrototypeOf(type))
    if (type.constructor?.name === 'CodexSecurityError')
      return (error as Error).message.slice(0, 2000);
  return fallback;
}

/** OpenAI's wording for a request its cybersecurity safeguards stopped. */
const cyberSafeguard =
  /\bflagged for (?:possible cybersecurity risk|potentially high-risk cyber activity)\b/i;
/** OpenAI's wording for a model that a ChatGPT sign-in cannot use, such as a retired one. */
const signInModel =
  /'([^'\s]{1,100})' model is not supported when using Codex with a ChatGPT account/i;

/**
 * Say what a provider's failure means and what to do next, then quote its answer. The answers
 * arrive as plain text from the model turn, so they are recognized by wording; anything else is
 * shown as it came.
 */
export function providerFailure(message: string, reason?: string): string {
  // The SDK appends its CLI's resume command; the views have their own.
  const text = message.replace(/\nResume when connected: .*$/s, '').trim();
  // The harness reports a refused or failed request as its last reconnect notice.
  const reconnect = /^Reconnecting\.\.\. \d+\/\d+ \((.*)\)$/s.exec(text)?.[1];
  const answer = reconnect ?? text;
  // OpenAI's decision, and only OpenAI can change it. Never retried or worked around here.
  if (cyberSafeguard.test(answer))
    return `OpenAI's cybersecurity safeguards stopped this request. Running it again or changing the model or wording is not the fix: it needs Trusted Access for Cyber, which OpenAI grants. Apply at https://chatgpt.com/cyber for a ChatGPT sign-in, or https://openai.com/form/enterprise-trusted-access-for-cyber/ for an API organization. OpenAI's answer: ${answer}`;
  const model = signInModel.exec(answer)?.[1];
  if (model)
    return `A ChatGPT sign-in cannot use ${model}. Choose a model your plan includes, for one scan under New scan or for everything with "model" in codex-security.json, then run it again. OpenAI lists them at https://learn.chatgpt.com/docs/models. OpenAI's answer: ${answer}`;
  if (!reconnect) return text;
  const status = /unexpected status (\d{3})/.exec(answer)?.[1];
  const refused =
    reason === 'authorization' ||
    reason === 'authentication' ||
    status === '401' ||
    status === '403';
  return refused
    ? `The model provider refused the request. This is an access problem, not a network one, so running it again will fail until it is fixed. ${answer}`
    : `The model provider stopped answering and the retries ran out. ${answer}`;
}

/** What to show when a scan, policy, validation or fix fails. */
export const failureMessage = (error: unknown, fallback: string, reason?: string) =>
  providerFailure(userMessage(error, fallback), reason);
