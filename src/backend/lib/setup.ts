import {createHash, timingSafeEqual} from 'node:crypto';

import {getAppContext, logger, storage} from '@zaiusinc/app-sdk';

import type {SetupInput, SetupState} from '../../shared/types';
import {CmsClient} from './cms';
import {fetchDatafile, isSdkKey} from './datafile';
import {ActionError} from './errors';
import {FxClient} from './fx';
import {ApiError} from './http';
import {CmsSettings, FxSettings, missingSettings, readSettings, toFxConfig} from './settings';

// The settings checks, shared by the App Directory form (Lifecycle) and the setup form
// inside the CMS (saveSetup). Each CMS instance has its own install with its own
// settings, and the App Directory only reaches one install per OCP account, so the
// extension saves them itself: OCP runs the call under the install of the CMS the editor
// is in, so the settings land on the right instance without asking which.

/** A rejected setting: the form field, the message for it, and an optional toast. */
export interface SettingProblem {
  field: 'apiToken' | 'sdkKey' | 'clientId' | 'clientSecret';
  message: string;
  toast?: string;
}

type Checked<T> = {ok: true; value: T} | ({ok: false} & SettingProblem);

const FIELD_LABELS: Record<SettingProblem['field'], string> = {
  apiToken: 'FX personal access token',
  sdkKey: 'Site SDK key',
  clientId: 'CMS client ID',
  clientSecret: 'CMS client secret',
};

function problem(field: SettingProblem['field'], message: string, toast?: string): Checked<never> {
  return {ok: false, field, message, ...(toast ? {toast} : {})};
}

const normalizeId = (id: string) => id.toLowerCase().replace(/-/g, '');

/** The CMS instance this install serves (its OCP scope), or null where the runtime gives none. */
export function installScope(): string | null {
  try {
    const scope = getAppContext()?.scope;
    return scope ? normalizeId(scope) : null;
  } catch {
    return null;
  }
}

/** The `instanceId` claim of a CMS access token: the instance the API client belongs to. */
export function tokenInstanceId(token: string): string | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {instanceId?: unknown};
    return typeof claims.instanceId === 'string' && claims.instanceId ? normalizeId(claims.instanceId) : null;
  } catch {
    return null;
  }
}

/** Checks the FX token against the SDK key's project and environment. A blank token keeps the saved one. */
export async function checkFx(apiTokenInput: string, sdkKey: string, previous: FxSettings): Promise<Checked<FxSettings>> {
  const apiToken = apiTokenInput || previous.apiToken || '';
  if (!apiToken) return problem('apiToken', 'Required.');
  if (!isSdkKey(sdkKey)) return problem('sdkKey', 'Paste the SDK key your site uses.');

  // The SDK key decides which project and environment the site reads, so take both
  // from its datafile rather than asking for them.
  let projectId: string;
  let environmentKey: string;
  try {
    const datafile = await fetchDatafile(sdkKey, {fresh: true});
    projectId = String(datafile.projectId);
    environmentKey = datafile.environmentKey;
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) {
      return problem('sdkKey', 'No datafile for this SDK key. Check it in FX → Settings → Environments.');
    }
    throw error;
  }

  const next: FxSettings = {apiToken, sdkKey, projectId, environmentKey};
  try {
    const environments = await new FxClient(toFxConfig(next)).listEnvironments();
    if (!environments.includes(environmentKey)) {
      return problem('apiToken', `This token can't see environment "${environmentKey}" of project ${projectId}.`);
    }
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'fx_unauthorized' || error.code === 'fx_not_found')) {
      return problem(
        'apiToken',
        `FX rejected this token for project ${projectId}.`,
        'FX rejected the token for the SDK key\'s project.',
      );
    }
    throw error;
  }
  return {ok: true, value: next};
}

/**
 * Checks the CMS API client, and that it belongs to this install's CMS instance: a client
 * from another instance would read and publish that instance's content. A blank secret
 * keeps the saved one.
 */
export async function checkCms(
  clientId: string,
  clientSecretInput: string,
  allowDelete: boolean,
  previous: CmsSettings,
): Promise<Checked<CmsSettings>> {
  const next: CmsSettings = {clientId, clientSecret: clientSecretInput || previous.clientSecret || '', allowDelete};
  if (!next.clientId) return problem('clientId', 'Required.');
  if (!next.clientSecret) return problem('clientSecret', 'Required.');

  let token: string;
  try {
    token = await new CmsClient({clientId: next.clientId, clientSecret: next.clientSecret}).token(true);
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) {
      return problem('clientSecret', 'The CMS rejected this client ID / secret.', 'The CMS rejected the API client credentials.');
    }
    throw error;
  }

  const scope = installScope();
  const instance = tokenInstanceId(token);
  if (scope && instance && scope !== instance) {
    return problem(
      'clientId',
      `This API client belongs to another CMS instance (${instance}). Use a key from this instance's Settings > API Keys.`,
      'The API client is for another CMS instance.',
    );
  }
  return {ok: true, value: next};
}

function toState(fx: FxSettings, cms: CmsSettings): SetupState {
  const missing = missingSettings(fx, cms);
  return {
    configured: missing.length === 0,
    missing,
    sdkKey: fx.sdkKey ?? '',
    projectId: fx.projectId ?? '',
    environmentKey: fx.environmentKey ?? '',
    clientId: cms.clientId ?? '',
    allowDelete: cms.allowDelete === true,
    hasFxToken: Boolean(fx.apiToken),
    hasCmsSecret: Boolean(cms.clientSecret),
  };
}

export async function readSetup(): Promise<SetupState> {
  const [fx, cms] = await readSettings();
  return toState(fx, cms);
}

// Compares digests, so neither the timing nor a length mismatch tells anything about the secret.
function sameSecret(saved: string, given: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return given.length > 0 && timingSafeEqual(digest(saved), digest(given));
}

/**
 * Saves both sections from the setup form in the CMS. The extension can't tell who is
 * asking, so a first setup is open, and once a secret is saved a change needs one of the
 * saved secrets.
 */
export async function saveSetup(input: SetupInput): Promise<SetupState> {
  const [fxPrevious, cmsPrevious] = await readSettings();
  const saved = [fxPrevious.apiToken, cmsPrevious.clientSecret].filter((s): s is string => Boolean(s));
  if (saved.length > 0 && !saved.some((s) => sameSecret(s, input.currentSecret))) {
    throw new ActionError(
      'setup_locked',
      input.currentSecret
        ? 'That doesn\'t match the saved FX token or CMS client secret.'
        : 'Settings are already saved here. Enter the saved FX token or CMS client secret to change them.',
    );
  }

  const fx = await checkFx(input.apiToken, input.sdkKey, fxPrevious);
  if (!fx.ok) throw new ActionError('setup_invalid', `${FIELD_LABELS[fx.field]}: ${fx.message}`);
  const cms = await checkCms(input.clientId, input.clientSecret, input.allowDelete, cmsPrevious);
  if (!cms.ok) throw new ActionError('setup_invalid', `${FIELD_LABELS[cms.field]}: ${cms.message}`);

  await storage.settings.put('fx', {...fx.value});
  await storage.settings.put('cms', {...cms.value});
  logger.info('Settings saved from the CMS', {
    scope: installScope(),
    projectId: fx.value.projectId,
    environmentKey: fx.value.environmentKey,
    clientId: cms.value.clientId,
    allowDelete: cms.value.allowDelete,
  });
  return toState(fx.value, cms.value);
}
