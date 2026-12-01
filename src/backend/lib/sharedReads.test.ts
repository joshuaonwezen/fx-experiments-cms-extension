import {resetLocalSecretsStore, storage} from '@zaiusinc/app-sdk';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {CmsClient, forgetLocalToken} from './cms';
import {requestJson} from './http';
import {cachedRead, clearAll, clearScope} from './readCache';

const KEY = '0123456789abcdef0123456789abcdef';

describe('readCache', () => {
  afterEach(clearAll);

  it('serves a read again within its lifetime and shares one in flight', async () => {
    const load = vi.fn(async () => 'v');
    await Promise.all([cachedRead('s', 'k', load), cachedRead('s', 'k', load)]);
    await cachedRead('s', 'k', load);
    expect(load).toHaveBeenCalledOnce();
    clearScope('s');
    await cachedRead('s', 'k', load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('never keeps a failed read', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('429')).mockResolvedValueOnce('v');
    await expect(cachedRead('s', 'k', load)).rejects.toThrow('429');
    await expect(cachedRead('s', 'k', load)).resolves.toBe('v');
  });
});

describe('the shared CMS token', () => {
  let tokenRequests = 0;

  beforeEach(() => {
    tokenRequests = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        if (path === '/oauth/token') {
          tokenRequests += 1;
          return new Response(JSON.stringify({access_token: `t${tokenRequests}`, expires_in: 3600}));
        }
        if (path === `/v1/content/${KEY}`) return new Response(JSON.stringify({key: KEY, primaryLocale: 'en'}));
        return new Response(JSON.stringify({items: []}));
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    forgetLocalToken();
    resetLocalSecretsStore();
    clearAll();
  });

  it('fetches one token for a panel load that calls in parallel', async () => {
    const cms = new CmsClient({clientId: 'id', clientSecret: 'secret'});
    await Promise.all([cms.primaryLocale(KEY), cms.listVersions(KEY, 'en'), cms.listVersions(KEY, 'nl')]);
    expect(tokenRequests).toBe(1);
  });

  it('lets a cold instance reuse the token another one fetched', async () => {
    await new CmsClient({clientId: 'id', clientSecret: 'secret'}).token();
    forgetLocalToken();
    expect(await new CmsClient({clientId: 'id', clientSecret: 'secret'}).token()).toBe('t1');
    expect(tokenRequests).toBe(1);
    // Another client never gets it.
    expect(await new CmsClient({clientId: 'other', clientSecret: 'secret'}).token()).toBe('t2');
  });

  it('drops a token the CMS rejects', async () => {
    const cms = new CmsClient({clientId: 'id', clientSecret: 'secret'});
    await cms.token();
    vi.mocked(fetch).mockImplementationOnce(async () => new Response('expired', {status: 401}));
    await expect(cms.listVersions(KEY, 'en')).rejects.toMatchObject({status: 401});
    expect(await storage.secrets.get('cms_token')).toEqual({});
    expect(await cms.token()).toBe('t2');
  });

  it('checks a new secret without the cache', async () => {
    const cms = new CmsClient({clientId: 'id', clientSecret: 'secret'});
    await cms.token();
    await cms.token(true);
    expect(tokenRequests).toBe(2);
  });
});

describe('requestJson on 429', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('retries twice, briefly, then says the API is busy', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response('Too Many Requests', {status: 429, headers: {'retry-after': '30'}}));
    vi.stubGlobal('fetch', fetchMock);
    const result = requestJson('cms', 'CMS token', 'https://api.cms.optimizely.com/oauth/token').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await result).toMatchObject({status: 429, code: 'cms_rate_limited', message: expect.stringContaining('Try again in a minute')});
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
