import type {ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {CMS_EXTENSION_FUNCTION_ID} from '@shared/constants';
import type {ActionName, ActionParams, ActionResults, Envelope} from '@shared/types';

export class CallError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = 'CallError';
    this.code = code;
  }
}

const FALLBACK_MESSAGES: Record<string, string> = {
  not_configured: 'The app is missing settings.',
  fx_unauthorized: 'FX rejected the personal access token. Check it in the app settings.',
  cms_unauthorized: 'The CMS rejected the API client. Check it in the app settings.',
  fx_rate_limited: 'FX is rate limiting requests. Try again in a moment.',
  internal_error: 'Something went wrong in the extension backend.',
  backend_unreachable: "The extension didn't answer. Try again in a moment; if it keeps happening, ask a CMS admin to check the app.",
  cms_write_denied: 'The CMS API key in the app settings can read content but not change it.',
  delete_disabled: 'Deleting variations is turned off. An admin can turn it on in the app settings.',
};

/**
 * Calls one backend action; resolves with its result or throws CallError. `fresh` is for
 * Refresh: the backend reads FX, the CMS and the datafile again instead of its caches
 * (read-only actions only).
 */
export async function call<A extends ActionName>(
  context: ExtensionContext,
  action: A,
  params: ActionParams[A],
  {fresh = false}: {fresh?: boolean} = {},
): Promise<ActionResults[A]> {
  const body = fresh ? {action, params, fresh} : {action, params};
  // The CMS rejects with an empty "[ExtensionService] Failed to invoke function:" when the
  // backend throws instead of answering.
  const response = await context.extension.invokeFunction(CMS_EXTENSION_FUNCTION_ID, body).catch(() => {
    throw new CallError('backend_unreachable', FALLBACK_MESSAGES.backend_unreachable);
  });
  const envelope = response.data as Envelope<ActionResults[A]> | undefined;
  if (envelope && typeof envelope === 'object' && 'ok' in envelope) {
    if (envelope.ok) return envelope.result;
    throw new CallError(envelope.error, envelope.message || FALLBACK_MESSAGES[envelope.error] || envelope.error);
  }
  throw new CallError('request_failed', `The extension backend answered HTTP ${response.statusCode}.`);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Request failed.';
}

// Errors only a CMS admin can fix (app settings): a warning rather than an error.
export function needsAdmin(error: unknown): boolean {
  return error instanceof CallError && error.code === 'not_configured';
}

export function isNotConfigured(error: unknown): boolean {
  return error instanceof CallError && error.code === 'not_configured';
}
