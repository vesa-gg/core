# Core's docs: the rules every client follows

Core holds VESA's business rules. The website (VESAWeb) and the Discord bot (scrim-bot) are clients: they call core, and they must follow these rules too, even where they enforce them themselves (for example, Discord checks, which core can't make).

Core ships this folder in its package, so in a client repo it's at `node_modules/@vesa-gg/core/docs/`, at the core version that repo pins. Read it there. A client should never contradict a rule here; if one needs to, change the rule in core first.

[Business rules already in core](business-rules.md) maps what's built today, area by area. Start there before writing a brief.

## Features

Each feature has a one-page brief (the problem, who it's for, goals and non-goals) and, if it has many rules, a spec (every rule and edge case, data changes, rollout). **The spec is what to follow when changing code.**

- **Signup change requests** ([brief](features/signup-change-requests.md), [spec](specs/signup-change-requests.md)): teams edit their signup until the priority deadline, then send requests that League admins approve or deny; change history and review status. Has an approved change that isn't built yet: edits after the season starts, which can be built now that the lobby board is.
- **Application review** ([brief](features/application-review.md), [spec](specs/application-review.md)) (built): reviewers read, discuss and decide a season's applications together on one page, the only place that sets review status. Reviewers can work across a whole season at once ([brief](features/application-review-spreadsheet.md)). How the page looks and works is in [VESAWeb's docs](https://github.com/vesa-gg/VESAWeb/blob/main/docs/specs/application-review.md). Builds on signup change requests, and ships before the lobby board.
- **Players on two teams** ([brief](features/players-on-two-teams.md), [spec](specs/players-on-two-teams.md)) (built, except for roster changes): a player on two teams is a flag for admins instead of a refusal, and league scrim prio counts both teams. The rest ships with roster changes.
- **Lobby board** ([brief](features/lobby-board.md), [spec](specs/lobby-board.md)) (built): League admins sort teams into lobbies together, live, in a round per placement day and one for the final divisions. Published rounds record each team's division. A follow-up, [sorting aids](features/lobby-board-sorting-aids.md) (built in core), gives the board every detail core has about a team.
- **Lobby board: undo a seed** ([brief](features/lobby-board-undo-seed.md)) (filed for later, not approved): one action puts every team back where it was before a seed.
- **Season Discord ID lists** ([brief](features/season-discord-id-lists.md)) (approved, not built yet): copy a season's captains or players as Discord IDs for the bot's `/role-assign`.
- **Team captains** ([brief](features/team-captains.md)) (filed for later, not approved): each team has a captain core knows about.

The next three features build on each other in this order. Sub requests, and so roster changes, also need the lobby board for each team's division. Application review brings the signup part of [players on two teams](specs/players-on-two-teams.md#rollout-and-testing), which roster changes also need:

1. **Season schedule and settings** ([brief](features/season-schedule-and-settings.md), [spec](specs/season-schedule-and-settings.md)) (built): seasons get an end date, a schedule of match days, and settings for limits that change each season.
2. **Sub requests** ([brief](features/sub-requests.md), [spec](specs/sub-requests.md)) (approved, not built yet): teams ask for subs from the bot or website, and League admins approve or deny them in a queue, with hard checks and rule flags.
3. **Roster changes** ([brief](features/roster-changes.md), [spec](specs/roster-changes.md)) (approved, not built yet): permanent swaps go through the same queue, count toward the team's limit, and update the team when approved.

## Architecture decision records

One decision each, with why. The detailed rules are in the specs. Read the ones a change touches before making it.

- [0001](adr/0001-signup-changes-after-deadline-are-requests.md): signup changes after the priority deadline are requests, not edits.
- [0002](adr/0002-changed-applications-go-back-to-review-with-history.md): a changed application goes back to review, with a change history.
- [0003](adr/0003-requests-are-guarded-by-the-version-they-were-made-against.md): a request applies only to the signup version it was made against.
- [0004](adr/0004-signup-permissions-are-split-into-scrims-and-league.md): signup permissions are split into `manage_signups_scrims` and `manage_signups_league`. The rename to `manage_signups_scrims` hasn't shipped yet.
- [0005](adr/0005-player-details-are-saved-even-when-a-signup-edit-is-refused.md): player details (name, Overstat, ELO) are saved even when a signup edit is refused.
- [0006](adr/0006-only-new-players-must-be-in-the-league-discord.md): only players new to a team must be in the League Discord. The website follows it, and so do the bot's `/roster-change` and `/sub-request` since bot v2.3.1.
- [0007](adr/0007-seasons-have-an-end-date-a-week-schedule-and-rule-settings.md): seasons have an end date, a week schedule and rule settings.
- [0008](adr/0008-league-rule-limits-are-flags-not-refusals.md) (accepted; built for one team per player at signup and review, the rest not yet): league rule limits are flags for admins, not refusals.
- [0009](adr/0009-sub-and-roster-change-requests-are-checked-in-core-and-saved-to-nhost-first.md) (accepted, partly built): sub and roster change requests are checked in core and saved to Nhost first.
- [0011](adr/0011-edits-after-the-season-starts-depend-on-review-status.md) (accepted, not built yet): after the season starts, waitlisted teams and pending teams not yet in a lobby edit their signup directly, and rejected teams and pending teams in a lobby send requests, until signups close. Supersedes 0001 once it's built.
- [0012](adr/0012-the-lobby-board-is-a-round-per-placement-day-with-publish-records.md) (accepted): the lobby board is a round per placement day, whose publishes are kept as records; lobbies are rows of their own.

There's no 0010: it was dropped before it was merged.

## Adding a feature or a doc

Follow the [feature workflow](feature-workflow.md). It says which docs a piece of work needs, what goes in each, and who signs them off before code. How something looks on the website or in the bot [doesn't go in core's docs](feature-workflow.md#what-belongs-in-cores-docs).

Other design notes (`auth-design.md`, `league-applications-plan.md`, `vesa-backend-migration-plan.md`, `REVIEWING.md`) are at core's repo root and aren't shipped in the package.
