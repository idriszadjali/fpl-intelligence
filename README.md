# fpl-intelligence

Built files for the FPL Intelligence web app, served with GitHub Pages.

`absences.json` says why Premier League regulars missed recent matches. It is updated once a day by a scheduled task:

1. `NODE_USE_ENV_PROXY=1 node tools/absences.mjs` logs FPL's injury flags, settles absences they explain, and lists the rest to look up.
2. Each listed player is looked up in the news. Answers go in a JSON file: `[{"id":366,"round":17,"reason":"illness","note":"short reason","source":"https://..."}]`.
   - Reasons: `illness`, `injury`, `suspension`, `personal` (not counted against his start chance), `rested`, `dropped`, `discipline`, `tactical` (counted), `unknown`.
   - Add `"recovered": false` if he is reported as still a doubt.
   - Use `unknown` unless a source says why he missed that match. Never guess.
3. `NODE_USE_ENV_PROXY=1 node tools/absences.mjs save answers.json`, then commit `absences.json` and `tools/flag-log.json` to `main`.
