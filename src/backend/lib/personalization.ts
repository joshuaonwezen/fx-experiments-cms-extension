import {flagKeyProblem, variationNameProblem} from '../../shared/experiment';
import {blockers, readiness} from '../../shared/readiness';
import {pageEntry} from '../../shared/target';
import type {ActionParams, ContentRef, CreatePersonalizationParams, DeliveryRow, DeliverySummary, ExperimentLink, StatusResult} from '../../shared/types';
import {
  DELIVERY_RULE_TYPE,
  deliveryName,
  deliveryRuleKey,
  loadPersonalization,
  reorderRules,
  ruleOrder,
  type LoadedPersonalization,
} from './deliveries';
import {ActionError} from './errors';
import {
  assertNoRunningClash,
  currentLink,
  ensureFlag,
  getStatus,
  isPersonalization,
  listAudiences,
  pageOf,
  resolveContent,
  type Deps,
  type ResolvedContent,
} from './experiments';
import {EXPERIMENT_RULE_TYPES, type FxClient, type FxRuleset} from './fx';
import {saveLink} from './links';

// "Run personalization": instead of one A/B rule, the page's flag gets one targeted
// delivery per row the editor enters ("this audience gets this variation"). FX checks
// them top to bottom, a visitor gets the first one they match, and everyone else gets the
// original page. Deliveries measure nothing, so there are no metrics, results or winner.
// A page has an experiment or a personalization, never both: the link store holds one
// link per page and language.

/** Checks the rows an editor entered: real, usable variations, each once, each with an audience. */
function checkRows({profile}: Deps, content: ResolvedContent, rows: DeliveryRow[]) {
  if (rows.length === 0) throw new ActionError('no_rows', 'Add at least one audience and the variation it gets.');
  const inCms = new Set(content.variations.map((v) => v.name));
  const seen = new Set<string>();
  for (const {variation, audienceIds} of rows) {
    const problem = variationNameProblem(variation, profile);
    if (problem) throw new ActionError('invalid_variation', `${variation}: ${problem}`);
    if (!inCms.has(variation)) throw new ActionError('unknown_variation', `"${variation}" isn't a variation of this page.`);
    if (seen.has(variation)) {
      throw new ActionError('duplicate_variation', `"${variation}" is listed twice. Give it one row and tick every audience that should get it.`);
    }
    seen.add(variation);
    if (audienceIds.length === 0) throw new ActionError('no_audience', `Pick an audience for "${variation}".`);
  }
}

/** Refuses to turn deliveries on while the page or one of their variations is unpublished. */
function assertReady(deps: Deps, content: ResolvedContent, variations: string[], target: string) {
  const items = readiness({
    kind: 'personalization',
    basePublished: content.basePublished,
    arms: variations,
    cmsVariations: content.variations,
    metricCount: 0,
    content: target,
    page: pageOf(content),
    running: [],
    profile: deps.profile,
  });
  const problems = blockers(items);
  if (problems.length > 0) throw new ActionError('not_ready', `Not ready to turn on. ${problems.join(' ')}`);
}

/** FX checks a flag's experiment rules before its deliveries, so a running one would take the visitors first. */
function assertNoExperimentOnFlag(ruleset: FxRuleset) {
  const experiment = Object.values(ruleset.rules).find((r) => EXPERIMENT_RULE_TYPES.has(r.type) && r.enabled && !r.archived);
  if (experiment && ruleset.enabled) {
    throw new ActionError(
      'experiment_on_flag',
      `The experiment rule "${experiment.key}" on this flag is running, and FX checks it before any delivery. Pause it in FX first.`,
    );
  }
}

async function ensureVariations(fx: FxClient, flagKey: string, existing: string[], wanted: string[]) {
  for (const key of wanted) {
    if (!existing.includes(key)) await fx.createVariation(flagKey, key, key);
  }
}

export async function createPersonalization(deps: Deps, p: CreatePersonalizationParams): Promise<StatusResult> {
  const {fx, profile} = deps;
  const flagProblem = flagKeyProblem(p.flagKey, profile);
  if (flagProblem) throw new ActionError('invalid_flag_key', `Flag key: ${flagProblem}`);

  const content = await resolveContent(deps, p.content);
  checkRows(deps, content, p.rows);
  // A link to another FX project doesn't block: the new link replaces it.
  if ((await currentLink(deps, content.key, content.locale)).link) {
    throw new ActionError('already_linked', 'This page already has an experiment or personalization. Unlink it first.');
  }
  const target = pageEntry(pageOf(content));
  const variations = p.rows.map((r) => r.variation);
  // Before anything is created, so a refusal leaves FX untouched.
  if (p.start) {
    assertReady(deps, content, variations, target);
    await assertNoRunningClash(deps, fx, p.flagKey, content, p.confirmConflicts);
  }

  // Each step checks before it creates, so a retry after a partial failure picks up
  // where the last attempt stopped.
  await ensureFlag(deps, content, p.flagKey, p.flagName);
  const ruleset = await fx.getRuleset(p.flagKey);
  if (p.start) assertNoExperimentOnFlag(ruleset);
  await ensureVariations(fx, p.flagKey, (await fx.listVariations(p.flagKey)).map((v) => v.key), variations);

  const audiences = await listAudiences(deps);
  const rows = p.rows.map((row) => ({
    ...row,
    key: deliveryRuleKey(p.flagKey, row.variation),
    name: deliveryName(row.audienceIds, row.variation, audiences),
  }));
  for (const row of rows) {
    const existing = ruleset.rules[row.key];
    if (existing && (existing.type !== DELIVERY_RULE_TYPE || !existing.variations?.[row.variation])) {
      throw new ActionError('rule_exists', `Rule "${row.key}" already exists on flag "${p.flagKey}" and does something else. Pick another flag key.`);
    }
  }
  const fresh = rows.filter((row) => !ruleset.rules[row.key]);
  let current = ruleset;
  if (fresh.length > 0) {
    current = await fx.addDeliveryRules(
      p.flagKey,
      fresh.map((row) => ({key: row.key, name: row.name, variation: {key: row.variation, name: row.variation}, audienceIds: row.audienceIds})),
    );
  }
  // A retry with other audiences: make the rules that were already there match this request.
  for (const row of rows.filter((r) => ruleset.rules[r.key])) {
    await fx.setDeliveryAudiences(p.flagKey, row.key, row.audienceIds, row.name);
  }
  // FX appends new rules in the order given; reorder only when a retry left them otherwise.
  const keys = rows.map((r) => r.key);
  const order = ruleOrder(current);
  if (order.filter((k) => keys.includes(k)).join() !== keys.join()) {
    await fx.setRulePriorities(p.flagKey, reorderRules(order, keys));
  }
  if (p.start) await fx.setRulesRunning(p.flagKey, keys, true);

  await saveLink({
    contentKey: content.key,
    locale: content.locale,
    projectId: fx.projectId,
    kind: 'personalization',
    flagKey: p.flagKey,
    ruleKey: '',
    environmentKey: fx.environmentKey,
    content: target,
    displayName: p.displayName || content.displayName,
    createdAt: new Date().toISOString(),
  });
  return getStatus(deps, p.content);
}

interface Personalized {
  content: ResolvedContent;
  link: ExperimentLink;
  loaded: LoadedPersonalization;
  fx: FxClient;
}

/** The open page's personalization and its flag's rules. */
async function requirePersonalization(deps: Deps, ref: ContentRef): Promise<Personalized> {
  const content = await resolveContent(deps, ref);
  const {link} = await currentLink(deps, content.key, content.locale);
  if (!link || !isPersonalization(link)) throw new ActionError('not_personalized', 'This page has no personalization yet.');
  const loaded = await loadPersonalization(deps.fx, deps.profile, link);
  return {content, link, loaded, fx: deps.fx.forEnvironment(link.environmentKey)};
}

function requireDelivery({summary}: LoadedPersonalization, ruleKey: string): DeliverySummary {
  const delivery = summary.deliveries.find((d) => d.ruleKey === ruleKey);
  if (!delivery) throw new ActionError('unknown_rule', `"${ruleKey}" isn't one of this page's personalization rules.`);
  return delivery;
}

async function assertCanTurnOn(deps: Deps, p: Personalized, variations: string[], confirmConflicts?: boolean) {
  assertNoExperimentOnFlag(p.loaded.ruleset);
  assertReady(deps, p.content, variations, p.loaded.summary.content);
  await assertNoRunningClash(deps, p.fx, p.link.flagKey, p.content, confirmConflicts);
}

export async function addDelivery(
  deps: Deps,
  {content: ref, variation, audienceIds, start, confirmConflicts}: ActionParams['addDelivery'],
): Promise<StatusResult> {
  const p = await requirePersonalization(deps, ref);
  const {flagKey} = p.link;
  checkRows(deps, p.content, [{variation, audienceIds}]);
  if (p.loaded.summary.deliveries.some((d) => d.variation === variation)) {
    throw new ActionError('duplicate_variation', `"${variation}" already has a rule. Change that rule's audiences instead.`);
  }
  const key = deliveryRuleKey(flagKey, variation);
  if (p.loaded.ruleset.rules[key]) {
    throw new ActionError('rule_exists', `Rule "${key}" already exists on flag "${flagKey}". Remove it in FX first.`);
  }
  if (start) await assertCanTurnOn(deps, p, [variation], confirmConflicts);

  await ensureVariations(p.fx, flagKey, p.loaded.variations.map((v) => v.key), [variation]);
  const name = deliveryName(audienceIds, variation, await listAudiences(deps));
  await p.fx.addDeliveryRules(flagKey, [{key, name, variation: {key: variation, name: variation}, audienceIds}]);
  if (start) await p.fx.setRulesRunning(flagKey, [key], true);
  return getStatus(deps, ref);
}

/** Removes the rule from FX. Its audience gets the next rule they match, or the original page. */
export async function removeDelivery(deps: Deps, {content: ref, ruleKey}: ActionParams['removeDelivery']): Promise<StatusResult> {
  const p = await requirePersonalization(deps, ref);
  requireDelivery(p.loaded, ruleKey);
  // FX refuses to delete a rule that is on ("Deletion of an enabled Rule is not supported").
  if (p.loaded.ruleset.rules[ruleKey]?.enabled) await p.fx.setRulesRunning(p.link.flagKey, [ruleKey], false);
  await p.fx.removeRule(p.link.flagKey, ruleKey);
  return getStatus(deps, ref);
}

/** Turns one rule on or off, or every rule of the page when no rule is named. */
export async function setDeliveryRunning(
  deps: Deps,
  {content: ref, ruleKey, running, confirmConflicts}: ActionParams['setDeliveryRunning'],
): Promise<StatusResult> {
  const p = await requirePersonalization(deps, ref);
  const named = ruleKey ? [requireDelivery(p.loaded, ruleKey)] : p.loaded.summary.deliveries;
  if (named.length === 0) throw new ActionError('no_rows', 'Add an audience and the variation it gets first.');
  const changing = named.filter((d) => d.running !== running);
  if (changing.length === 0) return getStatus(deps, ref);
  if (running) {
    await assertCanTurnOn(deps, p, changing.map((d) => d.variation).filter(Boolean), confirmConflicts);
  }
  await p.fx.setRulesRunning(p.link.flagKey, changing.map((d) => d.ruleKey), running);
  return getStatus(deps, ref);
}

export async function setDeliveryAudiences(
  deps: Deps,
  {content: ref, ruleKey, audienceIds}: ActionParams['setDeliveryAudiences'],
): Promise<StatusResult> {
  if (audienceIds.length === 0) throw new ActionError('no_audience', 'Pick at least one audience, or remove the rule.');
  const p = await requirePersonalization(deps, ref);
  const delivery = requireDelivery(p.loaded, ruleKey);
  const audiences = await listAudiences(deps);
  // A rule named here says who it serves, so the name follows the audiences. A name
  // someone gave the rule in FX is left alone.
  const namedHere = delivery.name === deliveryName(delivery.audienceIds, delivery.variation, audiences);
  if (namedHere) {
    await p.fx.setDeliveryAudiences(p.link.flagKey, ruleKey, audienceIds, deliveryName(audienceIds, delivery.variation, audiences));
  } else {
    await p.fx.setRuleAudiences(p.link.flagKey, ruleKey, audienceIds);
  }
  return getStatus(deps, ref);
}

/** Sets the order FX checks the page's rules in. Other rules on the flag keep their place. */
export async function orderDeliveries(deps: Deps, {content: ref, ruleKeys}: ActionParams['orderDeliveries']): Promise<StatusResult> {
  const p = await requirePersonalization(deps, ref);
  const current = p.loaded.summary.deliveries.map((d) => d.ruleKey);
  if (new Set(ruleKeys).size !== current.length || !current.every((key) => ruleKeys.includes(key))) {
    throw new ActionError('stale_order', 'The rules changed since this list was loaded. Refresh and try again.');
  }
  await p.fx.setRulePriorities(p.link.flagKey, reorderRules(ruleOrder(p.loaded.ruleset), ruleKeys));
  return getStatus(deps, ref);
}
