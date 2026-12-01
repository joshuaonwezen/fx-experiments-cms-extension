import {logger, resetLocalSettingsStore, setContext, storage} from '@zaiusinc/app-sdk';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import type {SetupInput} from '../../shared/types';
import {readSetup, saveSetup, tokenInstanceId} from './setup';

const JOSH_CMS = '4869c4dab6cc4e6d9a44ef79c29df84e';
const MOSTIN = 'a83b455f5ab8411baf39a7c70323e004';
const SDK_KEY = 'SiteSdkKey123';

// The shape of a CMS client-credentials token: only the payload's instanceId matters here.
function cmsToken(instanceId: string): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({alg: 'RS256'})}.${part({instanceId, siteUrl: 'https://app-x.cms.optimizely.com/'})}.sig`;
}

function useInstall(scope: string | undefined) {
  setContext({manifest: {} as never, trackerId: 'tracker', installId: 8827, ...(scope ? {scope} : {})});
}

// Answers the three calls a save makes: the datafile, FX environments and the CMS token.
function stubApis({tokenInstance = MOSTIN, cmsStatus = 200} = {}) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.startsWith('https://cdn.optimizely.com/datafiles/')) {
      return new Response(JSON.stringify({projectId: '23385830076', environmentKey: 'production'}));
    }
    if (url.includes('/environments')) return new Response(JSON.stringify({items: [{key: 'production'}]}));
    if (url.endsWith('/oauth/token')) {
      return cmsStatus === 200
        ? new Response(JSON.stringify({access_token: cmsToken(tokenInstance), expires_in: 3600}))
        : new Response('invalid_client', {status: cmsStatus});
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const input = (overrides: Partial<SetupInput> = {}): SetupInput => ({
  apiToken: 'fx-token',
  sdkKey: SDK_KEY,
  clientId: 'mostin-client',
  clientSecret: 'mostin-secret',
  allowDelete: false,
  currentSecret: '',
  ...overrides,
});

describe('tokenInstanceId', () => {
  it('reads the instance from the token, in the scope format', () => {
    expect(tokenInstanceId(cmsToken('A83B455F-5AB8-411B-AF39-A7C70323E004'))).toBe(MOSTIN);
  });

  it('gives null for a token it cannot read', () => {
    expect(tokenInstanceId('opaque')).toBeNull();
    expect(tokenInstanceId('a.not-json.c')).toBeNull();
  });
});

describe('saveSetup', () => {
  beforeEach(() => {
    vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    useInstall(MOSTIN);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetLocalSettingsStore();
  });

  it('sets up an install with no settings, taking the project from the SDK key', async () => {
    stubApis();
    const state = await saveSetup(input({allowDelete: true}));
    expect(state).toMatchObject({configured: true, projectId: '23385830076', environmentKey: 'production', allowDelete: true});
    expect(await storage.settings.get('cms')).toEqual({clientId: 'mostin-client', clientSecret: 'mostin-secret', allowDelete: true});
    expect((await storage.settings.get('fx')).apiToken).toBe('fx-token');
  });

  it('never returns a secret, only whether one is saved', async () => {
    stubApis();
    await saveSetup(input());
    const state = await readSetup();
    expect(JSON.stringify(state)).not.toMatch(/fx-token|mostin-secret/);
    expect(state).toMatchObject({hasFxToken: true, hasCmsSecret: true, clientId: 'mostin-client', sdkKey: SDK_KEY});
  });

  it('refuses an API client from another CMS instance', async () => {
    stubApis({tokenInstance: JOSH_CMS});
    await expect(saveSetup(input())).rejects.toMatchObject({code: 'setup_invalid', message: expect.stringMatching(/another CMS instance/)});
    expect((await readSetup()).configured).toBe(false);
  });

  it('skips the instance check where the runtime gives no scope', async () => {
    useInstall(undefined);
    stubApis({tokenInstance: JOSH_CMS});
    expect((await saveSetup(input())).configured).toBe(true);
  });

  it('names the field the CMS rejected', async () => {
    stubApis({cmsStatus: 401});
    await expect(saveSetup(input())).rejects.toMatchObject({message: 'CMS client secret: The CMS rejected this client ID / secret.'});
  });

  it('needs a saved secret to change settings once they exist', async () => {
    stubApis();
    await saveSetup(input());

    await expect(saveSetup(input({clientId: 'other'}))).rejects.toMatchObject({code: 'setup_locked'});
    await expect(saveSetup(input({currentSecret: 'guess'}))).rejects.toMatchObject({code: 'setup_locked'});

    // Either saved secret proves it; blank secrets keep the saved ones.
    const state = await saveSetup(input({apiToken: '', clientSecret: '', allowDelete: true, currentSecret: 'mostin-secret'}));
    expect(state.allowDelete).toBe(true);
    expect(await storage.settings.get('cms')).toMatchObject({clientSecret: 'mostin-secret'});
    expect((await storage.settings.get('fx')).apiToken).toBe('fx-token');
    await expect(saveSetup(input({currentSecret: 'fx-token'}))).resolves.toMatchObject({configured: true});
  });

  it('checks a new secret even when a token for the client ID is cached', async () => {
    const fetchMock = stubApis();
    await saveSetup(input());
    await saveSetup(input({clientSecret: 'rotated', currentSecret: 'fx-token'}));
    const tokenCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/oauth/token'));
    expect(tokenCalls).toHaveLength(2);
  });
});
