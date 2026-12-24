# Core's docs: the rules every client follows

Core holds VESA's business rules. The website (VESAWeb) and the Discord bot (scrim-bot) are clients: they call core, and they must follow these rules too, even where they enforce them themselves (for example, Discord checks, which core can't make).

Core ships this folder in its package, so in a client repo it's at `node_modules/@vesa-gg/core/docs/`, at the core version that repo pins. Read it there. A client should never contradict a rule here; if one needs to, change the rule in core first.

[Business rules already in core](business-rules.md) maps what's built today, area by area. Start there before writing a brief.

## Features

Each feature has a one-page brief (the problem, who it's for, goals and non-goals) and, if it has many rules, a spec (every rule and edge case, data changes, rollout). **The spec is what to follow when changing code.**

- **Signup change requests** ([brief](features/signup-change-requests.md), [spec](specs/signup-change-requests.md)): teams edit their signup until the priority deadline, then send requests that League admins approve or deny; change history and review status. Has an approved change that isn't built yet: edits after the season starts.
- **Sub and roster change approval** ([brief](features/sub-and-roster-change-approval.md), [spec](specs/sub-and-roster-change-approval.md); draft, not signed off): teams send in-season subs and roster changes from the bot or website, and League admins approve or deny them, with hard checks and rule flags.

## Architecture decision records

One decision each, with why. The detailed rules are in the specs. Read the ones a change touches before making it.

- [0001](adr/0001-signup-changes-after-deadline-are-requests.md): signup changes after the priority deadline are requests, not edits.
- [0002](adr/0002-changed-applications-go-back-to-review-with-history.md): a changed application goes back to review, with a change history.
- [0003](adr/0003-requests-are-guarded-by-the-version-they-were-made-against.md): a request applies only to the signup version it was made against.
- [0004](adr/0004-signup-permissions-are-split-into-scrims-and-league.md): signup permissions are split into `manage_signups_scrims` and `manage_signups_league`. The rename to `manage_signups_scrims` hasn't shipped yet.
- [0005](adr/0005-player-details-are-saved-even-when-a-signup-edit-is-refused.md): player details (name, Overstat, ELO) are saved even when a signup edit is refused.
- [0006](adr/0006-only-new-players-must-be-in-the-league-discord.md): only players new to a team must be in the League Discord. The website follows it; the bot no longer takes signups.
- [0007](adr/0007-seasons-have-an-end-date-a-week-schedule-and-rule-settings.md) (proposed): seasons have an end date, a week schedule and rule settings.
- [0008](adr/0008-league-rule-limits-are-flags-not-refusals.md) (proposed): league rule limits are flags for admins, not refusals.
- [0009](adr/0009-sub-and-roster-change-requests-are-checked-in-core-and-saved-to-nhost-first.md) (proposed): sub and roster change requests are checked in core and saved to Nhost first.
- [0011](adr/0011-edits-after-the-season-starts-depend-on-review-status.md) (accepted, not built yet): after the season starts, pending teams edit their signup directly, and waitlisted and rejected teams send requests, until signups close. Supersedes 0001 once it's built.

There's no 0010: it was dropped before it was merged.

## Adding a doc

| Work | Brief | Spec | ADRs |
|---|---|---|---|
| Bug fix | No | No | Only for a real choice |
| Small feature | Yes | No, the brief lists its few rules | Only for a real choice |
| Big feature | Yes | Yes, once the brief passes about a page and a half or needs a table of rules | Only for a real choice |

1. **Brief** (`features/`): signed off first. Is this worth doing?
2. **Spec** (`specs/`, same file name): signed off before any code. Is this how it should work?
3. **ADRs** (`adr/`, next number): for a choice that's hard to undo, or that someone will later ask about. Say what was decided, why, and what was turned down. Link it from the spec and list it here.

**Each rule has one home,** usually the spec. Everywhere else links to it.

- An ADR is **proposed** until it's signed off, then **accepted**, even if it isn't built yet (its status line says so). **Superseded** means a newer ADR replaced it.
- Once an accepted ADR is merged, only its status line changes. A changed decision gets a new ADR that supersedes the old one.

Other design notes (`auth-design.md`, `league-applications-plan.md`, `vesa-backend-migration-plan.md`, `REVIEWING.md`) are at core's repo root and aren't shipped in the package.
