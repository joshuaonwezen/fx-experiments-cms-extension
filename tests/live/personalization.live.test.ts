// End-to-end over the real CMS and FX APIs for "Run personalization": creates the flag and
// one targeted delivery per audience, then turns them on, reorders, edits and removes them,
// with the app-sdk's in-memory stores standing in for OCP storage.
//
// The flag is created off, then moved onto a content key no CMS item has BEFORE any rule is
// turned on, so the live site never serves it. It is archived at the end.
//
// The page needs three PUBLISHED variations, listed in FX_LIVE_VARIATIONS, and the FX
// project at least two audiences.
//   FX_LIVE=1 OPTIMIZELY_FX_API_TOKEN=… OPTIMIZELY_FX_PROJECT_ID=… FX_LIVE_SDK_KEY=… \
//   OPTIMIZELY_CMS_CLIENT_ID=… OPTIMIZELY_CMS_CLIENT_SECRET=… \
//   FX_LIVE_CONTENT_KEY=<content key> FX_LIVE_VARIATIONS=a,b,c [FX_LIVE_LOCALE=en] \
//   yarn vitest run tests/live/personalization.live.test.ts
import {afterAll, describe, expect, it} from 'vitest';

import {CmsClient} from '../../src/backend/lib/cms';
import {getStatus, listAudiences, listExperiments, unlink, type Deps} from '../../src/backend/lib/experiments';
import {FxClient} from '../../src/backend/lib/fx';
import {
  addDelivery,
  createPersonalization,
  orderDeliveries,
  removeDelivery,
  setDeliveryAudiences,
  setDeliveryRunning,
} from '../../src/backend/lib/personalization';
import {DEFAULT_PROFILE} from '../../src/shared/profile';

const live = process.env.FX_LIVE === '1';
const token = process.env.OPTIMIZELY_FX_API_TOKEN ?? '';
const projectId = process.env.OPTIMIZELY_FX_PROJECT_ID ?? '';
const [A, B, C] = (process.env.FX_LIVE_VARIATIONS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const content = {key: process.env.FX_LIVE_CONTENT_KEY ?? '', locale: process.env.FX_LIVE_LOCALE ?? 'en'};
const FLAG = `cms_ext_e2e_${Date.now().toString(36)}`;
// A content key no CMS item has: the flag is moved onto it before any rule is turned on.
const SCRATCH = '00000000000000000000000000000000:en';

describe.runIf(live && Boolean(content.key) && Boolean(C))('personalization actions (live CMS + FX)', () => {
  const deps: Deps = {
    fx: new FxClient({token, projectId, environmentKey: 'production', sdkKey: process.env.FX_LIVE_SDK_KEY ?? ''}),
    cms: new CmsClient({
      clientId: process.env.OPTIMIZELY_CMS_CLIENT_ID ?? '',
      clientSecret: process.env.OPTIMIZELY_CMS_CLIENT_SECRET ?? '',
    }),
    profile: DEFAULT_PROFILE,
    allowDelete: false,
  };

  afterAll(async () => {
    const res = await fetch(`https://api.optimizely.com/flags/v1/projects/${projectId}/flags/archived`, {
      method: 'POST',
      headers: {'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({keys: [FLAG]}),
    });
    expect(res.ok).toBe(true);
  });

  it('creates, turns on, reorders, edits and removes deliveries', async () => {
    const [first, second] = await listAudiences(deps);
    expect(second).toBeDefined();

    let status = await createPersonalization(deps, {
      content,
      displayName: 'Personalization (e2e)',
      flagKey: FLAG,
      flagName: 'CMS ext e2e',
      rows: [
        {variation: A, audienceIds: [first.id]},
        {variation: B, audienceIds: [first.id, second.id]},
      ],
      start: false,
    });
    const keyOf = (variation: string) => `${FLAG}_to_${variation}`;
    expect(status.link).toMatchObject({kind: 'personalization', flagKey: FLAG});
    expect(status.personalization?.deliveries).toEqual([
      {ruleKey: keyOf(A), name: `${first.name}: ${A}`, variation: A, audienceIds: [first.id], running: false, status: 'draft'},
      {
        ruleKey: keyOf(B),
        name: `${first.name} or ${second.name}: ${B}`,
        variation: B,
        audienceIds: [first.id, second.id],
        running: false,
        status: 'draft',
      },
    ]);

    // Off the real page before anything is turned on: the live site must never serve this.
    await deps.fx.setStringDefault((await deps.fx.getFlag(FLAG))!, DEFAULT_PROFILE.keyVariable, SCRATCH);
    status = await getStatus(deps, content);
    expect(status.personalization?.content).toBe(SCRATCH);

    // The real page has other live rules (its own personalization), so confirm the clash.
    status = await setDeliveryRunning(deps, {content, running: true, confirmConflicts: true});
    expect(status.personalization?.deliveries.map((d) => [d.running, d.status])).toEqual([
      [true, 'running'],
      [true, 'running'],
    ]);

    status = await orderDeliveries(deps, {content, ruleKeys: [keyOf(B), keyOf(A)]});
    expect(status.personalization?.deliveries.map((d) => d.variation)).toEqual([B, A]);

    status = await setDeliveryAudiences(deps, {content, ruleKey: keyOf(A), audienceIds: [second.id]});
    expect(status.personalization?.deliveries[1]).toMatchObject({audienceIds: [second.id], name: `${second.name}: ${A}`});

    status = await addDelivery(deps, {content, variation: C, audienceIds: [second.id], start: true, confirmConflicts: true});
    expect(status.personalization?.deliveries.map((d) => [d.variation, d.running])).toEqual([
      [B, true],
      [A, true],
      [C, true],
    ]);

    status = await setDeliveryRunning(deps, {content, ruleKey: keyOf(B), running: false});
    expect(status.personalization?.deliveries.map((d) => [d.variation, d.running, d.status])).toEqual([
      [B, false, 'paused'],
      [A, true, 'running'],
      [C, true, 'running'],
    ]);

    status = await removeDelivery(deps, {content, ruleKey: keyOf(C)});
    expect(status.personalization?.deliveries.map((d) => d.variation)).toEqual([B, A]);

    const {rows} = await listExperiments(deps);
    expect(rows.find((r) => r.link.flagKey === FLAG)?.personalization?.deliveries).toHaveLength(2);

    status = await setDeliveryRunning(deps, {content, running: false});
    expect(status.personalization?.deliveries.some((d) => d.running)).toBe(false);
    status = await unlink(deps, {content});
    expect(status.link).toBeNull();
  }, 180_000);
});
