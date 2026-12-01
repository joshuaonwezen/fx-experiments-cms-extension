import {resetLocalStores} from '@zaiusinc/app-sdk';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {DEFAULT_PROFILE} from '../../shared/profile';
import {CmsClient, forgetLocalToken} from './cms';
import {getResults, getStatus, listExperiments, setRunning, unlink, type Deps} from './experiments';
import {FxClient} from './fx';
import {addDelivery, createPersonalization, orderDeliveries, removeDelivery, setDeliveryAudiences, setDeliveryRunning} from './personalization';
import {clearAll} from './readCache';

const KEY = '0f8e2d6c4b1a49e7a3c5d7f9b2e4c6a8';
const content = {key: KEY, locale: 'en', publicUrl: 'https://www.example.com/en/'};

interface FakeRule {
  key: string;
  name: string;
  type: string;
  enabled: boolean;
  status: string;
  audience_conditions: unknown;
  variations: Record<string, unknown>;
}

/**
 * The FX Flags API and the CMS content API over `fetch`, in memory. The ruleset follows what
 * the live API did on 2026-12-01: a new rule is appended to rule_priorities and starts
 * disabled, and a rule can be removed (only while it is off) and its key reused.
 */
function fakeApis() {
  const flags = new Map<string, Record<string, any>>();
  const variations = new Map<string, Array<{key: string; name: string}>>();
  const rulesets = new Map<string, {enabled: boolean; rules: Record<string, FakeRule>; rule_priorities: string[]}>();
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status});
  const version = (v: string, status: string, variation?: string) => ({key: KEY, version: v, locale: 'en', status, displayName: 'Home', ...(variation ? {variation} : {})});

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input);
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      if (url.hostname === 'cdn.optimizely.com') {
        return json({
          projectId: 'P1',
          environmentKey: 'production',
          featureFlags: [],
          experiments: [],
          rollouts: [],
          audiences: [
            {id: '101', name: 'Business visitors'},
            {id: '102', name: 'Personal visitors'},
            {id: '103', name: 'Mortgage visitors'},
          ],
        });
      }
      if (url.pathname === '/oauth/token') return json({access_token: 't', expires_in: 3600});
      if (url.pathname === `/v1/content/${KEY}`) return json({key: KEY, primaryLocale: 'en', locales: ['en']});
      if (url.pathname === `/v1/content/${KEY}/locales/en`) {
        return json({
          items: [
            version('13', 'draft', 'mortgages'),
            version('12', 'published', 'personal'),
            version('11', 'published', 'business'),
            version('10', 'published'),
          ],
        });
      }

      const path = url.pathname.replace('/flags/v1/projects/P1', '');
      if (path === '/flags' && method === 'POST') {
        flags.set(body.key, {...body, archived: false});
        variations.set(body.key, [{key: 'off', name: 'Off'}, {key: 'on', name: 'On'}]);
        rulesets.set(body.key, {enabled: false, rules: {}, rule_priorities: []});
        return json(flags.get(body.key), 201);
      }
      if (path === '/flags' && method === 'GET') return json({items: [...flags.values()], total_pages: 1});
      const [, flagKey, rest = ''] = /^\/flags\/([^/]+)(.*)$/.exec(path) ?? [];
      const flag = flags.get(flagKey);
      if (!flag) return json({title: 'Not Found'}, 404);
      if (rest === '') return json(flag);
      if (rest === '/variations' && method === 'GET') return json({items: variations.get(flagKey)});
      if (rest === '/variations' && method === 'POST') {
        variations.get(flagKey)!.push(body);
        return json(body, 201);
      }
      const ruleset = rulesets.get(flagKey)!;
      if (rest === '/environments/production/ruleset/enabled') {
        ruleset.enabled = true;
        return json(ruleset);
      }
      if (rest === '/environments/production/ruleset' && method === 'PATCH') {
        for (const op of body as Array<{op: string; path: string; value?: any}>) {
          const [, ruleKey, field] = /^\/rules\/([^/]+)\/?(.*)$/.exec(op.path) ?? [];
          if (op.path === '/rule_priorities') {
            ruleset.rule_priorities = [...op.value, ...ruleset.rule_priorities.filter((k) => !op.value.includes(k))];
          } else if (op.op === 'add') {
            ruleset.rules[ruleKey] = {...op.value, enabled: false, status: 'draft'};
            ruleset.rule_priorities.push(ruleKey);
          } else if (op.op === 'remove') {
            if (ruleset.rules[ruleKey].enabled) return json({detail: 'Deletion of an enabled Rule is not supported.'}, 400);
            delete ruleset.rules[ruleKey];
            ruleset.rule_priorities = ruleset.rule_priorities.filter((k) => k !== ruleKey);
          } else if (field === 'enabled') {
            Object.assign(ruleset.rules[ruleKey], {enabled: op.value, status: op.value ? 'running' : 'paused'});
          } else {
            (ruleset.rules[ruleKey] as Record<string, any>)[field] = op.value;
          }
        }
        return json(ruleset);
      }
      if (rest === '/environments/production/ruleset') return json(ruleset);
      throw new Error(`fake API: ${method} ${input}`);
    }),
  );
  return {flags, variations, rulesets};
}

const deps: Deps = {
  fx: new FxClient({token: 't', projectId: 'P1', environmentKey: 'production', sdkKey: 'SdkKey12345'}),
  cms: new CmsClient({clientId: 'id', clientSecret: 'secret'}),
  profile: DEFAULT_PROFILE,
  allowDelete: false,
};
const create = (rows: Array<{variation: string; audienceIds: number[]}>, start = false) =>
  createPersonalization(deps, {content, displayName: 'Home', flagKey: 'cms_home', flagName: 'Home', rows, start});
const TWO_ROWS = [
  {variation: 'business', audienceIds: [101]},
  {variation: 'personal', audienceIds: [102, 103]},
];
const ruleKeys = (status: Awaited<ReturnType<typeof getStatus>>) => status.personalization?.deliveries.map((d) => d.ruleKey);

describe('personalization', () => {
  let fake: ReturnType<typeof fakeApis>;

  beforeEach(() => {
    fake = fakeApis();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetLocalStores();
    forgetLocalToken();
    clearAll();
  });

  it('creates one delivery per row, in order, off until it is turned on', async () => {
    const status = await create(TWO_ROWS);
    expect(status.link).toMatchObject({kind: 'personalization', flagKey: 'cms_home', ruleKey: '', content: `${KEY}:en`});
    expect(status.rule).toBeNull();
    expect(status.personalization?.deliveries).toEqual([
      {ruleKey: 'cms_home_to_business', name: 'Business visitors: business', variation: 'business', audienceIds: [101], running: false, status: 'draft'},
      {
        ruleKey: 'cms_home_to_personal',
        name: 'Personal visitors or Mortgage visitors: personal',
        variation: 'personal',
        audienceIds: [102, 103],
        running: false,
        status: 'draft',
      },
    ]);
    // The same flag variables as an experiment: the site treats both alike.
    expect(fake.flags.get('cms_home')?.variable_definitions).toMatchObject({
      cms_flag: {type: 'boolean', default_value: 'true'},
      cms_key: {default_value: `${KEY}:en`},
    });
    expect(fake.variations.get('cms_home')?.map((v) => v.key)).toEqual(['off', 'on', 'business', 'personal']);
  });

  it('refuses rows it cannot serve, before anything is created in FX', async () => {
    await expect(create([])).rejects.toMatchObject({code: 'no_rows'});
    await expect(create([{variation: 'business', audienceIds: []}])).rejects.toMatchObject({code: 'no_audience'});
    await expect(create([{variation: 'nope', audienceIds: [101]}])).rejects.toMatchObject({code: 'unknown_variation'});
    await expect(create([...TWO_ROWS, {variation: 'business', audienceIds: [103]}])).rejects.toMatchObject({code: 'duplicate_variation'});
    // A draft variation can be set up, but not turned on.
    await expect(create([{variation: 'mortgages', audienceIds: [103]}], true)).rejects.toMatchObject({
      code: 'not_ready',
      message: expect.stringContaining('Publish "mortgages"'),
    });
    expect(fake.flags.size).toBe(0);
  });

  it('turns rules on and off, reorders them, edits audiences and removes them', async () => {
    let status = await create(TWO_ROWS, true);
    expect(status.personalization?.deliveries.map((d) => d.running)).toEqual([true, true]);
    expect(fake.rulesets.get('cms_home')?.enabled).toBe(true);

    status = await orderDeliveries(deps, {content, ruleKeys: ['cms_home_to_personal', 'cms_home_to_business']});
    expect(ruleKeys(status)).toEqual(['cms_home_to_personal', 'cms_home_to_business']);
    await expect(orderDeliveries(deps, {content, ruleKeys: ['cms_home_to_personal']})).rejects.toMatchObject({code: 'stale_order'});

    // A rule named here is renamed with its audiences; a name given in FX is kept.
    status = await setDeliveryAudiences(deps, {content, ruleKey: 'cms_home_to_business', audienceIds: [103]});
    expect(status.personalization?.deliveries[1]).toMatchObject({audienceIds: [103], name: 'Mortgage visitors: business'});
    fake.rulesets.get('cms_home')!.rules.cms_home_to_personal.name = 'VIP offer';
    clearAll();
    status = await setDeliveryAudiences(deps, {content, ruleKey: 'cms_home_to_personal', audienceIds: [101]});
    expect(status.personalization?.deliveries[0]).toMatchObject({audienceIds: [101], name: 'VIP offer'});

    status = await setDeliveryRunning(deps, {content, ruleKey: 'cms_home_to_business', running: false});
    expect(status.personalization?.deliveries.map((d) => d.running)).toEqual([true, false]);
    status = await setDeliveryRunning(deps, {content, running: false});
    expect(status.personalization?.deliveries.map((d) => d.running)).toEqual([false, false]);

    status = await removeDelivery(deps, {content, ruleKey: 'cms_home_to_business'});
    expect(ruleKeys(status)).toEqual(['cms_home_to_personal']);
    // FX only deletes a rule that is off, so a rule that is on is turned off first.
    status = await setDeliveryRunning(deps, {content, ruleKey: 'cms_home_to_personal', running: true});
    status = await removeDelivery(deps, {content, ruleKey: 'cms_home_to_personal'});
    expect(ruleKeys(status)).toEqual([]);
    status = await addDelivery(deps, {content, variation: 'personal', audienceIds: [102], start: false});
    await expect(removeDelivery(deps, {content, ruleKey: 'cms_home_to_business'})).rejects.toMatchObject({code: 'unknown_rule'});

    await expect(addDelivery(deps, {content, variation: 'personal', audienceIds: [103], start: false})).rejects.toMatchObject({
      code: 'duplicate_variation',
    });
    await expect(addDelivery(deps, {content, variation: 'mortgages', audienceIds: [103], start: true})).rejects.toMatchObject({code: 'not_ready'});
    status = await addDelivery(deps, {content, variation: 'business', audienceIds: [101, 102], start: true});
    expect(status.personalization?.deliveries.map((d) => [d.variation, d.running])).toEqual([
      ['personal', false],
      ['business', true],
    ]);
  });

  it('keeps a page to one mode: experiment actions refuse it, and a running test on the flag blocks it', async () => {
    await create(TWO_ROWS);
    await expect(setRunning(deps, {content, running: true})).rejects.toMatchObject({code: 'not_experiment'});
    await expect(getResults(deps, content)).rejects.toMatchObject({code: 'not_experiment'});
    await expect(create(TWO_ROWS)).rejects.toMatchObject({code: 'already_linked'});

    // Someone starts an A/B rule on the same flag in FX: FX would check it first.
    const ruleset = fake.rulesets.get('cms_home')!;
    ruleset.enabled = true;
    ruleset.rules.test = {key: 'test', name: 'test', type: 'a/b', enabled: true, status: 'running', audience_conditions: [], variations: {}};
    clearAll();
    expect((await getStatus(deps, content)).personalization?.experimentRuleKey).toBe('test');
    await expect(setDeliveryRunning(deps, {content, running: true})).rejects.toMatchObject({code: 'experiment_on_flag'});
  });

  it('asks before unlinking a personalization that is on, and shows it in the Experiments view', async () => {
    await create(TWO_ROWS, true);
    const {rows} = await listExperiments(deps);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({rule: null, error: null});
    expect(rows[0].personalization?.deliveries).toHaveLength(2);

    await expect(unlink(deps, {content})).rejects.toMatchObject({code: 'confirm_running', message: expect.stringContaining('personalization')});
    const status = await unlink(deps, {content, confirmRunning: true});
    expect(status.link).toBeNull();
    expect(status.personalization).toBeNull();
  });
});
