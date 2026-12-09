# TimeKeeper

TimeKeeper is a static browser app for project time tracking, planning, workouts, finances, wealth tracking, backups, and Strava-fed recovery/exertion data.

The deployed entrypoints remain:

- `index.html`
- `style.css`

TimeKeeper saves its profile in IndexedDB and stores time records in compressed batches. It upgrades older browser profiles on startup. The import and export JSON format is unchanged. No bundler or framework is required.

The Dashboard includes an App Health panel that summarizes local data, backup/snapshot state, Strava feed freshness, desktop blocker status, and offline app cache status. It can also repair common local-data integrity problems such as duplicate IDs, orphaned entries, invalid focus values, and broken stopped-entry durations.

On mobile, **Today** is the short whole-life overview: one card each for the current or next timer, today's work target, workout progress, and Company. At most one important exception appears above those cards, such as a stale timer, a company decision, a ready company result, a missed workout target, a budget overrun, or a backup conflict. The underlying detail remains in the existing Timer, Projects, Workouts, Company, Finances, and Backup screens.

## Customer outreach

The **Outreach** tab replaces the Company workspace at the existing `#company` route. It shows customer needs, concrete next steps, plans, active conversations and verified results from the independent Henrik Outreach skill. Its weekday runs are at 09:30 and 15:00 Europe/Berlin. Customer email remains draft-only; eligible LinkedIn messages and fixed-recipient self-alerts use the skill's explicit standing authorization.

Existing private connection settings are reused. Use **Outreach > Connection** with a fine-grained GitHub token limited to Contents read/write on `Henrik-KM/timekeeper-private-context` when connecting a new device. The private `outreach/` namespace contains bounded summaries, metadata, commands and receipts. Raw correspondence stays on the desktop. Tokens and cached outreach state stay separate from `timekeeperDataPro` exports and backups.

Controls can pause/resume, take over or release a LinkedIn relationship, snooze, suppress, reopen a parked follow-up or mark work handled. They stay queued until the desktop validates and acknowledges them. Personal LinkedIn messages protect the person across threads; release requires explicit control and fresh history. The skill owns its limits and send guards.

GitHub Pages uses `.github/workflows/pages.yml`. Deployments finish before the next queued release begins, so frequent usage-feed commits cannot cancel a waiting deployment. A five-minute scheduled check also publishes feed commits marked `[skip ci]`; GitHub may delay scheduled runs. No build framework is required.

The Entries view supports project, search, and custom date-range filters; stopped entries can be edited, split, or duplicated after the fact, and exported visible CSVs use the currently filtered rows. A grouped summary CSV is also available for client/project billing checks.

## Workspace layout

```text
TimeKeeper/
|- index.html
|- style.css
|- src/
|  |- main.mjs
|  |- shared/
|  |- features/
|  `- styles/
|- scripts/
|- tests/
|- assets/
`- archive/legacy/
```

## Development

Install dependencies:

```bash
npm install
```

Available commands:

```bash
npm run lint
npm run format
npm run format:check
npm run typecheck
npm run test:smoke
npm run check
```

## Safety gates

Use this sequence for structural refactors:

1. `node --check src/main.mjs`
2. `npm run lint`
3. `npm run format:check`
4. `npm run typecheck`
5. `npm run test:smoke`
6. Manual browser spot-check with persisted data loaded

The Playwright smoke suite currently covers:

- boot with saved data present
- section navigation
- project create/edit/delete
- timer and manual entry flows
- import/export
- workout logging
- finance and wealth rendering
- Strava fallback rendering
- backup/auto-sync unsupported state handling

## Focus Model

Timer focus is stored as a multiplier on each entry:

- `200%`: you plus two or more agents
- `150%`: you plus one agent
- `100%`: you actively focused on the project
- `50%`: an agent working without your active focus
- `25%`: an agent running while you are half-engaged or not monitoring it

New timers default to `100%`; focus is explicit and does not automatically decrease when multiple timers are running.

Manual entries can also carry focus. If start/end times are supplied, TimeKeeper stores the wall-clock range and multiplies it by the selected focus percentage to calculate effective tracked time.

The timer page shows pinned and recent project/description/focus combinations as quick-start chips so repeated work can be restarted with one click. Use `Pin Timer` to save the currently selected project, description, and focus as a persistent preset.

Running timers warn when they look forgotten, including timers that started before today or have been active for four or more wall-clock hours.

The external focus blocker is toggled through `http://127.0.0.1:8766/focus/start` and `/focus/stop` when total paid focus crosses 50%. The app includes the paid focus percentage plus a `blockedSites` query parameter containing the app-configured blocked domains.

### Enforcing Website Blocks

Browser JavaScript cannot block other tabs or OS traffic by itself. TimeKeeper sends focus webhooks, and the local helper enforces them by editing the OS hosts file.

On Windows:

1. Open PowerShell as Administrator.
2. For a one-off session, run `npm run focus:blocker` from this repo and keep that terminal open.
3. To verify the desktop can actually edit and restore the hosts file, run `npm run focus:blocker:self-test` from the Administrator shell. This temporarily writes a harmless managed block, removes it, restores the original hosts file, and reports JSON.
4. For normal desktop use, run `npm run focus:blocker:install` once from the Administrator shell. This installs a `TimeKeeper Focus Blocker` scheduled task that starts at Windows logon with elevated hosts-file access.
5. Start a paid timer above 50% focus. The helper adds a marked TimeKeeper block to the hosts file and flushes DNS.
6. Stop paid focus to remove the marked block.
7. To remove the background helper, run `npm run focus:blocker:uninstall` from an Administrator shell.

The helper only edits the section between `# TimeKeeper focus block START` and `# TimeKeeper focus block END`. Hosts-file blocking works for exact domains such as `reddit.com`, `www.reddit.com`, `youtube.com`, `music.youtube.com`, `youtu.be`, and `i.ytimg.com`; it is not a wildcard DNS filter. Use Edit Blocked Sites in the running timer panel to change the app's blocked-domain list. App-triggered blocks replace the helper defaults with that configured list. For helper-only/manual calls, add extra comma-separated defaults with `TIMEKEEPER_FOCUS_EXTRA_SITES`. The helper exposes `http://127.0.0.1:8766/focus/status` for checking whether the desktop block is currently active and `http://127.0.0.1:8766/focus/self-test` for a write/remove/restore permission diagnostic. The running timer panel includes Check Desktop Blocker, Self-Test Blocker, and Test Blocker controls. The Dashboard App Health panel also includes Check Blocker and Self-Test actions.

When using the hosted HTTPS app, Chrome may deny direct background requests to `127.0.0.1`. TimeKeeper sends the focus webhook silently and never opens a visible localhost tab.

### Android Phone To Windows Desktop Blocking

`127.0.0.1` always means the current device. If TimeKeeper is running on Android from GitHub Pages, a localhost webhook can reach MacroDroid on the phone, but it cannot reach the Windows helper on the desktop.

For cross-device blocking without a paid service, use the GitHub focus bridge:

1. Create a fine-grained GitHub token for the GitHub Pages repository with Contents read/write access.
2. In TimeKeeper, start a timer or open App Health, then choose `Focus Bridge`.
3. Set the repository, branch, state file path such as `assets/timekeeper-focus-state.json`, and the token.
4. TimeKeeper will publish a tiny focus-state JSON whenever paid focus crosses the 50% threshold and periodically while active. The token is stored in browser localStorage only, not in `timekeeperDataPro` exports/backups.
5. On Windows, configure the helper to poll that file:

```powershell
[Environment]::SetEnvironmentVariable(
  'TIMEKEEPER_FOCUS_STATE_URL',
  'https://api.github.com/repos/OWNER/REPO/contents/assets/timekeeper-focus-state.json?ref=main',
  'User'
)

# Only needed if the repository or state file is private.
[Environment]::SetEnvironmentVariable('TIMEKEEPER_FOCUS_STATE_TOKEN', 'github_pat_...', 'User')
```

Restart the scheduled task, or reinstall it with `npm run focus:blocker:install`. The helper also accepts a one-off CLI argument:

```bash
npm run focus:blocker -- --state-url="https://api.github.com/repos/OWNER/REPO/contents/assets/timekeeper-focus-state.json?ref=main"
```

Remote focus states expire after 15 minutes in the app and are treated as stale by the helper, so an abandoned phone/browser session clears the desktop block instead of leaving the PC offline indefinitely.

## Codex Usage Bridge

TimeKeeper imports Codex desktop work using its published model policy. The Android/GitHub Pages app cannot read Windows Codex logs directly, so each Windows desktop runs a small scheduled helper that scans local Codex session JSONL files, publishes sanitized usage records to a GitHub inbox, and exits.

The helper never publishes prompts, tool output, or full local paths. It publishes repo/thread metadata, active timestamps, and effective seconds only. It scans the current day plus the previous six local calendar days. Stable record IDs prevent entries that were already imported from being added again.

The independent Henrik email skill also exports a small accounting feed under `Documents/Codex/henrik-email/.local/state/timekeeper_usage`. The bridge imports finished real Codex sessions from that feed as `Codex: email-helper` under IFLAI, with the usual model/effort focus policy. Only session IDs, timing, model/effort, execution outcomes, and numeric token counts are published. The email sessions stay ephemeral and their source-bearing logs remain private. Run the skill's `email_helper.py export-usage` command for an idempotent backfill of retained runs. Legacy file-time estimates are labeled separately from newly measured elapsed times. Email records can be backfilled for 90 days, and stable session IDs prevent duplicate credit from repeated imports or ordinary Codex recordings. Set `TIMEKEEPER_EMAIL_USAGE_DIR` or pass `--email-usage-dir=<directory>` for a custom runtime; an absent feed is harmless.

Setup:

1. In TimeKeeper, open Backup / Sync -> AI Logging -> Configure Codex.
2. Keep Codex work under `GitHub/<TimeKeeper project>` or `GitHub/<TimeKeeper project>/<repo>`, for example `GitHub/IFLAI`, `GitHub/IFLAI/VWR-AutoInv`, or `GitHub/Anders/particle_iden`.
3. Add a fine-grained GitHub token with Contents read/write access and choose `Publish Config`. TimeKeeper publishes the active project names, and the helper only tracks folders whose GitHub project folder is one of those TimeKeeper projects. A folder such as `GitHub/Polish/...` is ignored unless `Polish` exists as an active TimeKeeper project.
4. On each Windows desktop, set the same token for the helper:

```powershell
[Environment]::SetEnvironmentVariable('TIMEKEEPER_CODEX_TOKEN', 'github_pat_...', 'User')
```

5. Install the scheduled task once from this repo:

```powershell
npm run codex:bridge:install
```

The task runs at logon and every 15 minutes, scans Codex session files changed during the seven-day window under `%USERPROFILE%\.codex\sessions`, writes one file per desktop under `assets/timekeeper-codex-inbox/`, and exits. The browser checks the inbox every five minutes and reuses unchanged files.

The scheduled launcher uses a cached copy of the collector from `origin/main`, stored under `%LOCALAPPDATA%\TimeKeeper\codex-bridge-runtime`. It checks for source updates every six hours, so changing the development branch cannot leave the scheduled collector on an older activity policy. If the source check fails, the launcher uses its last complete cached copy. `scripts/run-codex-usage-bridge.ps1 -RefreshRuntime` checks immediately. Existing installations adopt this launcher when these launcher files are updated; the scheduled task does not need to be reinstalled.

To run the collector from the current checkout manually:

```bash
npm run codex:bridge
```

To uninstall the scheduled task:

```powershell
npm run codex:bridge:uninstall
```

## Claude Usage Bridge

Claude logging uses the same active TimeKeeper project list, GitHub connection, and `TIMEKEEPER_CODEX_TOKEN`. In Backup / Sync -> AI Logging, choose **Configure Claude**, switch import on, and publish the config. Existing profiles keep Claude off until enabled.

On the Windows PC, install the separate five-minute task:

```powershell
npm.cmd run claude:bridge:install
```

The task reads parent and nested subagent transcripts in `%USERPROFILE%\.claude\projects` (or `CLAUDE_CONFIG_DIR\projects`), publishing records for today and the previous 29 local calendar days. It publishes only session IDs, active timestamps, model families, project names, and measured seconds to `assets/timekeeper-claude-inbox/`. Prompts, tool output, and full local paths stay on the PC. Policy v3 excludes pauses after completed turns, question/approval waits, and passive sleep/polling tools. Execution UUIDs prevent copied or forked history from receiving credit again; genuine new work in a fork retains its credit. Ownership order is saved in the local bridge state. A span closes after a gap over 15 minutes and is published 17 minutes after its last event. Overlapping parent and subagent activity counts wall time once; delegated work receives 35% of its model factor. Claude uses Fable 0.75, Opus 0.50, Sonnet 0.40, Haiku 0.30, and unknown 0.40.

`node scripts/claude-usage-bridge.mjs --dry-run --lookback-days=all` rebuilds all available history as a repair-only payload. Existing entries, including those older than 30 days, update in place; missing historical entries are not recreated. Zero-work spans are retracted persistently, and older policies or stale payloads cannot undo corrections.

Codex activity policy v1 also excludes explicit sleeps, question tools, worker waits, and time after completed turns. Independently active workers retain their delegated credit. Historical corrections keep existing entry IDs and notes; removed agent entries remain intact in the profile's reconciliation history. Update the helper on each PC: the browser skips legacy Codex activity ending on or after 5 November 2026 and reports an update warning. Older historical records remain compatible, and an old producer cannot overwrite a corrected record.

To preview sanitized records without publishing, run `npm.cmd run claude:bridge -- --dry-run`. To publish immediately, run `npm.cmd run claude:bridge`. To remove only the Claude task, run `npm.cmd run claude:bridge:uninstall`.

## Antigravity Usage Bridge

In **Backup / Sync → AI Logging**, choose **Configure Antigravity**, turn import on, and select **Publish Config**. Antigravity uses the same TimeKeeper project list, repository mappings, and GitHub connection as Codex and Claude.

On the Windows PC running Antigravity, use Node.js 22.13 or later and the shared `TIMEKEEPER_CODEX_TOKEN`. Install the five-minute desktop bridge from this checkout.

```powershell
npm.cmd run antigravity:bridge:install
```

The bridge reads Antigravity desktop, IDE, and CLI conversation databases under `%USERPROFILE%\.gemini`. It can also use JSONL transcripts when a conversation has workspace metadata in the local summary database. For another data directory, set `TIMEKEEPER_ANTIGRAVITY_DATA_DIR`. The bridge matches workspaces to active TimeKeeper projects and scans today and the previous 29 local calendar days. [Antigravity release notes](https://antigravity.google/docs/changelog)

TimeKeeper weights active time by the model that did the work. Gemini uses the same focus tiers as Codex and Claude.

| Focus factor | Gemini                               | Claude | Codex |
| ------------ | ------------------------------------ | ------ | ----- |
| 75%          | Gemini 4 Carbon                      | Fable  | Astra |
| 50%          | Gemini 4 Neon, Gemini Pro            | Opus   | Sol   |
| 40%          | Gemini 4 Argon, Gemini Flash         | Sonnet | Terra |
| 30%          | Gemini 4 Hydrogen, Gemini Flash-Lite | Haiku  | Luna  |

Reasoning levels within a model family use the same factor. Unidentified models use the shared 40% fallback. Mixed sessions weight each model's active time separately. When the bridge republishes a session, TimeKeeper updates its existing entry in place. [Antigravity model lineup](https://antigravity.google/docs/models/)

The bridge excludes gaps longer than 15 minutes between activity events, pauses for recognized review or wait tools, and counts delegated work through its parent conversation. It publishes only identifiers, timestamps, project and repository references, and measured seconds to `assets/timekeeper-antigravity-inbox/`. Prompts, tool output, and full workspace paths stay on the PC.

Use `npm.cmd run antigravity:bridge -- --dry-run` to preview the sanitized payload. Use **Import Antigravity** in TimeKeeper to check for new entries immediately. Use `npm.cmd run antigravity:bridge:uninstall` to remove the scheduled task. You can also stop collection by turning Antigravity import off and publishing the config.

## Backup And Sync

Auto sync is designed for a cloud-synced folder such as Google Drive, OneDrive, or Dropbox. Choose that folder from Import / Export -> Auto Data Sync.

Each successful backup writes:

- `timekeeper-data.json`: latest full data
- `timekeeper-manifest.json`: metadata for inspection
- `timekeeper-snapshots/timekeeper-data-<timestamp>.json`: versioned snapshots

The app keeps the newest 30 snapshots, writes after a short debounce, runs a periodic one-minute safety flush, and attempts a final flush when the page is hidden or closed. Use `Backup Now` for an immediate write, `Verify Backup` to write and read back the latest file, manifest, and snapshot, `Restore Latest Backup` to reload `timekeeper-data.json`, or Snapshot History to inspect and restore a specific timestamped snapshot from the selected folder.

Before writing, TimeKeeper checks the selected folder's latest backup revision and data timestamp. If the folder contains newer data, auto-sync pauses instead of overwriting it. Restore the latest backup first, or use `Backup Now` and confirm the overwrite intentionally.

## Refactor notes

- `index.html` now bootstraps `src/main.mjs` as a browser ES module.
- Shared helpers live under `src/shared/`.
- Extracted domain logic currently lives under `src/features/`.
- `style.css` is the stable root stylesheet and now imports organized CSS slices from `src/styles/`.
- Historical root-level snapshots and archives were moved into `archive/legacy/`.

## Strava feed publishing

This repo includes a GitHub Actions workflow that publishes a lightweight Strava JSON feed to `assets/strava.json`, which is rendered in the Workouts section of the app.

The workflow runs every six hours at 00:17, 06:17, 12:17, and 18:17 UTC. GitHub may delay scheduled runs, so imports are not immediate. TimeKeeper checks the published feed every five minutes while visible and when you return to the app or reconnect, provided the last check was at least five minutes ago. These app checks only read the published JSON; they do not call Strava or start the workflow. **Run workflow** is still available for a manual import.

### Setup

1. Create a Strava API app and note the Client ID and Client Secret.
2. Generate a refresh token with the `activity:read_all` scope.
3. Add repository secrets in GitHub:
   - `STRAVA_CLIENT_ID`
   - `STRAVA_CLIENT_SECRET`
4. Store the refresh token in `_private/strava_token.json`.

```json
{
  "refresh_token": "your-refresh-token"
}
```

The workflow fetches recent activities and merges them over the existing feed. New activities are enriched from Strava streams and reduced to compact active-time, cardio-zone, and strength-density features. Stream requests are cached per activity and limited by `STRAVA_STREAM_REQUEST_LIMIT` (default `30`) so older activities are backfilled incrementally. If Strava rejects a refresh but `assets/strava.json` already contains activities, the script preserves the existing feed so the app does not go blank.

Workout points use scoring model v2: adjacent records are grouped into sessions, strength and cardio credits are calculated separately, the secondary component is bounded, and each session is capped at six points. Heart-rate recovery load remains a separate diagnostic. Existing v1 history is used once to calibrate the v2 point scale; reported exertion and local score overrides do not affect routine workout points.

### Free export import

Strava users can still download their own activity archive for free. To update TimeKeeper without an API subscription, download the Strava export zip and run:

```bash
python scripts/import_strava_export.py path/to/strava-export.zip
```

The importer reads `activities.csv`, merges it with any existing `assets/strava.json` details, applies local exertion overrides, and writes the same JSON feed used by the app. Commit and push `assets/strava.json` afterward to publish it to GitHub Pages.

From GitHub Pages, you can also open Import / Export and choose either a TimeKeeper-compatible Strava JSON file or the extracted `activities.csv` from Strava's free data export. Browser imports are stored in local cache immediately, so the Workouts page does not go blank while API access is unavailable.

### Troubleshooting

If the workflow logs show `Missing Strava refresh token`, restore `_private/strava_token.json`. If the logs show `401 Unauthorized`, generate a fresh refresh token with `activity:read_all` scope and update `_private/strava_token.json`, or use the free export import path instead.

## License

TimeKeeper's original source code and accompanying documentation are licensed
under the [MIT License](LICENSE).

Third-party code and assets retain their existing licenses, including
[Lucide icons](assets/icons/LICENSE) (ISC) and
[lz-string](src/shared/vendor/LICENSE-lz-string.txt) (MIT).

This license covers the application, not personal data, activity feeds,
credentials, or user records.
