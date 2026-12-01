import {describe, expect, it} from 'vitest';

import {appliesTo, describeTarget, entryPage, pageEntry, pageIdentity, parseContentTargets, withPage} from './target';

// The same cases as the site's matcher (src/lib/optimizely/cmsContent.ts), on joshCMS's keys.
const HELP = pageIdentity('8D4B50F8-2927-4589-9E08-F7F814ED5D43', 'en');

describe('content targets', () => {
  it('writes and reads back the open page', () => {
    expect(pageEntry(HELP)).toBe('8d4b50f8292745899e08f7f814ed5d43:en');
    expect(entryPage(pageEntry(HELP))).toEqual(HELP);
  });

  it('parses lists, ignoring case, dashes and junk', () => {
    expect(parseContentTargets(' 8D4B50F8292745899E08F7F814ED5D43:en , junk, dcf0e497951c4517ac1a7d7ecff0b853 ')).toEqual([
      {key: '8d4b50f8292745899e08f7f814ed5d43', locale: 'en'},
      {key: 'dcf0e497951c4517ac1a7d7ecff0b853', locale: null},
    ]);
  });

  it('reaches the page by key, and only this language', () => {
    expect(appliesTo(pageEntry(HELP), HELP)).toBe(true);
    expect(appliesTo('8d4b50f8292745899e08f7f814ed5d43', {...HELP, locale: 'nl'})).toBe(true);
    expect(appliesTo(pageEntry(HELP), {...HELP, locale: 'nl'})).toBe(false);
    expect(appliesTo('dcf0e497951c4517ac1a7d7ecff0b853:en', HELP)).toBe(false);
  });

  it('applies nowhere without a content target', () => {
    expect(appliesTo('', HELP)).toBe(false);
    expect(appliesTo('/help, /en/help', HELP)).toBe(false);
    expect(describeTarget('')).toBe('no page');
  });

  it('adds the page to a target once', () => {
    expect(withPage('', HELP)).toBe(pageEntry(HELP));
    const both = withPage('dcf0e497951c4517ac1a7d7ecff0b853:en', HELP);
    expect(both).toBe(`dcf0e497951c4517ac1a7d7ecff0b853:en, ${pageEntry(HELP)}`);
    expect(withPage(both, HELP)).toBe(both);
  });
});
