import {reservedPrefixOf} from './experiment';
import type {SiteProfile} from './profile';
import {appliesTo, type PageIdentity} from './target';
import type {CmsVariation, LinkKind, RunningExperiment} from './types';

// One list of what has to be true before an experiment starts. The sidebar shows it as a
// checklist; the backend refuses to start while a blocking item fails, so the two agree.

export interface ReadinessItem {
  key: 'base' | 'variations' | 'metric' | 'target' | 'clash' | 'reserved';
  ok: boolean;
  /** A failing blocking item stops Start; the others are warnings. */
  blocking: boolean;
  text: string;
}

/** A test without a metric: FX refuses the A/B rule ("must have at least one metric"). */
export const NO_METRIC = 'Pick at least one metric: Feature Experimentation needs one to run a test.';

export interface ReadinessInput {
  /** What is about to start. A personalization has no metric to check. Default: experiment. */
  kind?: LinkKind;
  basePublished: boolean;
  /** The variations visitors can get: an experiment's challenger arms (control excluded), or the delivered ones. */
  arms: string[];
  cmsVariations: CmsVariation[];
  metricCount: number;
  /** The test flag's content variable, and the open page it should name. */
  content: string;
  page: PageIdentity;
  /** Live rules on other CMS flags; null when FX couldn't be checked. */
  running: RunningExperiment[] | null;
  profile: SiteProfile;
}

const quote = (names: string[]) => names.map((n) => `"${n}"`).join(', ');

export function readiness(input: ReadinessInput): ReadinessItem[] {
  const {profile} = input;
  const personalizing = input.kind === 'personalization';
  const what = personalizing ? 'personalization' : 'test';
  const status = new Map(input.cmsVariations.map((v) => [v.name, v.status]));
  const missing = input.arms.filter((a) => !status.has(a));
  const unpublished = input.arms.filter((a) => status.has(a) && status.get(a) !== 'published');
  const targeted = appliesTo(input.content, input.page);
  const clashes = (input.running ?? []).filter((r) => appliesTo(r.content, input.page));
  const reserved = input.cmsVariations.map((v) => v.name).filter((n) => reservedPrefixOf(n, profile));

  const untilThen = personalizing
    ? `${unpublished.length === 1 ? 'its audience sees' : 'their audiences see'} the original page.`
    : `visitors in ${unpublished.length === 1 ? 'that group' : 'those groups'} see the original page and aren't counted.`;
  const variationsText =
    missing.length > 0
      ? `Create ${quote(missing)} in the editor's Variations menu, or remove ${missing.length === 1 ? 'it' : 'them'} from the ${what}.`
      : unpublished.length > 0
        ? `Publish ${quote(unpublished)}. Until then, ${untilThen}`
        : `Every variation in the ${what} is published.`;

  const items: ReadinessItem[] = [
    {
      key: 'base',
      ok: input.basePublished,
      blocking: true,
      text: input.basePublished ? 'The original page is published.' : 'Publish the original page first.',
    },
    {key: 'variations', ok: missing.length === 0 && unpublished.length === 0, blocking: true, text: variationsText},
    {
      key: 'metric',
      ok: input.metricCount > 0,
      // FX refuses an A/B rule without one.
      blocking: true,
      text: input.metricCount > 0 ? 'A metric is set.' : NO_METRIC,
    },
    {
      key: 'target',
      ok: targeted,
      blocking: false,
      text: targeted
        ? `The ${what} targets this page by its content key, on every URL it has.`
        : `Visitors on this page won't ${personalizing ? 'get the personalization' : 'enter the test'}: its flag doesn't target this page.`,
    },
    {
      key: 'clash',
      ok: input.running !== null && clashes.length === 0,
      blocking: false,
      text:
        clashes.length === 0
          ? input.running === null
            ? `Couldn't check FX for other ${personalizing ? 'rules' : 'tests'} on this page.`
            : 'Nothing else changes this page for visitors.'
          : `Also changing this page: ${clashes.map((c) => `${c.flagKey} (${c.kind === 'delivery' ? 'personalization' : 'experiment'})`).join(', ')}. ${personalizing ? 'Visitors can get both, but the page shows only one.' : 'Visitors can get both, which muddies the results.'}`,
    },
    {
      key: 'reserved',
      ok: reserved.length === 0,
      blocking: false,
      text:
        reserved.length === 0
          ? 'No variations from other tools on this page.'
          : `This page also has ${quote(reserved)}, run by another tool. It can take over visitors ${personalizing ? 'who match no audience' : 'in the original-page group'}.`,
    },
  ];
  // Deliveries measure nothing, so a personalization has no metric to set.
  return personalizing ? items.filter((i) => i.key !== 'metric') : items;
}

/** The blocking items that fail, as one sentence each. */
export function blockers(items: ReadinessItem[]): string[] {
  return items.filter((i) => i.blocking && !i.ok).map((i) => i.text);
}
