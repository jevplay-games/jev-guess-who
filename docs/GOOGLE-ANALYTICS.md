# Google Analytics

The live site counts visits and games with Google Analytics 4, loaded through Google Tag Manager. This is separate from the match analytics in [ANALYTICS.md](ANALYTICS.md), which stay in this application.

| | |
|---|---|
| Container | `GTM-PK3C7KPB`, shared by jevplay.games and its games. The only place it is set here is `CONTAINER_ID` in `public/site-tags.js` |
| GA4 stream | `G-19T2RGVVGZ`, set in the container |
| Runs on | `guess-who.jevplay.games` only. Localhost, other hostnames and the Discord Activity (`frame_id` in the address) load nothing. Change the hostname in `site-tags.js` when the site moves |
| Host policy | `server/app.js` adds the Google hosts to the Content-Security-Policy of pages, except pages opened with `frame_id` and API answers |

## Privacy

- Consent defaults are set before the container loads. Advertising signals are denied everywhere. `analytics_storage` is denied in the 27 EU states, Iceland, Liechtenstein, Norway, the UK and Switzerland, and granted elsewhere. There is no consent banner.
- The page address is reported as origin, path and `utm_*` parameters. Launch links carry a one-time token in the fragment, so nothing else is kept. The referrer is reduced to its origin, or to origin and path when it is this site.
- Never send names, Discord or community IDs, match or session IDs, characters, questions, prompts or tokens. Push events only through `public/track.js`.
- There is no `<noscript>` frame: the game needs JavaScript, and the frame would skip the hostname, Discord and address rules.

## Events

Every push sets every parameter key, `undefined` where unused, because data layer values persist between pushes. `game_name` is always `guess-who`, the hostname label the shared container uses, not the newer title Noul Who.

| Event | When | Parameters |
|---|---|---|
| `page_view` | Page load, sent once by the Google tag | |
| `game_start` | The player's first question or guess is confirmed. Opening the page starts a match by itself, so that is not counted | `game_name`, `opponent`, `difficulty`, `ranked` |
| `game_finish` | A started match ends | the same, and `result` |
| `login` | Discord sign-in completed after the player pressed Sign in with Discord in this tab | `game_name`, `method` = `Discord` |
| `select_content` | A report section comes into view: Reports is opened, another tab is chosen, or a match log or player is opened | `game_name`, `content_type` = `report`, `content_id` = `overview`, `players`, `matches`, `log`, `game`, `analytics` or `leaderboard` |
| `export_data` | A file is handed to the browser | `game_name`, `export_format` = `json` or `csv` |

`opponent` is `jev` for casual and ranked matches and `local` for practice. `difficulty` is `easy`, `normal`, `hard` or `jev`. `ranked` is a boolean. `result` is `win`, `loss`, `resigned` or `expired`, from the player's side; this game has no draw.

A match is only a baseline when a page first sees it, so a reload repeats neither event. A match resumed after a reload reports its finish only. Not counted: a match left or resigned before the first question or guess, and a match that ended while no page was watching. The same match open in two tabs can report from each.

`tests/site-tags.test.mjs` covers the loader, the policy and the events without contacting Google.

## Live deployment and rollback

The live Worker is `jev-guess-who`, on the custom domain `guess-who.jevplay.games`. The committed `wrangler.jsonc` describes the planned rename: its Worker `jev-noul-who` and domain `noul-who.jevplay.games` do not exist yet, so do not deploy it unchanged. Use an uncommitted config with the live name, domain, variables and bindings.

The version before Google Analytics is `5356522d-0443-493d-89bc-015949977528` (built from `36acea1`). To go back:

```sh
npx wrangler rollback 5356522d-0443-493d-89bc-015949977528 --name jev-guess-who
```

To stop only the analytics, remove the `site-tags.js` line from `public/index.html` and deploy.
