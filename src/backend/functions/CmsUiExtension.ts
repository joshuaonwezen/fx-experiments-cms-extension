import * as App from '@zaiusinc/app-sdk';
import {logger} from '@zaiusinc/app-sdk';

import type {ActionName, ActionParams, ActionResults, Envelope} from '../../shared/types';
import {CmsClient} from '../lib/cms';
import {ActionError} from '../lib/errors';
import {
  archiveFlag,
  checkLive,
  createExperiment,
  deleteVariations,
  Deps,
  endExperiment,
  forgetLink,
  forgetReads,
  getResults,
  getStatus,
  linkExisting,
  listAudiences,
  listCmsFlags,
  listExperiments,
  removeVariations,
  setAudiences,
  setMetrics,
  setRunning,
  setTraffic,
  syncVariations,
  targetPage,
  unlink,
} from '../lib/experiments';
import {FxClient} from '../lib/fx';
import {ApiError} from '../lib/http';
import {
  addDelivery,
  createPersonalization,
  orderDeliveries,
  removeDelivery,
  setDeliveryAudiences,
  setDeliveryRunning,
} from '../lib/personalization';
import {loadConfig} from '../lib/settings';
import {readSetup, saveSetup} from '../lib/setup';
import {isAction, PARSERS} from '../lib/validate';

interface RequestBody {
  action?: unknown;
  params?: unknown;
  /** Refresh: read past the caches. Honoured for read-only actions only. */
  fresh?: unknown;
}

function ok<T>(result: T): Envelope<T> {
  return {ok: true, result};
}

function fail(error: string, message?: string): Envelope<never> {
  return message ? {ok: false, error, message} : {ok: false, error};
}

// Setup runs without settings: it is how an install gets them. saveSetup logs itself,
// without the secrets.
type SetupAction = 'getSetup' | 'saveSetup';
const SETUP: {[A in SetupAction]: (params: ActionParams[A]) => Promise<ActionResults[A]>} = {
  getSetup: () => readSetup(),
  saveSetup,
};

function isSetupAction(action: ActionName): action is SetupAction {
  return Object.prototype.hasOwnProperty.call(SETUP, action);
}

type Handlers = {[A in Exclude<ActionName, SetupAction>]: (deps: Deps, params: ActionParams[A]) => Promise<unknown>};

const HANDLERS: Handlers = {
  getStatus: (deps, p) => getStatus(deps, p.content),
  listEvents: (deps) => deps.fx.listEvents(),
  createEvent: (deps, p) => deps.fx.createEvent(p.key, p.name),
  listAudiences: (deps) => listAudiences(deps),
  listCmsFlags: (deps) => listCmsFlags(deps),
  getResults: (deps, p) => getResults(deps, p.content),
  createExperiment,
  syncVariations,
  removeVariations,
  setMetrics,
  setTraffic,
  setAudiences,
  setRunning,
  targetPage,
  linkExisting,
  unlink,
  endExperiment,
  deleteVariations,
  archiveFlag,
  listExperiments: (deps) => listExperiments(deps),
  forgetLink,
  checkLive,
  createPersonalization,
  addDelivery,
  removeDelivery,
  setDeliveryRunning,
  setDeliveryAudiences,
  orderDeliveries,
};

// Actions that change FX, the CMS or the link store. Each success is logged: the
// extension context carries no editor identity, so the log records what changed.
const READ_ONLY = new Set<ActionName>([
  'getStatus',
  'listEvents',
  'listAudiences',
  'listCmsFlags',
  'getResults',
  'listExperiments',
  'checkLive',
]);

function auditFields(params: Record<string, unknown>) {
  const content = params.content as {key?: string; locale?: string} | undefined;
  return {
    content: content?.key ?? params.contentKey,
    locale: content?.locale ?? params.locale,
    flag: params.flagKey,
    rule: params.ruleKey,
    variation: params.variation,
    running: params.running,
    winner: params.winner,
    shipVia: params.shipVia,
  };
}

export class CmsUiExtension extends App.Function {
  public async perform(): Promise<App.Response> {
    const body = (this.request.bodyJSON ?? {}) as RequestBody;
    const action = typeof body.action === 'string' ? body.action : '';
    if (!isAction(action)) return new App.Response(400, fail('unknown_action', action.slice(0, 64)));

    try {
      const raw = body.params && typeof body.params === 'object' && !Array.isArray(body.params) ? body.params : {};
      const params = PARSERS[action](raw as Record<string, unknown>);
      if (isSetupAction(action)) {
        const setup = SETUP[action] as (p: unknown) => Promise<unknown>;
        return new App.Response(200, ok(await setup(params)));
      }

      const config = await loadConfig();
      if (!config.ok) {
        return new App.Response(412, fail('not_configured', `Missing in app settings: ${config.missing.join(', ')}.`));
      }
      const deps: Deps = {
        fx: new FxClient(config.fx),
        cms: new CmsClient(config.cms),
        profile: config.profile,
        allowDelete: config.allowDelete,
      };
      if (body.fresh === true && READ_ONLY.has(action)) forgetReads(deps);
      const handler = HANDLERS[action] as (deps: Deps, params: unknown) => Promise<unknown>;
      const result = await handler(deps, params);
      if (!READ_ONLY.has(action)) logger.info('audit', action, auditFields(params as Record<string, unknown>));
      return new App.Response(200, ok(result));
    } catch (error) {
      if (error instanceof ActionError) {
        return new App.Response(400, fail(error.code, error.message));
      }
      if (error instanceof ApiError) {
        logger.warn('Upstream API error', action, error.code, error.message);
        return new App.Response(502, fail(error.code, error.message));
      }
      logger.error('CmsUiExtension failure', action, error);
      return new App.Response(500, fail('internal_error'));
    }
  }
}
