import * as App from '@zaiusinc/app-sdk';
import {resetLocalSecretsStore, resetLocalSettingsStore, storage} from '@zaiusinc/app-sdk';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {CmsUiExtension} from '../functions/CmsUiExtension';
import {CmsClient, forgetLocalToken} from './cms';
import {fetchDatafile, forgetDatafile} from './datafile';
import {forgetReads} from './experiments';
import {FxClient} from './fx';
import {clearAll} from './readCache';

const KEY = '0123456789abcdef0123456789abcdef';
const SDK_KEY = 'SiteSdkKey123';
const PROJECT = '6016306019827712';

let hits: Record<string, number>;
const hit = (name: string) => {
  hits[name] = (hits[name] ?? 0) + 1;
};

beforeEach(() => {
  hits = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.startsWith('https://cdn.optimizely.com/datafiles/')) {
        hit('datafile');
        return new Response(
          JSON.stringify({
            projectId: PROJECT,
            environmentKey: 'production',
            featureFlags: [],
            experiments: [],
            rollouts: [],
            audiences: [{id: '5085071210708992', name: 'Landed from Google'}],
          }),
        );
      }
      if (url.endsWith('/oauth/token')) return new Response(JSON.stringify({access_token: 'h.p.s', expires_in: 3600}));
      if (url.includes('/v2/events')) {
        hit('events');
        return new Response('[]');
      }
      if (url.includes(`/v1/content/${KEY}`)) {
        hit('content');
        return new Response(JSON.stringify({key: KEY, primaryLocale: 'en'}));
      }
      throw new Error(`unexpected fetch ${url}`);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  forgetLocalToken();
  resetLocalSecretsStore();
  resetLocalSettingsStore();
  clearAll();
  forgetDatafile(SDK_KEY);
});

describe('forgetReads', () => {
  it('sends the next FX, CMS and datafile reads past the caches', async () => {
    const fx = new FxClient({token: 'fx-token', projectId: PROJECT, environmentKey: 'production', sdkKey: SDK_KEY});
    const cms = new CmsClient({clientId: 'id', clientSecret: 'secret'});
    const readAll = () => Promise.all([fx.listEvents(), cms.getItem(KEY), fetchDatafile(SDK_KEY)]);

    await readAll();
    await readAll();
    expect(hits).toEqual({events: 1, content: 1, datafile: 1});

    forgetReads({fx, cms});
    await readAll();
    expect(hits).toEqual({events: 2, content: 2, datafile: 2});
  });
});

describe('Refresh through the action router', () => {
  async function configure() {
    await storage.settings.put('fx', {apiToken: 'fx-token', sdkKey: SDK_KEY, projectId: PROJECT, environmentKey: 'production'});
    await storage.settings.put('cms', {clientId: 'id', clientSecret: 'secret', allowDelete: false});
  }

  function invoke(body: object): Promise<App.Response> {
    const request = new App.Request('POST', '/', {}, [['content-type', 'application/json']], Buffer.from(JSON.stringify(body)));
    return new CmsUiExtension(request).perform();
  }

  it('reads the datafile again when the panel asks for fresh audiences', async () => {
    await configure();
    expect((await invoke({action: 'listAudiences', params: {}})).status).toBe(200);
    await invoke({action: 'listAudiences', params: {}});
    expect(hits.datafile).toBe(1);

    expect((await invoke({action: 'listAudiences', params: {}, fresh: true})).status).toBe(200);
    expect(hits.datafile).toBe(2);
  });

  it('never clears the caches for an action that changes something', async () => {
    await configure();
    await invoke({action: 'listAudiences', params: {}});
    // Refused straight away (deleting is off), after the router has decided about the caches.
    const refused = await invoke({
      action: 'deleteVariations',
      params: {content: {key: KEY, locale: 'en'}, confirm: ['business']},
      fresh: true,
    });
    expect(refused.status).toBe(400);
    await invoke({action: 'listAudiences', params: {}});
    expect(hits.datafile).toBe(1);
  });
});
