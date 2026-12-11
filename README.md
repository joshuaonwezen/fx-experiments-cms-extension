# Feature Experimentation

Serve the CMS variations of a page through Feature Experimentation (FX) without leaving the editor, in one of two ways:

- **Run experiment:** an A/B test. Pick the variations, a metric and who takes part, start the test, watch the results in the panel, and end it by serving the winner from FX or publishing it as the page.
- **Run personalization:** each audience always gets the variation you pick for it. Nothing is measured.

Documentation: [walkthrough](https://opti.joshuaonwezen.dev/demo/cms-ui-extensions#fx-experiments) and [how the site side works](https://opti.joshuaonwezen.dev/demo/feature-experimentation).

## What editors get

### Feature Experimentation sidebar (per page)
- Lists the page's CMS variations and shows which one is open.
- **Refresh** reads everything again from FX, the CMS and the site's datafile, past the backend's caches: the page's status, and the audience and event lists the pickers loaded (otherwise read once per editor session). Retry, saving the settings and the results' **Refresh** do the same, so an audience, event or variation just made in FX or the CMS shows up without reloading the editor.
- A page without a link offers **Run experiment** or **Run personalization**. A page has one or the other; unlink to switch.
- **Run experiment** asks for three things: the variations, at least one metric (FX refuses an A/B rule without one), and who takes part (audiences by name, traffic %). It then creates:
  - **the flag**, with the `cms_flag` and `cms_key` variables set as defaults, so a variation added later in FX inherits them. Flag key and name are suggested and sit under *Advanced*;
  - **a content target**: `cms_key` names the open page by content key and language (`key:locale`), so the test follows the page to every URL it has and a renamed URL can't drop it;
  - **one FX variation per CMS variation**, plus `control` for the original page;
  - **an A/B rule** with an even split, the traffic %, audiences and metrics. It can start straight away.
- **Readiness checklist** before starting: the page and every variation in the test are published and a metric is set (Start is refused otherwise), the flag targets this page by content key (a linked flag that doesn't gets a one-click **Target this page**), nothing else in FX changes the page (other experiments and targeted deliveries), and no variations from another tool are on the page.
- **Once the test is linked:**
  - Start and pause. After starting, the panel checks the site's datafile until the test is live.
  - **Results in the panel:** visitors, conversion rate and lift per variation for the primary metric, with significant lifts marked and a significant winner named. **Full results in FX** links to FX's own results page.
  - The variations, one row each: traffic share, whether the CMS has it published, **Preview** links on the live site, **Remove** per variation, and **Add to experiment** for new CMS variations. Adding keeps a custom split's proportions. On a running test both ask first.
  - Edit traffic, audiences and metrics (the first is primary; new events can be created inline).
- **End experiment** shows the results and preselects a significant winner. Pick the winner (or no winner), then either:
  - **serve it to everyone from FX:** pauses the A/B rule and adds a targeted delivery of the winner, or
  - **make it the page in the CMS:** publishes a new version of the page with the winner's content. An approval workflow is respected; the step resumes once the version is approved.

  Afterwards it can **delete the test's variations** from the CMS (only when an admin has turned that on, after a typed confirmation, and never a variation another live rule still serves) and **archive the flag**.
- **Run personalization** asks for rows of "these audiences get this variation". It creates the same flag and content target, and **one targeted delivery per row**, serving that variation to everyone in the row's audiences:
  - FX checks the rows top to bottom and a visitor gets the first one they match. Everyone else gets the original page.
  - Each variation gets one row, with one or more audiences (a visitor in any of them matches).
  - Once linked, the panel turns rows on and off (one or all), reorders them, changes a row's audiences, adds and removes rows, and links to a **Preview** of each live row. The same readiness checklist applies, without the metric.
  - A personalization has no metrics and no results. The audiences are the FX project's audiences.
  - The rows are read from the flag's ruleset, so a targeted delivery added or changed in FX shows up in the panel.
- **Link existing flag** adopts a flag from the project's CMS flags. **Unlink** removes the link only; nothing changes in FX.

### Experiments view
Every linked experiment and personalization on the CMS instance: status (including ended tests and their winner), the split or the personalization's rows, primary metric, start and pause (or turn on and off), links to the results and the flag, clean-up of links whose flag is gone, and the CMS flags in FX that no page links to. Its **Refresh** reads past the backend's caches too.

## Setup

1. Install the app on the CMS instance (see [Deploy](#deploy)). The app is CMS-scoped, so each CMS instance gets its own install.
2. Fill in the settings. On an instance with none, the **Feature Experimentation** panel and the **Experiments** view show a setup form, and what it saves applies to that instance only. The App Directory's settings page works too, but it reaches only one install per OCP account, so set up any other instance from the CMS. To change the settings later, use **Settings** in the Experiments view; it asks for the saved FX token or CMS client secret. Nothing about the site is configured: the site follows the convention in [What your site needs](#what-your-site-needs).
3. Open a page that has variations. The **Feature Experimentation** panel is on the editor's right-hand rail, and **Experiments** is under Extensions in the navigation rail.

| Setting | Required | Where to find it | Used for |
|---|---|---|---|
| Personal access token | Yes | FX: Profile > API Access > Generate new token | Creating and changing flags, rules and events, and reading results. Needs write access to the project's flags and events. |
| Site SDK key | Yes | FX: Settings > Environments | The key your site decides with. The project and environment are read from its datafile, so experiments land where the site looks. Also used to check that a test is live and to show audiences by name. |
| CMS client ID and secret | Yes | CMS: Settings > API Keys | Reading the open item's versions to find its variations. Ending a test publishes and deletes content, so give the key content write access. |
| Let "End experiment" delete CMS variations | No (off) | The setup form or this app's settings | Lets the end-of-test step delete the test's variations. Deleting is permanent. |

Using the extension on another CMS instance: [reuse](https://opti.joshuaonwezen.dev/demo/cms-ui-extensions#reuse). Something not working: [troubleshooting](https://opti.joshuaonwezen.dev/demo/cms-ui-extensions#troubleshooting).

## What your site needs

The extension works with any site that serves CMS variations by FX decision this way. The full contract, with the content-target syntax and a sample matcher, is in [docs/site-contract.md](docs/site-contract.md).

- **Decide with the SDK key saved in the settings**, for a visitor ID that stays the same across requests.
- **Apply a decision to CMS content only when** it is enabled, its variation key isn't `off`, its boolean `cms_flag` variable is `true`, and its string `cms_key` variable names the page the request resolves to: comma-separated `key[:locale]` entries. A flag without `cms_key` applies nowhere.
- **The CMS variation name is the FX variation key**, exactly. Fetch the page from Optimizely Graph with the decided key as a variation filter and the original page as fallback.
- **`control` serves the original page** and must still record an impression, or the baseline counts zero visitors.
- **Reserved names:** `off`, `on` and `control` as variation names; the flag key `wx` and variation names starting `wx_` (kept for Web Experimentation). If the site puts decisions in the URL as `__v_<flag>--<variation>` path segments, no flag or variation key may contain `--`.
- **Fire the impression where the variation renders**, and track the metrics with the same event keys as the FX project.
- **Apply targeted deliveries like A/B rules.** A personalization is made of targeted deliveries, and ending a test from FX serves the winner through one on the same flag.
- **Optional preview URL:** `{path}/__v_{flag}--{variation}` shows one variation on the live site. The panel shows Preview links only while the test or the personalization row is live.

A site with different variable or variation names changes `DEFAULT_PROFILE` in `src/shared/profile.ts` and redeploys the app; it is not a setting.

## Limits

These come from the CMS UI extensions platform (beta, SDK 1.1.0) and the CMS API:

- **The editor's own Variations menu can't be extended.** Extensions get a sidebar, a view or a property editor.
- **The extension context is only `{key, version, locale, publicUrl}`.** The backend maps the version to its variation through the CMS REST API. There is no editor identity, so changes are logged without a user name.
- **The CMS API can't create variations.** Create them in the editor's Variations menu, then add them to the test here.
- **The CMS API can't delete a published version.** Ending a test deletes a variation's other versions; a published one the CMS keeps is listed with the reason, and is no longer served.
- **Extensions get no CMS token.** The app stores its own CMS API client in its settings.
- **One FX project and environment per install**, the ones the saved SDK key belongs to.
- **One mode per page.** FX checks a flag's A/B rule before its targeted deliveries, so a running test would take a personalization's visitors first. A page is linked as an experiment or as a personalization, and a personalization won't turn on while an A/B rule runs on its flag.
- **FX refuses to delete a rule that is on.** Removing a personalization row turns it off first.
- **The App Directory shows one settings form per app per OCP account**, while each CMS instance has its own install. The setup form in the CMS fills that gap: OCP runs its call under the install of the CMS the editor is in.
- **Preview links come from the page's public URL**, so the CMS application's host must be the site's address.
- **Audiences come from the site's datafile**, and FX lists an audience there only while a running rule in that environment uses it. A new audience, or one used only by paused or draft rules, can't be picked until a rule that uses it runs; **Refresh** then shows it. FX's CDN can take up to two minutes to serve a new datafile.
- **The CMS and FX APIs rate-limit.** The CMS token endpoint answered 429 when every call fetched its own token, so one token is shared across the install (secrets store), reads are cached for 20 seconds (`readCache.ts`, cleared by any write) and the site's datafile for 30 (`datafile.ts`), **Refresh** clears both (read-only actions only), a 429 is retried twice and then reported, and the going-live check polls only the site's datafile.
- **Extensions can't open new tabs.** The CMS loads extensions in a sandboxed frame without `allow-popups`, so **Open flag in FX**, **Full results in FX**, **Preview** and the view's **Results** and **Flag** are real links that copy themselves on a plain click and say so; right-click › Open link in new tab opens them. Once the CMS allows popups, a plain click opens them.

## Security

- Every action's parameters are checked against allow-lists in `src/backend/lib/validate.ts` before any FX or CMS call, because they end up in API URL paths and JSON Patch pointers. Keys read back from storage are checked again.
- Every change the backend makes is written to the app's logs as an `audit` line (`ocp app logs`), without a user name since the platform doesn't provide one.
- Deleting CMS content is off until an admin turns it on, needs a typed confirmation, and the backend re-computes the list it is asked to delete and refuses if it differs from the one the editor confirmed.
- Secrets (the FX token and the CMS client secret) are stored in the app's secret settings fields and never sent to the browser.
- The setup form in the CMS is open only while the install has no secret saved. After that, a change needs one of the saved secrets. Either way, the CMS API client must belong to the install's CMS instance (the token's `instanceId` against the install's scope), on the App Directory form too.

## Develop

```bash
yarn install
yarn validate      # lint + typecheck + unit tests + build + ocp-app-sdk validate
ocp dev            # sidebar + view in a simulated CMS host, calling the local backend
```

The live suites in `tests/live/` call the real FX and CMS APIs in the `production` environment. They create throwaway flags (`cms_ext_smoke_*`, `cms_ext_e2e_*`) that are moved onto a content key no CMS item has before they start, and archive them afterwards, and never publish or delete CMS content. The end-to-end and personalization suites read one page's variations: name it with `FX_LIVE_CONTENT_KEY` and list its published variations in `FX_LIVE_VARIATIONS` (four for the end-to-end suite, three for personalization, which also needs two audiences in the project). They are skipped without them.

```bash
FX_LIVE=1 OPTIMIZELY_FX_API_TOKEN=<fx-token> OPTIMIZELY_FX_PROJECT_ID=<project-id> FX_LIVE_SDK_KEY=<sdk-key> \
OPTIMIZELY_CMS_CLIENT_ID=<client-id> OPTIMIZELY_CMS_CLIENT_SECRET=<client-secret> \
FX_LIVE_CONTENT_KEY=<content-key> FX_LIVE_VARIATIONS=<a>,<b>,<c>,<d> yarn vitest run tests/live
```

`FX_LIVE_AUDIENCE_IDS=<id>,<id>` optionally adds audiences to the smoke test's rule.

## Deploy

With the OCP CLI (run it as `npx -p @optimizely/ocp-cli-v2 ocp ...` if it isn't installed):

```bash
npx -p @optimizely/ocp-cli-v2 ocp app register      # once
ocp app prepare --bump-dev-version --publish
ocp directory install fx_cms_experiments@<version> --scope <cms-instance-uuid>
```

Publishing a new dev version moves existing installs onto it.

## Layout

| Path | What |
|---|---|
| `src/backend/functions/CmsUiExtension.ts` | Action router, using the `{action, params}` → `{ok, result}` envelope; validates params and logs changes |
| `src/backend/lib/validate.ts` | One parser per action: allow-lists for every parameter |
| `src/backend/lib/experiments.ts` | The actions: create, sync/remove variations, metrics, traffic, audiences, target, start/pause, end, delete, archive, link, list |
| `src/backend/lib/personalization.ts` | The personalization actions: create, add/remove a row, turn on/off, audiences, order |
| `src/backend/lib/deliveries.ts` | A flag's targeted deliveries as personalization rows: summary, rule keys and names, ordering |
| `src/backend/lib/readCache.ts` | The 20-second read cache shared by the FX and CMS clients, cleared by any write and by **Refresh** |
| `src/backend/lib/datafile.ts` | The site's datafile: live CMS rules (with per-variation variables), live check, audiences |
| `src/backend/lib/fx.ts` | Flags API v1 and v2 events client |
| `src/backend/lib/results.ts` | Results summary: primary metric, lift, leader |
| `src/backend/lib/cms.ts` | CMS token, per-locale version listing, drafts, publish, delete |
| `src/backend/lib/links.ts` | Content → flag/rule links (and how a test ended) in the OCP KV store, one hash per install |
| `src/backend/lib/setup.ts` | The settings checks (FX, the datafile, the CMS client and its instance) and the in-CMS setup form's read and save |
| `src/backend/lifecycle/Lifecycle.ts` | The App Directory settings form, through the same checks |
| `src/shared/profile.ts` | The site convention (`DEFAULT_PROFILE`) |
| `src/shared/` | The UI ↔ backend contract, content targets (`target.ts`, mirrors the site's matcher), key rules, traffic splits and the readiness checklist |
| `src/cms-ui-extensions/fx/` | `FxExperiment.sidebar.tsx`, `FxExperiments.view.tsx` and their panels |
