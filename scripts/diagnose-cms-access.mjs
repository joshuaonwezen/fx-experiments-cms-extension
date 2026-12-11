#!/usr/bin/env node
// Read-only check of what the extension's CMS API key can see, making the same calls the
// backend makes (src/backend/lib/cms.ts, used by resolveContent in experiments.ts).
// Changes nothing in the CMS. Never prints the client secret or the access token.
//
// Usage:
//   node --env-file=.env scripts/diagnose-cms-access.mjs <contentKey> [version] [locale]
//
// .env (git-ignored) holds the same key the extension's settings use:
//   OPTIMIZELY_CMS_CLIENT_ID=...
//   OPTIMIZELY_CMS_CLIENT_SECRET=...
//   EXPECTED_INSTANCE_ID=...   (optional: the install's CMS scope, to compare with the token)

const API = 'https://api.cms.optimizely.com';
const [rawKey, version, localeArg] = process.argv.slice(2);
const clientId = process.env.OPTIMIZELY_CMS_CLIENT_ID ?? '';
const clientSecret = process.env.OPTIMIZELY_CMS_CLIENT_SECRET ?? '';
const expectedInstance = (process.env.EXPECTED_INSTANCE_ID ?? '').toLowerCase().replace(/-/g, '');
const key = (rawKey ?? '').toLowerCase().replace(/-/g, '');

if (!/^[0-9a-f]{32}$/.test(key) || !clientId || !clientSecret) {
  console.error('Usage: node --env-file=.env scripts/diagnose-cms-access.mjs <contentKey> [version] [locale]');
  console.error('Needs OPTIMIZELY_CMS_CLIENT_ID and OPTIMIZELY_CMS_CLIENT_SECRET.');
  process.exit(2);
}

const findings = [];
const excerpt = (text) => text.replace(/\s+/g, ' ').slice(0, 300);

async function call(label, path, token) {
  const res = await fetch(`${API}${path}`, {headers: {Authorization: `Bearer ${token}`}});
  const text = await res.text();
  let body = null;
  try {
    body = text.trim() ? JSON.parse(text) : null;
  } catch {
    // Not JSON: the excerpt below shows it.
  }
  console.log(`\n${res.ok ? 'OK  ' : 'FAIL'} ${res.status} ${label}\n     GET ${path}`);
  if (!res.ok) console.log(`     ${excerpt(text)}`);
  return {status: res.status, ok: res.ok, body};
}

const summarize = (v) =>
  `version ${v.version} | locale ${v.locale || '-'} | status ${v.status} | variation ${v.variation ?? '(base)'}`;

// 1. Token, exactly as the backend asks for it.
const tokenRes = await fetch(`${API}/oauth/token`, {
  method: 'POST',
  headers: {'Content-Type': 'application/json'},
  body: JSON.stringify({grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret}),
});
const tokenText = await tokenRes.text();
console.log(`${tokenRes.ok ? 'OK  ' : 'FAIL'} ${tokenRes.status} CMS token for client ${clientId}`);
if (!tokenRes.ok) {
  console.log(`     ${excerpt(tokenText)}`);
  process.exit(1);
}
const token = JSON.parse(tokenText).access_token;

// 2. What the token says about the key. Claims only, never the token itself.
try {
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  const pick = ['instanceId', 'client_id', 'sub', 'scope', 'aud', 'iss'];
  console.log('     Token claims:');
  for (const name of pick) if (claims[name] !== undefined) console.log(`       ${name}: ${JSON.stringify(claims[name])}`);
  console.log(`       (all claim names: ${Object.keys(claims).join(', ')})`);
  const instance = typeof claims.instanceId === 'string' ? claims.instanceId.toLowerCase().replace(/-/g, '') : '';
  if (!instance) {
    findings.push('The token has no instanceId claim, so the setup form could not check which CMS instance this key belongs to.');
  } else if (expectedInstance && instance !== expectedInstance) {
    findings.push(`This key belongs to CMS instance ${instance}, not the install's instance ${expectedInstance}.`);
  } else if (expectedInstance) {
    findings.push(`The key belongs to the install's CMS instance (${instance}).`);
  }
} catch {
  console.log('     Token is not a readable JWT.');
}

// 3. The item, as getItem() / primaryLocale() read it.
const item = await call('Get content (getItem / primaryLocale)', `/v1/content/${key}`, token);
if (item.ok && item.body) {
  console.log(`     contentType ${item.body.contentType ?? '-'} | primaryLocale ${item.body.primaryLocale ?? '-'} | locales ${(item.body.locales ?? []).join(', ') || '-'}`);
}
const locale = localeArg || item.body?.primaryLocale || 'en';

// 4. The versions in the locale, as listVersions() reads them (first page).
const listed = await call(
  `List versions in "${locale}" (listVersions)`,
  `/v1/content/${key}/locales/${encodeURIComponent(locale)}?pageSize=100&pageIndex=0`,
  token,
);
const items = listed.body?.items ?? [];
if (listed.ok) {
  console.log(`     ${items.length} version(s) on the first page`);
  for (const v of items.slice(0, 15)) console.log(`       ${summarize(v)}`);
  if (version) {
    const hit = items.find((v) => String(v.version) === String(version));
    console.log(hit ? `     Version ${version} IS in this list: ${summarize(hit)}` : `     Version ${version} is NOT in this list, so the backend asks for it directly (step 6).`);
  }
}

// 5. Every version in every language (the backend avoids this list; it shows where a version lives).
const all = await call('List versions in all languages', `/v1/content/${key}/versions?pageSize=100&pageIndex=0`, token);
if (all.ok && version) {
  const hit = (all.body?.items ?? []).find((v) => String(v.version) === String(version));
  console.log(hit ? `     Version ${version}: ${summarize(hit)}` : `     Version ${version} is not on the first page of all versions.`);
}

// 6. The version the editor reported, as getVersion() reads it. This is the call that failed.
let direct = null;
if (version) direct = await call(`Get version ${version} (getVersion)`, `/v1/content/${key}/versions/${encodeURIComponent(version)}`, token);

// Interpretation.
const statuses = [item.status, listed.status, all.status, direct?.status].filter(Boolean);
if (statuses.length && statuses.every((s) => s === 403)) {
  findings.push('Every read of this item is 403: the key has no Read access to it. Grant its client ID access in Settings > Set Access Rights (on this page or an ancestor).');
} else if (direct?.status === 403) {
  findings.push(`The item can be read but version ${version} is 403. Check that version's language branch and its access rights, and whether it belongs to this item.`);
} else if (statuses.some((s) => s === 404)) {
  findings.push('Some reads are 404: this key may belong to another CMS instance than the one the editor is on.');
} else if (statuses.every((s) => s >= 200 && s < 300)) {
  findings.push('Every read succeeded with this key. If the panel still fails, the extension is saving a different key from this one.');
}
console.log('\nFindings:');
for (const f of findings) console.log(`  - ${f}`);
