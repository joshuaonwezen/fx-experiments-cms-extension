import {describe, expect, it} from 'vitest';

import {DEFAULT_PROFILE as P} from './profile';
import {blockers, NO_METRIC, readiness} from './readiness';

const PAGE = {key: 'ff5371722ce34ab59d1de6595be4334e', locale: 'en'};

const base = {
  basePublished: true,
  arms: ['business'],
  cmsVariations: [{name: 'business', status: 'published'}],
  metricCount: 1,
  content: 'ff5371722ce34ab59d1de6595be4334e:en',
  page: PAGE,
  running: [],
  profile: P,
};

describe('readiness', () => {
  it('passes a ready experiment', () => {
    expect(readiness(base).every((i) => i.ok)).toBe(true);
  });

  it('blocks on an unpublished page or variation, warns on the rest', () => {
    const items = readiness({
      ...base,
      basePublished: false,
      cmsVariations: [{name: 'business', status: 'draft'}, {name: 'wx_hero', status: 'published'}],
      metricCount: 0,
      content: 'ff5371722ce34ab59d1de6595be4334e:nl',
      running: null,
    });
    expect(blockers(items)).toEqual(['Publish the original page first.', expect.stringContaining('Publish "business"'), NO_METRIC]);
    expect(items.filter((i) => !i.ok && !i.blocking).map((i) => i.key)).toEqual(['target', 'clash', 'reserved']);
    expect(items.find((i) => i.key === 'target')?.text).toContain("doesn't target this page");
  });

  it('treats a flag with no content target as reaching no page', () => {
    expect(readiness({...base, content: ''}).find((i) => i.key === 'target')?.ok).toBe(false);
  });

  it('counts a personalization delivery on the same page as a clash', () => {
    const delivery = {
      flagKey: 'homepage',
      flagName: 'homepage',
      ruleKey: 'business',
      ruleName: 'business',
      kind: 'delivery' as const,
      content: 'ff5371722ce34ab59d1de6595be4334e:en, dcf0e497951c4517ac1a7d7ecff0b853:en',
      variations: ['business'],
      flagUrl: '',
    };
    const items = readiness({...base, running: [delivery]});
    expect(items.find((i) => i.key === 'clash')).toMatchObject({ok: false, text: expect.stringContaining('personalization')});
  });

  it('ignores a rule on another page', () => {
    const elsewhere = {
      flagKey: 'other',
      flagName: 'other',
      ruleKey: 'r',
      ruleName: 'r',
      kind: 'experiment' as const,
      content: '8d4b50f8292745899e08f7f814ed5d43:en',
      variations: ['x'],
      flagUrl: '',
    };
    expect(readiness({...base, running: [elsewhere]}).find((i) => i.key === 'clash')?.ok).toBe(true);
  });

  it('checks a personalization without a metric, in its own words', () => {
    const items = readiness({...base, kind: 'personalization', metricCount: 0, cmsVariations: [{name: 'business', status: 'draft'}]});
    expect(items.map((i) => i.key)).toEqual(['base', 'variations', 'target', 'clash', 'reserved']);
    expect(blockers(items)).toEqual([expect.stringContaining('its audience sees the original page')]);
    expect(items.find((i) => i.key === 'target')?.text).toContain('personalization targets this page');
  });
});
