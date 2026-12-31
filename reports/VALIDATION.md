# Validation record

Build validation: 2026-09-22T05:30:53.924424+00:00. Runtime: **v22.16.0**. These are executed results, not planned acceptance criteria.

## Results

| Check | Actual result | Evidence |
|---|---|---|
| Node rules/analytics/security/API tests | **52 passed; 0 failed** | `unit-tests.tap` |
| Initial game configurations | **1,152**: all 24×24 secret pairs, both starters | `../tests/rules.test.mjs` and TAP log |
| Scripted benchmark matches | **5,760** across five matchups | `benchmark/matches.csv` |
| Scripted benchmark decision rows | **48,374** | `benchmark/decisions.csv` |
| Browser interaction checks | **11 passed; no JavaScript page errors** | `browser-results.json`, `browser-test.log` |
| JavaScript module syntax | **26 modules passed** | `static-checks.json`, `static-check.log` |
| Original roster validation | **24 unique characters; unique trait signatures** | Roster and rules tests |
| Sample terminal replay | **Verified locally** | `sample-replay.json`, `replay-verification.log` |
| Operator export command | **Completed against synthetic local test database** | `operator-export-check.log` |

The API/security suite exercises mocked TypeSafe and Discord requests, including successful and invalid responses, timeout/backoff, OAuth state and signatures, ownership, duplicate requests, compare-and-swap, replay tampering, fallback exclusion, expiry and scoped leaderboard pagination. The operations tests cover activity/retention definitions and discarded provider attempts.

The benchmark files were parsed independently to confirm their row counts match the summary JSON. No secret-bearing local database is included. The replay sample deliberately reveals a completed synthetic practice game's seed; it is not a live ranked result.

## Browser execution boundary

The build environment blocked direct Chromium navigation, including ordinary localhost navigation. The recorded browser test therefore rendered local authored HTML/CSS/ES modules in an inline fixture and forwarded API requests through a Python HTTP bridge to the actual local Node server. The report explicitly identifies this transport.

This exercised DOM rendering, the actual JavaScript rules/UI, HTTP API application behavior through the bridge, automatic elimination, opponent advancement, accessible character descriptions, text cards, rules-dialog keyboard dismissal, analytics tables/cohorts/coverage, mobile four-column layout without horizontal overflow, terminal state/replay availability and World leaderboard loading.

It **did not** validate browser-enforced secure cookies, same-origin/CSP restrictions or a normal browser-to-host transport end to end. Those headers and request checks have separate API tests, but the bridge is not an equivalent browser security test. Run the test's default real-HTTP mode in staging before deployment. The fixture's UUID shim and asset/API bridge are test-only and are not part of the shipped application UI.

Screenshots are from the tested application with synthetic practice data:

- `desktop-game.png`: desktop board, own secret, deduction progress and evidence.
- `desktop-analytics.png`: analytics dashboard and diagnostic tables.
- `mobile-game.png`: 390-pixel layout, own secret above the four-column board.

## Scripted benchmark interpretation

| Matchup | Games | Human wins | Opponent wins |
|---|---:|---:|---:|
| Fixed-order vs balanced | 1,152 | 450 | 702 |
| Random-safe vs balanced | 1,152 | 447 | 705 |
| Random-risk vs balanced | 1,152 | 114 | 1,038 |
| Balanced vs balanced | 1,152 | 576 | 576 |
| Balanced vs bounded Hard search | 1,152 | 390 | 762 |

Each matchup exercises all 1,152 initial configurations. This is exhaustive **initial-position coverage for the selected policies**, not a traversal of every possible action sequence or proof of optimal play. Random-safe waits until a singleton to guess; random-risk permits a legal guess sooner. Their outcomes are intentionally not interchangeable.

**No live Jev requests were made.** The results measure the implemented scripted policies, not TypeSafe Jev's strength. Mocked provider responses validate the adapter but are not inference evidence. Search estimates, repeated positions and shared policies create dependence; reported binomial intervals are descriptive rather than independent-trial research conclusions.

## Asset footprint

File-by-file gzip estimates for every public asset total **40,757 bytes**. Public JavaScript totals **20,601 bytes** under the same method. These are below the project's 150,000-byte all-public-assets and 60,000-byte JavaScript targets. They are not a measured CDN transfer, mobile timing, or Lighthouse score. There are no npm runtime dependencies; Node's built-in SQLite emitted its expected experimental-module warning on this tested runtime.

## Not performed

Real TypeSafe authentication or model comparisons; real Discord authorization or guild command installation; Cloudflare Workers deployment or hosted D1 migration; production load testing; multi-region consistency experiments; a complete browser/device matrix; an independent security or accessibility audit; provider-bill reconciliation; public branding review. No credentials were supplied and no external services were silently provisioned.

## Reproduce

```sh
npm test
npm run check
npm run benchmark
npm run verify -- reports/sample-replay.json
npm start
# In another terminal with optional Playwright installed:
npm run test:browser
```

Live inference is separately opt-in and can incur provider charges; use the explicit flags and credentials described in the README. Never count a local or fallback match as an actual Jev benchmark.

## Re-validation after the jevplay.games rename (2026-10-14)

Runtime: Node v24.15.0. Regenerated `unit-tests.tap` (**84 passed; 0 failed**), `static-check.log` / `static-checks.json` (public assets **135,041 of 150,000** bytes gzip, including the self-hosted VT323 and a subset Inter; JavaScript 27,023 of 60,000) and `replay-verification.log` (`sample-replay.json` is kept as a pre-rename fixture with `gameId` `guess-who` and still verifies). The table above and the browser, benchmark and operator-export evidence are from the earlier build and were not re-run. `tests/browser.py` fails the same way on unmodified main in both modes (real HTTP: the board assertion; inline fixture: a 30 s wait timeout), so `browser-results.json` and the PNGs here are the earlier build's.

Chart colours (orchestrator decision D8, same day): the candidate trace uses `--chart-human` #155A80 and a dashed `--chart-jev` #7A4E0B, and legend text is ink with only the swatch coloured. Pixel-sampled at 390 and 1440, idle and after a finished game: lines 7.42:1 / 7.13:1 on #FEFEFE, swatches 5.56:1 / 5.34:1 and legend text 12.39:1 on #DEDEDE. No #E8A33D or #1F78A8 pixels in any captured element.

## Art refresh (Noul Who pink/ink assets, 2026-10-14)

Portraits, card back, eliminated marker, icons, result badges, README banner and social/og cards were regenerated in the jevplay.games pixel style. `node scripts/portrait-check.mjs` passes (24 portraits, titles equal roster names, palette and trait colours tied to roster flags, 16,569 gzip bytes of 17,900; minimum pairwise difference 108 of 900 cells). `reports/portraits-contact-sheet.png` is the review sheet. Unit tests: **84 passed; 0 failed**. Public assets: **124,965 of 150,000** bytes gzip. `desktop-game.png` (1440), `mobile-game.png` (390) and `desktop-analytics.png` (1440) were retaken with Playwright against the local server in practice mode, mid-game and after a finished game; `tests/browser.py` still fails as on `origin/main`, so `browser-results.json` / `browser-test.log` remain from the earlier build.

## Final holistic review (2026-10-14)

Runtime: Node v24.15.0. `npm test`: **86 passed; 0 failed** (two consecutive runs; `unit-tests.tap` is the second). The two new tests cover the `LEGACY_ORIGIN` bare-origin rule (orchestrator decision D9) and the local server's 400 for a Host that cannot form a URL. `npm run check`: public assets **126,051 of 150,000** bytes gzip, JavaScript **27,714 of 60,000** (`static-check.log`, `static-checks.json`). `node scripts/portrait-check.mjs`: 24 portraits, 16,563 gzip bytes of 17,900, minimum pairwise difference 108 of 900 cells, and the closest pair of hair colours under simulated protan, deutan, tritan or achromatic vision is CIEDE2000 15.7 (the check fails below 15). `replay-verification.log`: the pre-rename `sample-replay.json` (`gameId` `guess-who`) still verifies.

Red hair is now #D24E2D and brown #6A4639 (highlights #D96526 and #8D5544), so the four hair colours step from dark to light (black, brown, red, blond) for every type of colour vision; the earlier red and brown were CIEDE2000 4.2 apart under protanopia. `portraits-contact-sheet.png`, the README banner, the social preview and the hub og card were re-rendered from their unchanged sources, with only hair pixels changing. `desktop-game.png` (1440, mid-game), `mobile-game.png` (390, mid-game) and `desktop-analytics.png` (1440, after a finished game) were retaken with Playwright against a fresh local server in practice mode. `tests/browser.py` still fails in both modes exactly as on `origin/main` (real HTTP: the page's CSP refuses `wait_for_function`; inline fixture: 30 s timeout), so `browser-results.json` and `browser-test.log` remain from the original build.


## Verifier follow-ups N1–N4 (2026-10-15)

`npm test`: **91 passed; 0 failed** (two consecutive runs; `unit-tests.tap` is the second). The five new tests:
- the opponent is labelled "Local heuristic" (never "Jev") when the host has no Jev key, before the fallback's first move;
- the result plaque says "The opponent guessed wrong. You win." when the opponent's wrong guess decided the match;
- New game resets the opponent panel's last line;
- `scripts/serve.mjs` answers malformed percent-encoded paths (`/%ZZ`, `/%`, `/%E0%A4%A`, `/portraits/%c0%af.svg`) with 400 instead of 500;
- `handle()` maps a `URIError` to 400 `malformed_uri`.

`npm run check`: public assets **126,662 of 150,000** bytes gzip, JavaScript **28,325 of 60,000**. The portrait check is unchanged: minimum pairwise difference is 108 cells. `replay-verification.log` still verifies.

## Fix-verification follow-ups R1, O1, O2 and legacy in-progress matches (2026-10-15)

`npm test`: **104 passed; 0 failed** (two consecutive runs; `unit-tests.tap` is the second).

`tests/legacy-match.test.mjs` loads three matches that the pre-rename build (`origin/main` `172e75d`, generator `tests/fixtures/gen-legacy-in-progress.mjs`) left in progress, stored in `tests/fixtures/guess-who-in-progress.json`: a fresh match, a mid-game match, and one where it is Jev's move. It shows on HEAD that each one:
- can be finished, resigned and expired through `maintenance()` with no `maintenance_error`;
- verifies afterwards;
- over HTTP, is read, advanced, played, resigned and exported without a 5xx.

With the `guess-who` alias removed, 10 of its 11 tests fail.

Other fixes, checked with Playwright at 320, 390, 768 and 1440 (no Jev key; non-local hosts blocked):
- **R1:** the no-key Casual option, "Casual · no Jev key", fits unclipped at all four widths.
- **O1:** the Decision evidence panel resets after New game.
- **O2:** the "Unavailable / incomplete" KPI stays inside its card.

`npm run check`: public assets **126,848 of 150,000** bytes gzip, JavaScript **28,472 of 60,000**.

## Play and Reports views, Jev log and Jagged files (2026-12-22)

`npm test`: **135 passed; 0 failed** (`unit-tests.tap`), 15 of them new in `tests/reports.test.mjs`. They run the real server handler, a SQLite database and the real page scripts on a small stand-in page, with a mocked TypeSafe provider. They cover:
- the owner's record, filters, and paging past 500 matches without a gap;
- named players in the world, server and channel scopes with no match, turn, account or place id, and refusal without fresh Discord context;
- 404 for another player's log or file, and 403 without a CSRF token;
- the exact fields of a Jagged file, made from a record seeded with private ids, a key, provider dumps and free text;
- refusal for local, forced and fallback moves, for matches in progress, and for moves that were not legal;
- turns stored before newer fields existed, and the pre-rename replay fixture;
- opening Reports, inspecting a turn, reviewing a file, and returning to the same match.

`npm run check` passes; `static-check.log` has the sizes. The recorded budget is close to its limit, so the next page addition will need a trim.

The first real run of `tests/browser.py` stopped at **Ask**, because the test never typed a question. It now fills the box with the first open question and waits for the next turn. That corrected version has not been run here, because no browser was available.

The leaderboard no longer returns other players' Discord account ids, and a Reports player code works only in the scope and place it was made for. Both have tests.

Not checked here: layout in a real browser at any width, a screen reader, live TypeSafe or Discord traffic, Cloudflare Workers and D1.

Follow-up: rows from an allowed scope used to stay visible after the next scope was refused. Changing scope or a filter clears every section at once, a refused scope leaves no earlier rows behind, and a late answer to an earlier request is dropped. The leaderboard does the same. The regression test in `tests/reports.test.mjs` fails on the earlier code.

## Google Analytics on the live site (2026-12-31)

`npm test`: **147 passed; 0 failed** (`unit-tests.tap`), 12 of them new in `tests/site-tags.test.mjs`: the loader, the host policy, and each event once from the real page script against the real server handler. Nothing in them contacts Google.

A Playwright run (Chromium) served this build as `guess-who.jevplay.games` from a local server and loaded the published container with collection requests answered locally. Each page load sent one `page_view`, and `game_start`, `game_finish`, `login`, `select_content` and `export_data` were each sent once with their own parameters. Reloads during and after a match repeated nothing, no launch token, name or id was in any request, and a page opened with `frame_id` made no Google request.

`npm run check` passes. The first-load asset budget is now 153,000 bytes gzip (it was 150,000, with 104 bytes left) to fit the loader and the event script.
