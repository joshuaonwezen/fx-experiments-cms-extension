import type {SiteProfile} from '../../shared/profile';
import type {AudienceOption, DeliverySummary, ExperimentLink, PersonalizationSummary} from '../../shared/types';
import {ActionError} from './errors';
import {audienceIdsOf, effectiveContent, EXPERIMENT_RULE_TYPES, FxClient, FxFlag, FxRuleset, FxVariation} from './fx';
import {fxKey} from './validate';

// A personalization is a page's flag seen through its targeted deliveries: each one
// serves one CMS variation to everyone in its audiences, and FX checks them top to
// bottom. FX stays the authority: the rows are read from the ruleset, so a delivery
// someone adds or edits in the FX UI shows up here too.

export const DELIVERY_RULE_TYPE = 'targeted_delivery';
const MAX_KEY = 64;
const MAX_NAME = 200;

/** The ruleset's rule keys in the order FX checks them. */
export function ruleOrder(ruleset: FxRuleset): string[] {
  const listed = (ruleset.rule_priorities ?? []).filter((key) => ruleset.rules[key]);
  return [...listed, ...Object.keys(ruleset.rules).filter((key) => !listed.includes(key))];
}

export function summarizePersonalization(
  flag: FxFlag,
  ruleset: FxRuleset,
  flagVariations: FxVariation[],
  environmentKey: string,
  flagUrl: string,
  profile: SiteProfile,
): PersonalizationSummary {
  const rules = ruleOrder(ruleset)
    .map((key) => ruleset.rules[key])
    .filter((rule) => !rule.archived);
  const deliveries: DeliverySummary[] = rules
    .filter((rule) => rule.type === DELIVERY_RULE_TYPE)
    .map((rule) => ({
      ruleKey: rule.key,
      name: rule.name || rule.key,
      variation: Object.keys(rule.variations ?? {})[0] ?? '',
      audienceIds: audienceIdsOf(rule.audience_conditions),
      running: Boolean(rule.enabled && ruleset.enabled),
      status: rule.status ?? (rule.enabled ? 'running' : 'draft'),
    }));
  const experiment = rules.find((rule) => EXPERIMENT_RULE_TYPES.has(rule.type) && rule.enabled && ruleset.enabled);
  const {content, perVariation} = effectiveContent(
    flag,
    flagVariations,
    deliveries.map((d) => d.variation).filter(Boolean),
    profile,
  );
  return {
    flagKey: flag.key,
    flagName: flag.name,
    environmentKey,
    flagUrl,
    content,
    contentPerVariation: perVariation,
    experimentRuleKey: experiment?.key ?? null,
    deliveries,
  };
}

export interface LoadedPersonalization {
  flag: FxFlag;
  ruleset: FxRuleset;
  variations: FxVariation[];
  summary: PersonalizationSummary;
}

export async function loadPersonalization(fx: FxClient, profile: SiteProfile, link: ExperimentLink): Promise<LoadedPersonalization> {
  // Keys read back from storage are checked again before they go into an FX URL.
  const flagKey = fxKey(link.flagKey, 'stored flag key');
  const environmentKey = fxKey(link.environmentKey, 'stored environment key');
  const envFx = fx.forEnvironment(environmentKey);
  const flag = await envFx.getFlag(flagKey);
  if (!flag) throw new ActionError('flag_missing', `Flag "${flagKey}" no longer exists in FX.`);
  if (flag.archived) throw new ActionError('flag_archived', `Flag "${flagKey}" is archived in FX.`);
  const [ruleset, variations] = await Promise.all([envFx.getRuleset(flagKey), envFx.listVariations(flagKey)]);
  const summary = summarizePersonalization(flag, ruleset, variations, environmentKey, envFx.flagUrl(flagKey), profile);
  return {flag, ruleset, variations, summary};
}

/** The key of the delivery that serves `variation`. One per variation, so a retry finds its rule again. */
export function deliveryRuleKey(flagKey: string, variation: string): string {
  const tail = `_to_${variation}`;
  return `${flagKey.slice(0, Math.max(1, MAX_KEY - tail.length))}${tail}`.slice(0, MAX_KEY);
}

/** "<audiences>: <variation>", the way the site's FX project names its deliveries. */
export function deliveryName(audienceIds: number[], variation: string, audiences: AudienceOption[]): string {
  const names = audienceIds.map((id) => audiences.find((a) => a.id === id)?.name ?? `Audience ${id}`);
  return `${names.join(' or ')}: ${variation}`.slice(0, MAX_NAME);
}

/** `priorities` with the listed keys rearranged into `ordered`; every other rule keeps its place. */
export function reorderRules(priorities: string[], ordered: string[]): string[] {
  const moving = new Set(ordered);
  let next = 0;
  const placed = priorities.map((key) => (moving.has(key) ? ordered[next++] : key));
  return [...placed, ...ordered.slice(next)];
}
