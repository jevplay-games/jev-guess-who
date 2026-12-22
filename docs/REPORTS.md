# Reports, the Jev log and Jagged files

Reports reads what matches already store. It adds no table, column, model call or tracking, and it never changes a match.

## Who can see what

| Scope | Source | Contains | Access |
|---|---|---|---|
| My record | `matches`, newest 500 per page | Matches, turns, Jev log | The session or Discord account that owns the matches |
| World | `results`, newest 2,000 | Player names and per-match summaries | Any session, like the world leaderboard |
| Discord server, channel | The same, limited to the session's verified launch context | The same | Signed in, with a fresh `/play-jev` launch |

Shared scopes return no match, turn, account, server or channel id. A player is named by display name and a keyed code. The code is made for one scope and place, works only as a Reports filter there, and cannot be turned back into an account or match. When one player is selected there is no trend, so their playing days are not shown. Blocked accounts are left out. Practice, casual and fallback matches never reach shared scopes.

## Measures

- **Win rate** is wins divided by finished matches. The interval is a 95% Wilson interval.
- **Jev decisions** are moves with source `jev`. Forced, fallback and local moves are counted apart and never enter confidence, quality or latency.
- **Matched best evidence** compares the chosen option with the options Jev was offered. Hard and Jev use the search win estimate; Easy and Normal use expected information. It is an estimate, not proof of the best move. The shortfall is the gap to the best offered option.
- **Confidence** is how concentrated Jev's answer was. It is not a chance of winning.
- **Latency** is the whole decision as the server timed it, retries included. My record gives percentiles. Shared scopes give means weighted by decisions, because percentiles of summaries cannot be combined.
- **Trend** is by UTC day, or by UTC week once a selection spans more than 60 days. A gap means the measure was not recorded.

A value that was not stored reads "Not recorded" or a dash, never zero.

## Jev log

`GET /api/reports/matches/:id/log` rebuilds each opponent turn from the stored events. It uses only the answers known at that turn. The question text is shown only when a request rebuilt from the stored turn has the same SHA-256 as the one that was sent. Turns stored before a field existed list it under "Not recorded". From this version, a decision also stores `providerChoice`, Jev's raw pick, which older turns lack. It matters only when options tie for the top probability; otherwise the pick is known.

## Jagged files

`POST /api/reports/matches/:id/evidence` with `{turn, expectedActionId, reason}` returns a file for the player to read and download. It needs the owner, a CSRF token, a finished match, a turn that Jev chose, and a different legal move. Nothing is stored or sent.

The server builds the file from named fields only (`evidenceOf` in `server/reports.js`):

- game, difficulty, and rules, roster, prompt, policy and model versions
- the position Jev was given, its earlier questions and answers, the options in order with their measures and probabilities, and legal moves it was not offered
- the question text and fingerprint, Jev's choice, the move played, ties, confidence, comparison with the offered options
- timing, and each request's status, time, error code and token counts
- the answer, how the match ended, the player's better move and reason, and what was not recorded

It holds no match, account, session, server, channel or request id, no name, seed, commitment, secret pair, key, date or raw provider reply. Before replying, the server also checks the finished text against the private values of that match and refuses if any appears. Emails, links, mentions, long numbers, key-like strings and the player's own display name are cut from the reason, and the page says how many parts were cut.

## Changing scope

Changing scope or a filter clears every section at once, a refused scope leaves no earlier rows behind, and a late answer to an earlier request is dropped. The leaderboard does the same.
