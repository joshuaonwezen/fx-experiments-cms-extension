import {describe, expect, it} from 'vitest';

import {DEFAULT_PROFILE as P} from './profile';
import {blockers, readiness} from './readiness';

const HOST = 'optimizely-onboarding.vercel.app';
const PAGE = {key: 'ff5371722ce34ab59d1de6595be4334e', locale: 'en', host: HOST};

const base = {
  basePublished: true,
  arms: ['business'],
  cmsVariations: [{name: 'business', status: 'published'}],
  metricCount: 1,
  target: {content: `ff5371722ce34ab59d1de6595be4334e:en@${HOST}`, route: ''},
  page: PAGE,
  visitorPaths: ['/personal-banking', '/en/personal-banking'],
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
      target: {content: `ff5371722ce34ab59d1de6595be4334e:nl@${HOST}`, route: ''},
      running: null,
    });
    expect(blockers(items)).toEqual(['Publish the original page first.', expect.stringContaining('Publish "business"')]);
    expect(items.filter((i) => !i.ok && !i.blocking).map((i) => i.key)).toEqual(['metric', 'target', 'clash', 'reserved']);
    expect(items.find((i) => i.key === 'target')?.text).toContain('targets another page');
  });

  it('flags a legacy route that still reaches the page', () => {
    const items = readiness({...base, target: {content: '', route: '/personal-banking, /en/personal-banking'}});
    expect(items.find((i) => i.key === 'target')).toMatchObject({ok: false, text: expect.stringContaining('old route')});
  });

  it('counts a personalization delivery on the same page as a clash', () => {
    const delivery = {
      flagKey: 'homepage',
      flagName: 'homepage',
      ruleKey: 'business',
      ruleName: 'business',
      kind: 'delivery' as const,
      target: {content: 'ff5371722ce34ab59d1de6595be4334e:en, dcf0e497951c4517ac1a7d7ecff0b853:en', route: '/, /en'},
      variations: ['business'],
      flagUrl: '',
    };
    const items = readiness({...base, running: [delivery]});
    expect(items.find((i) => i.key === 'clash')).toMatchObject({ok: false, text: expect.stringContaining('personalization')});
  });

  it('ignores a rule on the same path of another site', () => {
    const elsewhere = {
      flagKey: 'other',
      flagName: 'other',
      ruleKey: 'r',
      ruleName: 'r',
      kind: 'experiment' as const,
      target: {content: 'ff5371722ce34ab59d1de6595be4334e:en@harry-cms.vercel.app', route: '/personal-banking'},
      variations: ['x'],
      flagUrl: '',
    };
    expect(readiness({...base, running: [elsewhere]}).find((i) => i.key === 'clash')?.ok).toBe(true);
  });
});
