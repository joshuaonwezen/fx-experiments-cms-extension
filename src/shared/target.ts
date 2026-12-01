// Which CMS page a flag changes, the way the site's middleware decides it
// (src/lib/optimizely/cmsContent.ts in the site; see docs/site-contract.md). A flag names
// its page in the key variable as comma-separated `key[:locale]` entries:
//   - key    the item's content key
//   - locale only that language version; absent means every language. A CMS variation
//            exists on one language version, so this app always writes the locale.
// A content key is taken to name one page: where several CMS instances share a key (copied
// content), the flag runs on that page on all of them. A flag without a target applies
// nowhere.

export interface ContentTarget {
  key: string;
  locale: string | null;
}

/** The page a target is matched against: the open item in one language. */
export interface PageIdentity {
  key: string;
  locale: string;
}

const CONTENT_KEY = /^[0-9a-f]{32}$/;

const normalizeKey = (key: string) => key.trim().toLowerCase().replace(/-/g, '');

export function pageIdentity(key: string, locale: string): PageIdentity {
  return {key: normalizeKey(key), locale};
}

/** The page a `pageEntry()` string names (what the status sends the UI as `content.target`). */
export function entryPage(entry: string): PageIdentity {
  const [target] = parseContentTargets(entry);
  return {key: target?.key ?? '', locale: target?.locale ?? ''};
}

/** This page as one key-variable entry: `key:locale`. */
export function pageEntry(page: PageIdentity): string {
  return `${page.key}:${page.locale}`;
}

/** Parses a key-variable value. Entries that aren't a content key are dropped. */
export function parseContentTargets(value: string | undefined | null): ContentTarget[] {
  return (value ?? '').split(',').flatMap((raw) => {
    const [key = '', locale = ''] = raw.trim().split(':');
    const normalized = normalizeKey(key);
    if (!CONTENT_KEY.test(normalized)) return [];
    return [{key: normalized, locale: locale.trim() || null}];
  });
}

export function targetsPage(targets: ContentTarget[], page: PageIdentity): boolean {
  return targets.some((t) => t.key === page.key && (!t.locale || t.locale.toLowerCase() === page.locale.toLowerCase()));
}

/** Whether the site applies a flag whose content variable is `content` on this page. */
export function appliesTo(content: string, page: PageIdentity): boolean {
  return targetsPage(parseContentTargets(content), page);
}

/** `content` with this page added, unless it already targets it. */
export function withPage(content: string, page: PageIdentity): string {
  if (targetsPage(parseContentTargets(content), page)) return content;
  return [content.trim(), pageEntry(page)].filter(Boolean).join(', ');
}

/** A content variable's value as one line for people. */
export function describeTarget(content: string): string {
  return parseContentTargets(content).length > 0 ? content : 'no page';
}
