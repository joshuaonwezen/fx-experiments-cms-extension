import {routeCovers} from './experiment';

// Which CMS page a flag changes, the way the site's middleware decides it
// (src/lib/optimizely/cmsContent.ts in the site; see docs/site-contract.md). A flag names
// its page in the content variable as comma-separated `key[:locale][@host]` entries:
//   - key    the item's content key
//   - locale only that language version; absent means every language
//   - host   only on the site with this host (the CMS application's); absent means every
//            site. Content keys are unique within one CMS instance only, and content
//            copied between instances keeps its key, so this app always writes the host.
// A flag without a content target falls back to its legacy route variable. A flag with
// neither applies nowhere.

export interface ContentTarget {
  key: string;
  locale: string | null;
  host: string | null;
}

/** The page a target is matched against: the open item, on the site that serves it. */
export interface PageIdentity {
  key: string;
  locale: string;
  host: string | null;
}

/** What a rule's flag targets: the content variable's value, and the legacy route's. */
export interface RuleTarget {
  content: string;
  route: string;
}

const CONTENT_KEY = /^[0-9a-f]{32}$/;

const normalizeKey = (key: string) => key.trim().toLowerCase().replace(/-/g, '');

export function hostOf(url: string | undefined | null): string | null {
  try {
    return url ? new URL(url).host.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function pageIdentity(key: string, locale: string, publicUrl: string | undefined): PageIdentity {
  return {key: normalizeKey(key), locale, host: hostOf(publicUrl)};
}

/** The page a `pageEntry()` string names (what the status sends the UI as `content.target`). */
export function entryPage(entry: string): PageIdentity {
  const [target] = parseContentTargets(entry);
  return {key: target?.key ?? '', locale: target?.locale ?? '', host: target?.host ?? null};
}

/** This page as one content-variable entry: `key:locale@host`. */
export function pageEntry(page: PageIdentity): string {
  return `${page.key}:${page.locale}${page.host ? `@${page.host}` : ''}`;
}

/** Parses a content-variable value. Entries that aren't a content key are dropped. */
export function parseContentTargets(value: string | undefined | null): ContentTarget[] {
  return (value ?? '').split(',').flatMap((raw) => {
    const [rest = '', host = ''] = raw.trim().split('@');
    const [key = '', locale = ''] = rest.split(':');
    const normalized = normalizeKey(key);
    if (!CONTENT_KEY.test(normalized)) return [];
    return [{key: normalized, locale: locale.trim() || null, host: host.trim().toLowerCase() || null}];
  });
}

export function targetsPage(targets: ContentTarget[], page: PageIdentity): boolean {
  return targets.some(
    (t) =>
      t.key === page.key &&
      (!t.locale || t.locale.toLowerCase() === page.locale.toLowerCase()) &&
      (!t.host || t.host === page.host),
  );
}

/**
 * How a rule reaches this page: by content key, through its legacy route (`paths` are the
 * URLs visitors request the page at), or not at all.
 */
export function reach(target: RuleTarget, page: PageIdentity, paths: string[]): 'content' | 'route' | 'none' {
  const targets = parseContentTargets(target.content);
  if (targets.length > 0) return targetsPage(targets, page) ? 'content' : 'none';
  if (target.route.trim() && paths.some((p) => routeCovers(target.route, p))) return 'route';
  return 'none';
}

/** Whether the site applies a rule with this target on this page. */
export function appliesTo(target: RuleTarget, page: PageIdentity, paths: string[]): boolean {
  return reach(target, page, paths) !== 'none';
}

/** `content` with this page added, unless it already targets it. */
export function withPage(content: string, page: PageIdentity): string {
  if (targetsPage(parseContentTargets(content), page)) return content;
  return [content.trim(), pageEntry(page)].filter(Boolean).join(', ');
}

/** A target as one line for people: the content entries, else the legacy route. */
export function describeTarget(target: RuleTarget): string {
  if (parseContentTargets(target.content).length > 0) return target.content;
  return target.route.trim() ? `route ${target.route}` : 'no page';
}
