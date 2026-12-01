import {describe, expect, it} from 'vitest';

import {DEFAULT_PROFILE as P} from '../../shared/profile';
import {deliveryName, deliveryRuleKey, reorderRules, ruleOrder, summarizePersonalization} from './deliveries';
import type {FxRuleset} from './fx';

const delivery = (key: string, variation: string, audience: number, enabled: boolean) => ({
  key,
  name: key,
  type: 'targeted_delivery',
  enabled,
  status: enabled ? 'running' : 'draft',
  percentage_included: 10000,
  audience_conditions: ['or', {audience_id: audience}],
  variations: {[variation]: {key: variation, name: variation, percentage_included: 10000}},
});

// Shape of GET .../ruleset (2026-12-01): rule_priorities is the order FX checks rules in.
const RULESET: FxRuleset = {
  enabled: true,
  rule_priorities: ['test', 'to_personal', 'to_business'],
  rules: {
    to_business: delivery('to_business', 'business', 101, true),
    to_personal: delivery('to_personal', 'personal', 102, false),
    test: {key: 'test', type: 'a/b', enabled: false, percentage_included: 10000, variations: {}},
    // Not in rule_priorities: still shown, after the listed ones.
    to_mortgages: delivery('to_mortgages', 'mortgages', 103, true),
  },
};
const FLAG = {
  key: 'cms_home',
  name: 'Home',
  variable_definitions: {cms_key: {key: 'cms_key', type: 'string', default_value: 'dcf0e497951c4517ac1a7d7ecff0b853:en'}},
};

describe('summarizePersonalization', () => {
  const summary = summarizePersonalization(FLAG, RULESET, [], 'production', 'https://fx/cms_home', P);

  it('lists the targeted deliveries in the order FX checks them', () => {
    expect(ruleOrder(RULESET)).toEqual(['test', 'to_personal', 'to_business', 'to_mortgages']);
    expect(summary.deliveries.map((d) => [d.ruleKey, d.variation, d.audienceIds, d.running])).toEqual([
      ['to_personal', 'personal', [102], false],
      ['to_business', 'business', [101], true],
      ['to_mortgages', 'mortgages', [103], true],
    ]);
    expect(summary).toMatchObject({flagKey: 'cms_home', content: 'dcf0e497951c4517ac1a7d7ecff0b853:en', contentPerVariation: false});
  });

  it('reports a running experiment rule on the flag, and nothing as running while the flag is off', () => {
    expect(summary.experimentRuleKey).toBeNull();
    const withTest = {...RULESET, rules: {...RULESET.rules, test: {...RULESET.rules.test, enabled: true}}};
    expect(summarizePersonalization(FLAG, withTest, [], 'production', '', P).experimentRuleKey).toBe('test');
    const flagOff = summarizePersonalization(FLAG, {...withTest, enabled: false}, [], 'production', '', P);
    expect(flagOff.experimentRuleKey).toBeNull();
    expect(flagOff.deliveries.some((d) => d.running)).toBe(false);
  });
});

describe('delivery keys, names and order', () => {
  it('derives one rule key per variation, within the FX key limit', () => {
    expect(deliveryRuleKey('cms_home', 'business')).toBe('cms_home_to_business');
    const long = deliveryRuleKey('f'.repeat(64), 'business');
    expect(long).toHaveLength(64);
    expect(long.endsWith('_to_business')).toBe(true);
  });

  it('names a rule after its audiences and what they get', () => {
    const audiences = [{id: 101, name: 'Business visitors'}, {id: 102, name: 'Mobile visitors'}];
    expect(deliveryName([101, 102], 'business', audiences)).toBe('Business visitors or Mobile visitors: business');
    expect(deliveryName([999], 'business', audiences)).toBe('Audience 999: business');
  });

  it('reorders the deliveries and leaves every other rule in its place', () => {
    expect(reorderRules(['test', 'a', 'b', 'winner'], ['b', 'a'])).toEqual(['test', 'b', 'a', 'winner']);
    // A key the list didn't hold yet goes to the end.
    expect(reorderRules(['a'], ['b', 'a'])).toEqual(['b', 'a']);
  });
});
