// The contract between the UI bundles and the cms_extension function. The UI sends
// {action, params}; the function answers with an Envelope.

import type {SiteProfile} from './profile';

export type Envelope<T> =
  | {ok: true; result: T}
  | {ok: false; error: string; message?: string};

export interface ContentRef {
  key: string;
  locale: string;
  version?: string;
  publicUrl?: string;
}

export interface CmsVariation {
  name: string;
  /** published if any version is published, else draft, else previous. */
  status: string;
}

export interface FxEvent {
  id: number;
  key: string;
  name: string;
}

export interface AudienceOption {
  id: number;
  name: string;
}

export interface VariationResult {
  /** The FX variation key, when the results name maps back to one. */
  key: string | null;
  name: string;
  isBaseline: boolean;
  samples: number;
  rate: number | null;
  /** Relative lift vs the baseline, e.g. 0.057 = +5.7%. */
  lift: number | null;
  significant: boolean;
}

/** The primary metric's results, as FX's results page computes them. */
export interface ExperimentResults {
  metric: string;
  lastCalculated: string | null;
  visitors: number;
  variations: VariationResult[];
  /** A variation that beats the original with significance, or null. */
  leader: string | null;
}

export type ResultsAnswer = {results: ExperimentResults | null; note: string | null};

export interface MetricSummary {
  eventId: number;
  title: string;
}

/** How an ended experiment's winner reached visitors. */
export type ShipVia = 'fx' | 'cms';

export interface Conclusion {
  endedAt: string;
  /** The winning FX variation key, or null for "no winner" (keep the original page). */
  winner: string | null;
  /** Null when nothing had to ship: no winner, or the control (original page) won. */
  shipVia: ShipVia | null;
  /** FX: the targeted delivery serving the winner. */
  deliveryRuleKey?: string;
  /** CMS: the base version the winner was copied into, and whether it went live. */
  promotedVersion?: string;
  promotion?: 'published' | 'awaiting_approval';
  /** CMS variations deleted after the test, and versions the CMS refused to delete. */
  deleted?: string[];
  notDeleted?: Array<{name: string; version: string; reason: string}>;
  archived?: boolean;
}

/** What a page's flag does: an A/B test, or one targeted delivery per audience. */
export type LinkKind = 'experiment' | 'personalization';

export interface ExperimentLink {
  contentKey: string;
  locale: string;
  /** Absent on links saved before personalization existed: an experiment. */
  kind?: LinkKind;
  /** The FX project the flag lives in. Links saved before this field existed have none. */
  projectId?: string;
  flagKey: string;
  /** The A/B rule. '' for a personalization, whose rules are the flag's targeted deliveries. */
  ruleKey: string;
  environmentKey: string;
  /** The content target the flag had when linked; informational, the flag stays the authority. */
  content?: string;
  displayName: string;
  createdAt: string;
  conclusion?: Conclusion;
}

export interface RuleSummary {
  flagKey: string;
  flagName: string;
  ruleKey: string;
  environmentKey: string;
  /** FX rule status as reported by the Flags API, e.g. draft / running / paused. */
  status: string;
  running: boolean;
  /** Share of the audience in the experiment, 0-100. */
  trafficPercent: number;
  variations: Array<{key: string; name: string; percent: number}>;
  metrics: MetricSummary[];
  audienceIds: number[];
  /** The page(s) the site applies the flag on (its content variable), including any per-variation override. */
  content: string;
  /** Some variations override the content variable, so editing the default would not move them. */
  contentPerVariation: boolean;
  resultsUrl: string | null;
  /** FX's experiment id for the rule (layer_experiment_id); null until the rule first starts. */
  experimentId: string | null;
  flagUrl: string;
}

/** One targeted delivery: an audience, and the CMS variation it always gets. */
export interface DeliverySummary {
  ruleKey: string;
  name: string;
  /** The CMS variation the rule serves; '' when the rule serves none. */
  variation: string;
  audienceIds: number[];
  running: boolean;
  /** FX rule status, e.g. draft / running / paused. */
  status: string;
}

/**
 * A page's personalization: its flag's targeted deliveries in the order FX checks them.
 * A visitor gets the first one whose audience they are in, and the original page otherwise.
 */
export interface PersonalizationSummary {
  flagKey: string;
  flagName: string;
  environmentKey: string;
  flagUrl: string;
  /** The page(s) the site applies the flag on (its key variable), per-variation overrides included. */
  content: string;
  contentPerVariation: boolean;
  /** A running experiment rule on the same flag. FX checks it first, so its visitors skip the deliveries. */
  experimentRuleKey: string | null;
  deliveries: DeliverySummary[];
}

/**
 * A live rule on another CMS-driven flag. The site buckets a visitor into every such
 * flag that targets the page, but the page shows one variation, so a second one
 * muddies the experiment: another experiment, or a delivery (personalization) that
 * swaps the content for some visitors.
 */
export interface RunningExperiment {
  flagKey: string;
  flagName: string;
  ruleKey: string;
  ruleName: string;
  kind: 'experiment' | 'delivery';
  /** The page(s) the rule's served variations apply on: their content variable. */
  content: string;
  /** CMS variation keys the rule serves. */
  variations: string[];
  flagUrl: string;
}

export interface VariationDiff {
  /** CMS variations the FX flag doesn't have yet. */
  missingInFx: string[];
  /** FX arms (besides control/off/on) with no CMS variation of that name. */
  missingInCms: string[];
  /** FX arms whose CMS variation exists but has no published version: visitors there see the original. */
  unpublished: string[];
  /** CMS variation names that can't be FX keys, with the reason. */
  invalid: Array<{name: string; reason: string}>;
}

/** A variation the end-of-test cleanup would delete, with the versions that go with it. */
export interface DeleteCandidate {
  name: string;
  versions: Array<{version: string; status: string}>;
}

export interface StatusResult {
  content: {
    key: string;
    locale: string;
    displayName: string;
    currentVariation: string | null;
    basePublished: boolean;
    suggestedFlagKey: string;
    /** This page as a key-variable entry (`key:locale`): what a new flag targets. */
    target: string;
    /** The paths visitors request this page on: where preview links point. */
    visitorPaths: string[];
  };
  cmsVariations: CmsVariation[];
  link: ExperimentLink | null;
  rule: RuleSummary | null;
  /** Set instead of `rule` when the link is a personalization. */
  personalization: PersonalizationSummary | null;
  /** Set when the link points at a flag/rule FX no longer has. */
  ruleError: string | null;
  diff: VariationDiff;
  /**
   * Live rules on other CMS flags (this page's own A/B rule excluded), whatever their
   * target; the UI keeps the ones that reach this page. Null when FX couldn't be checked.
   */
  runningExperiments: RunningExperiment[] | null;
  /** Whether the site's datafile already serves the linked rule; null when there's no SDK key to check. */
  liveOnSite: boolean | null;
  /** Variations the cleanup step would delete; only once the experiment has ended. */
  deleteCandidates: DeleteCandidate[];
  /**
   * The page's link to an experiment in another FX project (the SDK key changed since).
   * It isn't this page's experiment any more; the editor can remove it.
   */
  otherProjectLink: {flagKey: string; displayName: string} | null;
  settings: {
    projectId: string;
    environmentKey: string;
    allowDelete: boolean;
    profile: SiteProfile;
  };
}

export interface CreateExperimentParams {
  content: ContentRef;
  displayName: string;
  flagKey: string;
  flagName: string;
  variations: string[];
  eventIds: number[];
  audienceIds: number[];
  trafficPercent: number;
  start: boolean;
  /** Start even when another experiment or delivery also changes this page. */
  confirmConflicts?: boolean;
}

/** One "audience gets variation" row of a personalization, as the editor enters it. */
export interface DeliveryRow {
  variation: string;
  audienceIds: number[];
}

export interface CreatePersonalizationParams {
  content: ContentRef;
  displayName: string;
  flagKey: string;
  flagName: string;
  /** In priority order: a visitor gets the first row whose audience they are in. */
  rows: DeliveryRow[];
  start: boolean;
  /** Start even when another experiment or delivery also changes this page. */
  confirmConflicts?: boolean;
}

export interface ExperimentRow {
  link: ExperimentLink;
  rule: RuleSummary | null;
  /** Set instead of `rule` for a personalization link. */
  personalization: PersonalizationSummary | null;
  error: string | null;
}

export interface ExperimentsOverview {
  projectId: string;
  environmentKey: string;
  rows: ExperimentRow[];
  /** Links to experiments in another FX project, hidden from the list. */
  otherProject: ExperimentLink[];
}

export interface CmsFlagOption {
  flagKey: string;
  name: string;
  rules: Array<{key: string; name: string; enabled: boolean}>;
  linked: boolean;
}

/**
 * The install's settings as the extension may show them. Secrets never leave the backend:
 * only whether one is saved. Each CMS instance has its own install, so its own settings.
 */
export interface SetupState {
  configured: boolean;
  /** The settings still missing, by name. */
  missing: string[];
  sdkKey: string;
  projectId: string;
  environmentKey: string;
  clientId: string;
  allowDelete: boolean;
  hasFxToken: boolean;
  hasCmsSecret: boolean;
}

/** Settings saved from inside the CMS. A blank secret keeps the saved one. */
export interface SetupInput {
  apiToken: string;
  sdkKey: string;
  clientId: string;
  clientSecret: string;
  allowDelete: boolean;
  /** One of the saved secrets (FX token or CMS client secret): required once either is saved. */
  currentSecret: string;
}

export type ActionParams = {
  getSetup: Record<string, never>;
  saveSetup: SetupInput;
  getStatus: {content: ContentRef};
  listEvents: Record<string, never>;
  createEvent: {key: string; name: string};
  listAudiences: Record<string, never>;
  listCmsFlags: Record<string, never>;
  getResults: {content: ContentRef};
  createExperiment: CreateExperimentParams;
  syncVariations: {content: ContentRef; confirmRunning: boolean};
  removeVariations: {content: ContentRef; variations: string[]; confirmRunning: boolean};
  setMetrics: {content: ContentRef; eventIds: number[]};
  setTraffic: {content: ContentRef; trafficPercent: number};
  setAudiences: {content: ContentRef; audienceIds: number[]};
  setRunning: {content: ContentRef; running: boolean; confirmConflicts?: boolean};
  targetPage: {content: ContentRef};
  checkLive: {flagKey: string; ruleKeys: string[]};
  createPersonalization: CreatePersonalizationParams;
  addDelivery: {content: ContentRef; variation: string; audienceIds: number[]; start: boolean; confirmConflicts?: boolean};
  removeDelivery: {content: ContentRef; ruleKey: string};
  /** No ruleKey: every delivery of the page. */
  setDeliveryRunning: {content: ContentRef; ruleKey?: string; running: boolean; confirmConflicts?: boolean};
  setDeliveryAudiences: {content: ContentRef; ruleKey: string; audienceIds: number[]};
  /** Every delivery of the page, in the new priority order. */
  orderDeliveries: {content: ContentRef; ruleKeys: string[]};
  linkExisting: {content: ContentRef; displayName: string; flagKey: string; ruleKey?: string};
  unlink: {content: ContentRef; confirmRunning?: boolean};
  endExperiment: {content: ContentRef; winner: string | null; shipVia: ShipVia | null};
  deleteVariations: {content: ContentRef; confirm: string[]};
  archiveFlag: {content: ContentRef};
  listExperiments: Record<string, never>;
  forgetLink: {contentKey: string; locale: string};
};

export type ActionResults = {
  getSetup: SetupState;
  saveSetup: SetupState;
  getStatus: StatusResult;
  listEvents: FxEvent[];
  createEvent: FxEvent;
  listAudiences: AudienceOption[];
  listCmsFlags: CmsFlagOption[];
  getResults: ResultsAnswer;
  createExperiment: StatusResult;
  syncVariations: StatusResult;
  removeVariations: StatusResult;
  setMetrics: StatusResult;
  setTraffic: StatusResult;
  setAudiences: StatusResult;
  setRunning: StatusResult;
  targetPage: StatusResult;
  /** Null when there's no SDK key to check the site's datafile with. */
  checkLive: {live: boolean | null};
  createPersonalization: StatusResult;
  addDelivery: StatusResult;
  removeDelivery: StatusResult;
  setDeliveryRunning: StatusResult;
  setDeliveryAudiences: StatusResult;
  orderDeliveries: StatusResult;
  linkExisting: StatusResult;
  unlink: StatusResult;
  endExperiment: StatusResult;
  deleteVariations: StatusResult;
  archiveFlag: StatusResult;
  listExperiments: ExperimentsOverview;
  forgetLink: ExperimentsOverview;
};

export type ActionName = keyof ActionParams;
