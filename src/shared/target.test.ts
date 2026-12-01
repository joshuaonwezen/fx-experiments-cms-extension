import {describe, expect, it} from 'vitest';

import {appliesTo, entryPage, pageEntry, pageIdentity, parseContentTargets, reach, withPage} from './target';

// The same cases as the site's matcher (src/lib/optimizely/cmsContent.ts), on joshCMS's shapes.
const HOST = 'optimizely-onboarding.vercel.app';
const HELP = pageIdentity('8D4B50F8-2927-4589-9E08-F7F814ED5D43', 'en', `https://${HOST}/en/help/`);
const PATHS = ['/help', '/en/help'];

describe('content targets', () => {
  it('writes and reads back the open page', () => {
    expect(pageEntry(HELP)).toBe(`8d4b50f8292745899e08f7f814ed5d43:en@${HOST}`);
    expect(entryPage(pageEntry(HELP))).toEqual(HELP);
  });

  it('parses lists, ignoring case, dashes and junk', () => {
    expect(parseContentTargets(' 8D4B50F8292745899E08F7F814ED5D43:en@X.com , junk, dcf0e497951c4517ac1a7d7ecff0b853 ')).toEqual([
      {key: '8d4b50f8292745899e08f7f814ed5d43', locale: 'en', host: 'x.com'},
      {key: 'dcf0e497951c4517ac1a7d7ecff0b853', locale: null, host: null},
    ]);
  });

  it('reaches the page by key, and only this language on this site', () => {
    expect(reach({content: pageEntry(HELP), route: ''}, HELP, PATHS)).toBe('content');
    expect(reach({content: '8d4b50f8292745899e08f7f814ed5d43', route: ''}, {...HELP, locale: 'nl'}, PATHS)).toBe('content');
    expect(appliesTo({content: pageEntry(HELP), route: ''}, {...HELP, locale: 'nl'}, PATHS)).toBe(false);
    expect(appliesTo({content: '8d4b50f8292745899e08f7f814ed5d43:en@harry-cms.vercel.app', route: ''}, HELP, PATHS)).toBe(false);
  });

  it('falls back to the legacy route, and applies nowhere without either', () => {
    expect(reach({content: '', route: '/help, /en/help'}, HELP, PATHS)).toBe('route');
    // A content target wins over the route, as on the site.
    expect(reach({content: 'dcf0e497951c4517ac1a7d7ecff0b853:en', route: '/help'}, HELP, PATHS)).toBe('none');
    expect(reach({content: '', route: ''}, HELP, PATHS)).toBe('none');
  });

  it('adds the page to a target once', () => {
    expect(withPage('', HELP)).toBe(pageEntry(HELP));
    const both = withPage('dcf0e497951c4517ac1a7d7ecff0b853:en', HELP);
    expect(both).toBe(`dcf0e497951c4517ac1a7d7ecff0b853:en, ${pageEntry(HELP)}`);
    expect(withPage(both, HELP)).toBe(both);
  });
});
