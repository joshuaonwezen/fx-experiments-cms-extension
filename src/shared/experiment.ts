import {FULL_TRAFFIC} from './constants';
import {FX_KEY_PATTERN, reservedVariationKeys, type SiteProfile} from './profile';

export {FX_KEY_PATTERN};

/** Why `key` can't be used as an FX flag key, or null when it can. */
export function flagKeyProblem(key: string, profile: SiteProfile): string | null {
  if (!key) return 'Required.';
  if (!FX_KEY_PATTERN.test(key)) return 'Use letters, digits, _ or - (max 64).';
  if (key.includes(profile.keySeparator)) return `Can't contain "${profile.keySeparator}" (the site's URL separator).`;
  if (profile.reservedFlagKeys.includes(key)) return `"${key}" is reserved by the site.`;
  return null;
}

/** The reserved prefix `name` starts with, or null. Such variations belong to another tool. */
export function reservedPrefixOf(name: string, profile: SiteProfile): string | null {
  return profile.reservedVariationPrefixes.find((p) => name.startsWith(p)) ?? null;
}

/**
 * Why a CMS variation name can't be mirrored to FX, or null when it can. The site
 * requires the CMS variation name to equal the FX variation key exactly, so a name that
 * isn't a valid key has to be renamed in the CMS - there is no mapping to fall back on.
 */
export function variationNameProblem(name: string, profile: SiteProfile): string | null {
  if (reservedVariationKeys(profile).includes(name)) {
    return `"${name}" is reserved in FX. Rename the CMS variation.`;
  }
  const prefix = reservedPrefixOf(name, profile);
  if (prefix) return `Names starting "${prefix}" are run by another tool, not Feature Experimentation.`;
  if (!FX_KEY_PATTERN.test(name)) {
    return 'Not a valid FX key (letters, digits, _ or -). Rename the CMS variation.';
  }
  if (name.includes(profile.keySeparator)) return `Contains "${profile.keySeparator}". Rename the CMS variation.`;
  return null;
}

export interface Arm {
  key: string;
  weight: number;
}

/**
 * An even split of FULL_TRAFFIC across `keys` (duplicates dropped). Basis points don't
 * always divide evenly; the remainder goes to the first key - control, when the caller
 * puts it first - so the total is exactly FULL_TRAFFIC, which the Flags API requires.
 */
export function splitTraffic(keys: string[]): Arm[] {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return [];
  const share = Math.floor(FULL_TRAFFIC / unique.length);
  const remainder = FULL_TRAFFIC - share * unique.length;
  return unique.map((key, i) => ({key, weight: share + (i === 0 ? remainder : 0)}));
}

/** `arms` scaled to sum to `total`, keeping their proportions; the rounding remainder goes to the first. */
function scale(arms: Arm[], total: number): Arm[] {
  if (arms.length === 0) return [];
  const sum = arms.reduce((s, a) => s + a.weight, 0);
  // All-zero weights have no proportions to keep: split evenly.
  const scaled = arms.map((a) => ({
    key: a.key,
    weight: sum > 0 ? Math.floor((a.weight * total) / sum) : Math.floor(total / arms.length),
  }));
  scaled[0].weight += total - scaled.reduce((s, a) => s + a.weight, 0);
  return scaled;
}

/**
 * Adds `newKeys` to a rule's arms. Each new arm gets an even share of the total; the
 * existing arms give that up in proportion, so a custom split (say 50/25/25) keeps its
 * shape instead of being flattened. Equal arms stay (nearly) equal.
 */
export function addArms(existing: Arm[], newKeys: string[]): Arm[] {
  const adding = [...new Set(newKeys)].filter((k) => !existing.some((a) => a.key === k));
  if (adding.length === 0) return existing;
  if (existing.length === 0) return splitTraffic(adding);
  const share = Math.floor(FULL_TRAFFIC / (existing.length + adding.length));
  const kept = scale(existing, FULL_TRAFFIC - share * adding.length);
  return [...kept, ...adding.map((key) => ({key, weight: share}))];
}

/** Drops `keys` from the rule's arms and gives their traffic back in proportion. */
export function removeArms(existing: Arm[], keys: string[]): Arm[] {
  return scale(
    existing.filter((a) => !keys.includes(a.key)),
    FULL_TRAFFIC,
  );
}

/** Control first, then the challengers - the order a new rule's variations go in. */
export function experimentKeys(variationNames: string[], controlKey: string): string[] {
  return [controlKey, ...variationNames.filter((n) => n !== controlKey)];
}

// Legacy route matching: the site reads a flag's route only when it has no content
// target (see ./target). One route entry, the way the site's routeMatches() reads it.
type RouteEntry = {kind: 'all'} | {kind: 'exact'; path: string} | {kind: 'prefix'; path: string};

const stripSlash = (p: string) => p.replace(/\/+$/, '') || '/';

function routeEntries(route: string): RouteEntry[] {
  // An absent or empty route matches every path.
  if (!route.trim()) return [{kind: 'all'}];
  return route
    .split(',')
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((entry): RouteEntry => {
      if (entry === '/*') return {kind: 'all'};
      if (entry.endsWith('/*')) return {kind: 'prefix', path: stripSlash(entry.slice(0, -2))};
      return {kind: 'exact', path: stripSlash(entry)};
    });
}

function underPrefix(path: string, prefix: string): boolean {
  return prefix === '/' || path === prefix || path.startsWith(`${prefix}/`);
}

/** Whether a flag's legacy route covers `path` (the raw request path). An empty route covers every path. */
export function routeCovers(route: string, path: string): boolean {
  const target = stripSlash(path);
  return routeEntries(route).some((e) =>
    e.kind === 'all' ? true : e.kind === 'prefix' ? underPrefix(target, e.path) : e.path === target,
  );
}

/**
 * The paths visitors request this page on. The CMS's public URL is a starting point
 * only: sites differ on whether default-language URLs carry the locale prefix, and the
 * site's router compares the raw request path, so a legacy route built from the wrong form
 * never applies. The page's primary language gets both forms (a form the site doesn't
 * use costs nothing); other languages keep the form the CMS reports, so a translation's
 * test never lands on a default-language page with the same slug.
 */
export function visitorPaths(publicUrl: string | undefined, locale: string, primaryLocale: string): string[] {
  if (!publicUrl) return [];
  let pathname: string;
  try {
    pathname = new URL(publicUrl, 'https://placeholder.invalid').pathname;
  } catch {
    return [];
  }
  const path = stripSlash(pathname);
  if (locale.toLowerCase() !== primaryLocale.toLowerCase()) return [path];

  const segments = path.split('/').filter(Boolean);
  const prefixed = segments[0]?.toLowerCase() === locale.toLowerCase();
  const bare = prefixed ? `/${segments.slice(1).join('/')}` : path;
  const withPrefix = `/${prefixed ? segments[0] : locale.toLowerCase()}${bare === '/' ? '' : bare}`;
  return [bare, withPrefix];
}

/** A URL that shows `variation` on the live site, or null when the site has no preview path. */
export function previewUrl(
  publicUrl: string | undefined,
  path: string,
  flagKey: string,
  variation: string,
  profile: SiteProfile,
): string | null {
  if (!publicUrl || !profile.previewPath) return null;
  let origin: string;
  try {
    origin = new URL(publicUrl).origin;
  } catch {
    return null;
  }
  const basePath = path === '/' ? '' : path;
  const rendered = profile.previewPath
    .replace('{path}', basePath)
    .replace('{flag}', encodeURIComponent(flagKey))
    .replace('{variation}', encodeURIComponent(variation));
  return `${origin}${rendered.startsWith('/') ? '' : '/'}${rendered}`;
}

/** `cms_` + a snake_case slug of the page name, trimmed to a valid key. */
export function defaultFlagKey(displayName: string | undefined, fallback: string): string {
  const slug = (displayName ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `cms_${slug || fallback}`.slice(0, 64).replace(/_+$/, '');
}

/** Comma-separated audience ids → numbers, ignoring blanks and junk. */
export function parseAudienceIds(raw: string | undefined): number[] {
  return (raw ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
}

/** Content keys arrive with or without dashes; the API and the link store want one form. */
export function normalizeKey(key: string): string {
  return key.replace(/-/g, '').toLowerCase();
}
