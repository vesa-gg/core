# Sub requests

_Status: approved (2026-12-25), not built yet. Rules and details: [the spec](../specs/sub-requests.md)._

_Depends on: [season schedule and settings](season-schedule-and-settings.md), and the lobby board (for each team's division), which ships after [application review](application-review.md). [Roster changes](roster-changes.md) build on this._

## Problem

During a league season, teams ask for subs (a player temporarily replacing a rostered player) with the bot's `/sub-request`. Today:

- The request goes to Nhost first, then the season's Google Sheet (since bot v2.3.0; the sheet came first before that). A request goes to the open season (its signups have opened and its end date hasn't passed). With none open, it's refused and saved nowhere.
- Subs for placement days are saved like any other week's since bot v2.3.0. Ones sent before that were only posted in Discord, and aren't in the sheet or Nhost.
- Nobody checks who sent it. Anyone can request a sub for any team.
- The team is matched by the name typed in, and the team's division is whatever the requester picks.
- Requests sit at `pending` forever. Admins decide them from the sheet and Discord, so there's no record of who decided, when, or why.
- The league's sub rules (posted in Discord) are checked by admins by eye: subbing up and not down, late requests, game limits.

League admins need one place to see requests, with the rules that apply already checked, and approve or deny them.

## Users

- **Team players:** any of the team's three current players. They send sub requests from the bot or the website, and withdraw them on the website. Core has no captain.
- **League admins (`league_admin`):** they decide requests in a queue on the website. They can also send a request on a team's behalf.

## Goals

- Teams send sub requests from the bot or the website, for their own team only.
- Core refuses requests that would make the data wrong, and flags the ones that break a league rule for an admin to judge.
- League admins approve or deny every request in one queue, with who decided, when and why on record.
- Subs for placement days are saved like any other.

## Non-goals

- Notifications (to the team on a decision, to admins on a new request). Planned for later.
- Undoing a decision.
- No-show penalties and point forfeits. Admins keep handling these.
- A league ban table. Proposed as its own feature.
- The game limits (12-game cap, "not more than a rostered member", Match Point 6 games). Admins check them by hand until league game data is in Nhost.

## Open questions

None.
