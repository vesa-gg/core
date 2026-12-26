# 0001. Signup changes after the priority deadline are requests

_Status: accepted (2026-12-16). [0011](0011-edits-after-the-season-starts-depend-on-review-status.md) (accepted, not built yet) supersedes it once it's built. Feature: [signup change requests](../features/signup-change-requests.md)._

## Context

Placements start once a season's priority signup window ends. After that point, admins need to control any change to a team's signup. The first version of the edit feature simply refused changes after the deadline and sent teams to Discord, which left late changes untracked.

## Decision

- **Before the deadline (inclusive):** a team's players save changes directly.
- **From the deadline until the season starts:** a change runs the same checks, then is stored in `league_signup_edit_requests` for a League admin (`manage_signups_league`) to approve or deny.
- **After the season starts:** teams can edit or withdraw an existing request, but not start a new one. Admins can still decide requests.
- **One open request per team:** this is enforced by a partial unique index. Editing a request replaces it, and the old version is kept as `replaced`.

## Alternatives considered

- **Hard block after the deadline:** simple, but it pushes changes back into untracked Discord messages.
- **Free edits until signups close, then nothing:** this lets rosters move under placements without anyone noticing.
- **Allow new requests during the season:** this overlaps the existing sub request and roster change flows.
- **Edit a request in place:** this loses the versions an admin may already have looked at.

## Consequences

- There's a new table, and there are new website pages: the team's request state and an admin queue.
- Teams that sign up late can only change their signup through requests.
- `LeagueService` needs a request store and permission checks. The bot can keep constructing it without them.
