import {describe, expect, it} from 'vitest';

import {contentRef, PARSERS} from './validate';

const KEY = '0f8e2d6c4b1a49e7a3c5d7f9b2e4c6a8';

describe('contentRef', () => {
  it('normalizes the key and keeps known fields only', () => {
    expect(
      contentRef({key: '0F8E2D6C-4b1a-49e7-a3c5-d7f9b2e4c6a8', locale: 'en', version: '6882', publicUrl: 'https://x.example/', extra: 1}),
    ).toEqual({key: KEY, locale: 'en', version: '6882', publicUrl: 'https://x.example/'});
  });

  it('rejects values that would reach an API path', () => {
    expect(() => contentRef({key: '../../v1/contenttypes'})).toThrow(/content key/);
    expect(() => contentRef({key: KEY, version: '1/../2'})).toThrow(/version/);
    expect(() => contentRef({key: KEY, locale: 'en/../x'})).toThrow(/locale/);
    expect(() => contentRef({key: KEY, publicUrl: 'javascript:alert(1)'})).toThrow(/URL/);
  });
});

describe('PARSERS', () => {
  it('rejects flag and rule keys that would escape a URL or JSON Patch path', () => {
    const content = {key: KEY, locale: 'en'};
    expect(() => PARSERS.linkExisting({content, flagKey: 'homepage/../x'})).toThrow(/flagKey/);
    expect(() => PARSERS.linkExisting({content, flagKey: 'homepage', ruleKey: 'r/enabled'})).toThrow(/ruleKey/);
    expect(PARSERS.linkExisting({content, flagKey: 'homepage'})).toEqual({content, displayName: '', flagKey: 'homepage'});
  });

  it('checks event keys server-side', () => {
    expect(() => PARSERS.createEvent({key: 'has space'})).toThrow(/key/);
    expect(PARSERS.createEvent({key: 'mb_cta_click'})).toEqual({key: 'mb_cta_click', name: 'mb_cta_click'});
  });

  it('accepts only whole positive ids and 1-100 traffic', () => {
    const content = {key: KEY, locale: 'en'};
    expect(() => PARSERS.setMetrics({content, eventIds: [1.5]})).toThrow(/eventIds/);
    expect(() => PARSERS.setTraffic({content, trafficPercent: 0})).toThrow(/trafficPercent/);
    expect(PARSERS.setTraffic({content, trafficPercent: '50'})).toEqual({content, trafficPercent: 50});
  });

  it('allows only known ways to ship a winner', () => {
    const content = {key: KEY, locale: 'en'};
    expect(() => PARSERS.endExperiment({content, winner: 'business', shipVia: 'email'})).toThrow(/shipVia/);
    expect(PARSERS.endExperiment({content, winner: null})).toEqual({content, winner: null, shipVia: null});
  });

  it('keeps only the setup fields, trimmed, and caps their length', () => {
    expect(PARSERS.saveSetup({apiToken: ' t ', sdkKey: 'k', clientId: 'c', allowDelete: 'yes', extra: 1})).toEqual({
      apiToken: 't',
      sdkKey: 'k',
      clientId: 'c',
      clientSecret: '',
      allowDelete: false,
      currentSecret: '',
    });
    expect(() => PARSERS.saveSetup({apiToken: 'x'.repeat(2049)})).toThrow(/apiToken/);
    expect(() => PARSERS.saveSetup({clientId: 42})).toThrow(/clientId/);
  });

  it('checks every key and id of a personalization', () => {
    const content = {key: KEY, locale: 'en'};
    const base = {content, flagKey: 'cms_home', rows: [{variation: 'business', audienceIds: [101], extra: 1}], start: true};
    expect(PARSERS.createPersonalization(base)).toEqual({
      content,
      displayName: '',
      flagKey: 'cms_home',
      flagName: '',
      rows: [{variation: 'business', audienceIds: [101]}],
      start: true,
      confirmConflicts: false,
    });
    expect(() => PARSERS.createPersonalization({...base, rows: 'business'})).toThrow(/rows/);
    expect(() => PARSERS.createPersonalization({...base, rows: [{variation: 'a/b', audienceIds: [1]}]})).toThrow(/variation/);
    expect(() => PARSERS.createPersonalization({...base, rows: [{variation: 'a', audienceIds: ['1']}]})).toThrow(/audienceIds/);
    expect(() => PARSERS.removeDelivery({content, ruleKey: 'r/enabled'})).toThrow(/ruleKey/);
    expect(() => PARSERS.orderDeliveries({content, ruleKeys: ['ok', '../x']})).toThrow(/ruleKeys/);
    // No rule named: every rule of the page.
    expect(PARSERS.setDeliveryRunning({content, running: true})).toEqual({content, running: true, confirmConflicts: false});
    expect(PARSERS.checkLive({flagKey: 'cms_home', ruleKeys: ['a', 'b']})).toEqual({flagKey: 'cms_home', ruleKeys: ['a', 'b']});
  });
});
