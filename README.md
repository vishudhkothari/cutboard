# CUTBOARD

[Open Cutboard](https://cutboard-mu.vercel.app/). The web app has five tabs for daily logs, nutrition, progress, Cut IQ and workouts. One daily plan supplies the calorie and movement targets. Each account's logging time zone determines Today on every device.

- **Today** records food, weight, sleep and steps. Target details shows the fixed override, the activity reference and the last calorie review.
- **Nutrition** shows intake and adherence, recipes and micronutrient estimates.
- **Progress** shows consistency, measurements and private photos.
- **Cut IQ** shows the current pace separately from dated food decisions, plus strength check-ins and body composition. When a goal BF% is configured, Re-anchor defaults to recalculating target weight, kg remaining, forecast and the adaptive food plan, including profiles with an older saved kg target. The form previews the new kg remaining; uncheck its goal option to keep a fixed weight. Manual calorie overrides stay fixed.
- **Workout** keeps the live session while you switch tabs. Finish saves it to account history.

The model credits 40 kcal per 1,000 additional steps above the usual baseline, subject to the intake floor. It starts its first review on the 14th distinct logged date. Accepted calorie estimates also require sufficient matched food, movement and weigh-ins. See [the model and evidence](docs/MODEL.md).

## Run and verify

Use Node 20.19+ or 22.12+ for Vite 7. The CI runs Node 24.

```powershell
npm.cmd ci
npm.cmd run dev
```

Account mode uses `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. To work with local demo data, set `VITE_DEMO=1` before starting Vite. Demo data stays in the browser. Production uses account mode with `VITE_DEMO=0`.

```powershell
npm.cmd run lint
npm.cmd test
npm.cmd run test:e2e
npm.cmd audit --audit-level=high
```

The browser runner builds isolated demo and account fixtures, uses loopback previews and runs all six smoke suites. It defaults to Edge on Windows. Set `BROWSER_CHANNEL=chromium` after installing Chromium with Playwright on other platforms. Fixture requests never use live account data. The [checks workflow](.github/workflows/checks.yml) runs these checks on main and its pull requests. Run the same checks before publishing a build.

## Supabase setup and upgrade

Run [supabase_schema.sql](supabase_schema.sql) in the project's SQL editor to install or upgrade the policies. This keeps existing rows and makes the photo bucket private. Each account can manage its own rows and photos. App accounts can read the shared food library and can edit the foods they own.

In **Authentication → Sign In / Up**, turn off **Allow new users to sign up** if access is invite-only. Use the Auth dashboard to administer the existing accounts and invites. The web build exposes sign-in. The Supabase setting controls signup at the server.

Confirm these settings on the actual project before promoting an account-mode deployment. Browser fixtures check app behavior independently of the live policies.

```sql
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where (schemaname = 'public' and tablename in ('user_data', 'shared_foods'))
   or (schemaname = 'storage' and tablename = 'objects');

select id, public from storage.buckets where id = 'progress-photos';
```

## Account data and recovery

Profiles without a saved time zone use Asia/Kolkata. Change the zone in Settings when needed. The app assigns dates in that zone and keeps previously saved dates.

Daily logs load from the cloud. If a daily save conflicts with the saved log, the app reloads the cloud version automatically. Sign-out flushes pending edits. Interrupted saves can be included in the JSON backup from Settings. Classic and v2 disagreements display both copies. A historical plan keeps its original issued allowance, including a legacy zero.

Reset removes the account rows except recipes. It then removes private photos. A photo failure shows the completed database reset and offers a separate retry. Settings exports logs and settings as JSON, including diagnostics and a photo file list. Use the photo viewer to open the actual images.

The deployed build identifier is visible in Settings. Use it and the JSON diagnostics when comparing the same day on two devices.

## Code map

- `src/App.jsx` starts the session. `src/AccountWorkspace.jsx` connects the tabs, settings and account data.
- `src/lib/cloudData.js`, `accountStorage.js` and `useDailyLogs.js` handle revisions, date-level saves and recovery.
- `src/lib/compatData.js` reconciles old records. `src/lib/planEngine.js` calculates targets and reuses review results for historical scoring.
- `src/components/` contains the tab interfaces, editors and settings. Charts and Workout load on demand.
- `legacy/` holds the original tracker for reference. The previous [rebuild audit](docs/REBUILD-AUDIT.md) records earlier behavior and decisions.
