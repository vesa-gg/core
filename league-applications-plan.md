# League Applications — Plan and Status

*Teams applying to VESA League answer an application at signup: why they're a good fit for the league, plus questions on the league rules. This document covers what was decided, what's built, and what's left. Started December 2026, from the admins' "VESA League Application" sheet.*

**The current rules are in [`docs/`](docs/README.md), which wins wherever this plan differs:** [signup change requests](docs/specs/signup-change-requests.md) for editing a signup or application, and [application review](docs/specs/application-review.md) for the review page. This plan is kept as a record of how applications were first built.

## Current status

| Part | Status |
|---|---|
| 1. Data model and rules in core | Done, on `feature/league-application`, rebased onto `main` (with permission groups). Migration, `LeagueApplicationRepository`, `LeagueApplicationService`, signup changes; 378 tests passing |
| 2. Website signup form and My Application page | Done, on VESAWeb `feature/league-application` (Angular 22) |
| 3. Worker routes | Done, same VESAWeb branch. Needs a core release and the `@vesa-gg/core` bump before `worker:check` and the build see the new types |
| 4. End-to-end dry run on local Nhost | Done, 13 December 2026 (below) |
| 5. First season's form in production | Not started. A SQL insert of the admins' questions, closer to launch |
| 6. Admin review page | Not started. Reviews and form edits are covered by unit tests only |
| 7. Form editor page | Deferred. The first season uses a SQL insert; core already has the service methods |
| 8. Discord bot `/league-signup` → link to the website | Not started; needed before a production season gets a form |

**Dry run (13 December 2026).** Local Nhost with the seeded form on a new open season, the Worker and website on localhost, driven in Chrome. Passed: member picker and duplicate check, previous-team field, follow-ups showing and hiding, submit and the link to My Application, rows in Nhost (application, `form_updated_at`, form locked, previous team name), the test sheet row (answers kept as text, formulas escaped, multi-choice labels, blank hidden follow-ups), editing (hidden follow-up dropped), two-tab conflict (409), reviewed lock, rollback with a failing constraint (no team, players or sheet row), a linked Overstat sent as a full link, a season without a form, and closed signups. Bugs it found, all fixed: linked Overstat sent as a bare ID, unstyled questions, closed signups still showing the form, and a blank previous-team cell (now "None entered").

## Decisions

- **Every team applies every season, for now.** This first season under the new format, returning teams apply too. Limiting it to new teams later is a per-question or per-form setting, not a schema change.
- **Questions live in Nhost, not code.** Admins expect to reword and revamp questions each season, so a question change shouldn't need a release.
- **One form per season is likely but not assumed.** A season points at a form (`league_seasons.application_form_id`); a form can be reused.
- **Forms lock at the first submission.** After that a form is never edited, so every application keeps the exact questions it answered. To change questions, copy the form (usually last season's) and edit the copy. A signup carries the form's `updated_at` it was answered on: `prepareSignupApplication` refuses it ("reload the page") if the form changed since the page loaded, before checking the answers, and `league_team_applications.form_updated_at` (a foreign key to the form's id and `updated_at`) rolls the signup back if the form is edited between the check and the save.
- **Answers are jsonb keyed by question key**, stored with the form they answered. Rewording a question needs no migration.
- **Review status is separate from team status.** `league_team_applications.review_status` (pending, accepted, waitlisted, rejected) is the application review; `league_teams.status` stays the signup itself (pending, dropped). The review list shows each team's status, and a dropped team's application can't be reviewed.
- **Edits never overwrite each other silently.** Application edits, reviews and form edits each send back the `updated_at`/`reviewed_at` they loaded; if someone saved in between, the save is refused and the editor reloads.
- **Mirrored writes are sequential.** `MirrorLeagueRepository` writes the primary first and the shadow only after the primary succeeds, so a signup Nhost refuses never reaches the sheet.
- **One overall score, `vesa_affinity_score`,** set by reviewers by hand for the whole application. Nothing is graded automatically.
- **Who can do what:**
  - Any of the team's three players can see their application's answers and review status (never the score or notes). When they can edit it is in the [signup change requests spec](docs/specs/signup-change-requests.md#changing-a-signup).
  - The signed-in user submitting must be one of the three players.
  - Players are picked from League Discord members, so every player has a Discord ID.
  - Reviewers — a new `league_application_reviewer` permission, for the head of league and the head of tech — edit forms, read every application and record reviews.
- **Custom form rendering, no form library.** There are three question types and one kind of condition, and core must re-check answers on the server with exactly the browser's rules. SurveyJS's form renderer is MIT, but its editor (Survey Creator) needs a commercial license and it would replace the questions table with its own JSON format; ngx-formly has no editor. Revisit if question types grow a lot.
- **Google Sheets stays as a backup.** Nhost is the source of truth; the signup row on the Discord Submittals tab gets the application as extra columns. "Quiz" isn't used anywhere: the second section is "League rules".

## Data model

Migration `nhost/migrations/default/*_league_applications`.

| Table | Purpose |
|---|---|
| `league_application_forms` | `id`, `name`, `created_by_player_id`, `created_at`, `updated_at`, `locked_at` |
| `league_application_questions` | `form_id`, `position`, `key` (`^[a-z][A-Za-z0-9_]*$`, unique per form), `section` (`team` or `rules`), `type` (`text`, `choice`, `multi`), `label`, `help`, `required`, `max_length` (text only), `options` (jsonb `[{value, label}]`, choice only), `show_if` (jsonb `{questionKey, anyOf}`) |
| `league_seasons.application_form_id` | The form a season uses (nullable) |
| `league_team_applications` | One per `league_teams` row (`team_id` is the key). `form_id`, `answers` (jsonb), `form_updated_at`, `submitted_by_player_id`, `submitted_at`, `updated_at`, `review_status`, `vesa_affinity_score`, `review_notes`, `reviewed_by_player_id`, `reviewed_at` |
| `league_team_players.prev_season_team_name` | New per-player signup field |
| `permissions` | New row `league_application_reviewer` |

**Branching.** A question's `show_if` names an earlier choice question and the option values that show it. The browser hides or shows questions as answers change; `validateLeagueApplication` applies the same rule and drops answers to hidden questions. `findQuestionProblems` checks a form before it's saved (field types, keys, options, lengths, conditions only on earlier choice questions), so a malformed form gets a list of problems rather than a raw error. More conditions ("A and B", "not C") would be a jsonb shape change, with no migration.

## Code in core

- `src/models/league-application.ts` — types, `isQuestionVisible`, `validateLeagueApplication`, `findQuestionProblems`, `leagueApplicationSheetCells` (the sheet repository makes each cell formula-safe with `sheetText`).
- `src/repositories/league-application.repository.ts` — every query for forms and applications. All values go through `gqlLiteral` (`src/db/graphql-literal.ts`). The application itself is stored by `DB.insertLeagueSignup` (below).
- `src/services/league-application.ts` — the rules above: `getActiveSeasonForm`, `prepareSignupApplication`, `listOwnApplications`, `getTeamApplication`, `editTeamApplication`, `listApplicationsForReview`, `getApplicationForReview`, `reviewApplication`, and for forms `getForm`, `createForm`, `copyForm`, `updateForm`, `setSeasonForm`. Throws `LeagueApplicationAccessError` (→ 403), `LeagueApplicationStateError` (→ 409) and `LeagueApplicationValidationError` (→ 400, with a list of problems).
- **Signup.** `LeagueService.signup` takes an optional `{ application, submittedByDiscordId }`.
  - `LeagueDbRepository.writeSignup` refuses a signup with no application when the season has a form, checks the application was answered on that form, and checks the submitter is one of the three players. `DB.insertLeagueSignup` then saves the team, its players and the application, and locks the form, in one GraphQL mutation, which Hasura runs as one transaction: a failed signup leaves nothing behind. Players and the application are nested inserts, so Postgres generates the team id.
  - `LeagueSheetRepository.writeSignup` adds each player's previous team name ("None entered" when blank) and one column per question after the comments, with typed text made formula-safe.
- **Local dev seed.** `nhost/seeds/default/*_league-application-form.sql` loads the admins' sheet as a form on the seeded S14 season.

## Website (VESAWeb)

- **`/league/signup`** has three steps on one page: team and roster, About Your Team, League Rules.
  - Teams must sign in with Discord first; sign-in returns them to the page.
  - Players are chosen with `LeagueMemberPickerComponent` (League Discord member search), and their Overstat link (as a full link) and ELO fill in from the players table when they're known.
  - Steps 2 and 3 render the active form with `ApplicationQuestionsComponent`, which has its own field styles (the page's styles don't reach it).
  - The page sends the form's id and `updatedAt` with the answers. A season without a form shows Team & Roster only; with no open season, a "Signups Are Closed" card replaces the form.
  - Template and styles are in `league-signup.component.html` and `.css`.
- **`/league/application` (My Application)** lists the signed-in player's applications with answers and review status. "Edit" appears while the application is editable.

## Worker routes (VESAWeb `worker/src/`)

All but the first need the user's Nhost token. The Worker checks it with Nhost Auth and reads the Discord ID from `auth.user_providers`, the same way as `/api/me` (`auth.ts`). Core's application errors map to 400 / 403 / 409.

| Route | Core call |
|---|---|
| `GET /api/league-signup` | `getOpenSignup`: `{ open: false }` when no season is open, else the season's form or null. A season without a form takes plain signups (Team & Roster only) |
| `POST /api/league-signup` | `prepareSignupApplication`, then `LeagueService.signup` through `MirrorLeagueRepository` (Nhost primary, Sheets shadow, the reverse of the bot). Structured JSON with `application: { formId, formUpdatedAt, answers }`, not a prebuilt row. A changed form gets 409 ("reload the page") before the answers are checked; ELO is read from Nhost |
| `GET /api/league-application/mine` | `listOwnApplications` |
| `PUT /api/league-application/teams/:teamId` | `editTeamApplication`. Body `{ answers, updatedAt }`, with `updatedAt` as loaded: a teammate's newer save gets 409 instead of being overwritten |
| `GET /api/league-members?query=` | Discord `GET /guilds/{league guild}/members/search` with the bot token; returns `{discordId, displayName, username, avatarUrl}` |
| Later: review and form routes | `listApplicationsForReview`, `reviewApplication`, `createForm`, `copyForm`, `updateForm`, `setSeasonForm` |

## Future work

1. Core release with this work, then bump VESAWeb's `@vesa-gg/core` (the local run used a packed build of the branch). The end-to-end run is done; reviews still need the admin page to be run for real.
2. Production form: a SQL insert of the admins' final questions (wording still being revised in their sheet), then set the season's `application_form_id`.
3. ~~Map `league_application_reviewer` to roles~~ Done: the league applications migration gives it to every role holding `league_admin` (League Admin, Head of League, CEO, Head of Tech, Head of Operations).
4. Admin review page: list a season's applications, filter by answers and status, read one, set `review_status`, `vesa_affinity_score` and notes.
5. Discord bot: `/league-signup` replies with a link to the website. Optionally pre-fill the three players later.
6. Form editor page: list forms (draft or locked, with the seasons using them); add, edit, reorder and remove questions; option and "show only if" editors; live preview with the same component teams see; "Copy to edit" on locked forms; an "Application form" picker on season settings with "copy last season's form".
7. Next season: decide whether returning teams fill in a shorter form.

## Branches

- **core `feature/league-application`**, rebased onto `main` (with permission groups). Main already has the Worker-safe Sheets client, `/web` entry and escaped GraphQL; `sheetSafeText` was dropped for main's `sheetText`.
- **VESAWeb `feature/league-application`**, off `main` (Angular 22): the website, the Worker routes, and the fixes from review and the dry run. The first port, on Jake's old worker branch with Angular 18, is kept as `feature/league-application-old` for reference and can be deleted.

## Concerns and known gaps

- **Bot signups go half-written once a season has a form:** `LeagueDbRepository` refuses a signup without an application, but the bot writes through `MirrorLeagueRepository` with the sheet as primary and Nhost as shadow. A shadow failure is only alerted, so an upgraded bot would tell the team they signed up while only the sheet has them. The bot needs the link change (future work 5), or Nhost as its primary, before a form is set in production.
- **Edits and reviews check what was loaded:** an edit passes back the `updatedAt` it loaded, and a review passes back `updatedAt` and `reviewedAt`. If the application changed since, it's refused (409), so teammates can't overwrite each other and reviewers can't accept answers they haven't read. Timestamps must be passed back exactly as returned.
- **Sheets backup only has the first submission:** edits update Nhost but not the sheet, because the sheet is append-only. Appending an "edited" row is an option if admins rely on the sheet.
- **Website signups now need Discord login and an Nhost season.** The old Worker route wrote a prebuilt row straight to the sheet with no sign-in; the new one goes through core, so production needs `discordLogin` turned on and a `league_seasons` row with open signups and its `signup_sheet` before the new signup page can be used.
- **Signup errors are shown as core throws them.** Core's league rules throw plain `Error`s written for users (the bot shows them in Discord), but a database failure shows Hasura's raw message (seen in the dry run: "Graph ql error: Check constraint violation…"). Worth a friendlier message.
- **Discord member search** (`GET /guilds/{id}/members/search`) needs the bot in the League server. It worked in the dry run with the bot's token.
- **Migration order:** the league applications migration must stay timestamped after `1797000000000_permission_groups`, which replaces every `role_permissions` row.
- **Permission rollout:** `permissions` is a Hasura enum table, so the new row needs a metadata reload after the migration.

## Testing locally

- `npm run nhost` in core (seeds a form on S14), then open a season, for example: `INSERT INTO league_seasons (...) SELECT 'S16', now() - interval '1 day', … FROM league_seasons WHERE name = 'S14'`, copying S14's sheet ids and `application_form_id`.
- In core, `npm run build && npm pack`, then put the package in VESAWeb's `node_modules/@vesa-gg/core` (or `npm install --no-save` the tarball). In VESAWeb, `.dev.vars` points the Worker at local Nhost and holds the Google key; `environment.ts` needs `subdomain`/`region` `'local'` (don't commit it). Run `npm run build` once, then `npm run worker:dev` and `npm start`.
- Sign in from Chrome. The Claude desktop app's built-in browser blocks `*.local.nhost.run`, so local Discord login fails there.
- In the Hasura console's Raw SQL, any `ALTER TABLE` ticks "This is a migration" on its own and writes a migration file into core. Untick it for throwaway test SQL.
