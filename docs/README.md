# Core's docs: the rules every client follows

Core holds VESA's business rules. The website (VESAWeb) and the Discord bot (scrim-bot) are clients: they call core, and they must follow these rules too, even where they enforce them themselves (for example, Discord checks, which core can't make).

Core ships this folder in its package, so in a client repo it's at `node_modules/@vesa-gg/core/docs/`, at the core version that repo pins. Read it there. A client should never contradict a rule here; if one needs to, change the rule in core first.

[Business rules already in core](business-rules.md) maps what's built today, area by area. Start there before writing a brief.

## Features

Each feature has a one-page brief (the problem, who it's for, goals and non-goals) and, if it has many rules, a spec (every rule and edge case, data changes, rollout). **The spec is what to follow when changing code.**

- **Signup change requests** ([brief](features/signup-change-requests.md), [spec](specs/signup-change-requests.md)): teams edit their signup until the priority deadline, then send requests that League admins approve or deny; change history and review status. Has an approved change that isn't built yet: edits after the season starts, which waits for the lobby board.
- **Application review** ([brief](features/application-review.md), [spec](specs/application-review.md)) (approved, not built yet): reviewers read, discuss and decide a season's applications together on one page, the only place that sets review status. Builds on signup change requests, and ships before the lobby board.
- **Players on two teams** ([brief](features/players-on-two-teams.md), [spec](specs/players-on-two-teams.md)) (approved, not built yet): a player on two teams becomes a flag for admins instead of a refusal, and league scrim prio counts both teams. Scrim prio ships before or with the signup part, which ships with application review. The rest ships with roster changes.

The next three features build on each other in this order. Sub requests, and so roster changes, also need the lobby board (not merged yet) for each team's division. The lobby board ships after application review, so both have to wait for application review too. Application review brings the signup part of [players on two teams](specs/players-on-two-teams.md#rollout-and-testing), which roster changes also need:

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
- [0006](adr/0006-only-new-players-must-be-in-the-league-discord.md): only players new to a team must be in the League Discord. The website follows it; the bot no longer takes signups, but `/roster-change` adds a player without checking yet.
- [0007](adr/0007-seasons-have-an-end-date-a-week-schedule-and-rule-settings.md): seasons have an end date, a week schedule and rule settings.
- [0008](adr/0008-league-rule-limits-are-flags-not-refusals.md) (accepted, not built yet): league rule limits are flags for admins, not refusals.
- [0009](adr/0009-sub-and-roster-change-requests-are-checked-in-core-and-saved-to-nhost-first.md) (accepted, not built yet): sub and roster change requests are checked in core and saved to Nhost first.
- [0011](adr/0011-edits-after-the-season-starts-depend-on-review-status.md) (accepted, not built yet): after the season starts, waitlisted teams and pending teams not yet in a lobby edit their signup directly, and rejected teams and pending teams in a lobby send requests, until signups close. Supersedes 0001 once it's built.

There's no 0010: it was dropped before it was merged.

## Adding a feature or a doc

Follow the [feature workflow](feature-workflow.md). It says which docs a piece of work needs, what goes in each, and who signs them off before code.

Other design notes (`auth-design.md`, `league-applications-plan.md`, `vesa-backend-migration-plan.md`, `REVIEWING.md`) are at core's repo root and aren't shipped in the package.
