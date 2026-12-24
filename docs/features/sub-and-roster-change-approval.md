# Sub and roster change approval

_Status: draft, documented for later (2026-12-20). Not signed off and not scheduled. Rules and details: [the spec](../specs/sub-and-roster-change-approval.md)._

## Problem

During a league season, teams ask for subs (a player temporarily replacing a rostered player) and roster changes (a permanent swap) with the bot's `/sub-request` and `/roster-change`. Today:

- The request goes to the season's Google Sheet first, then Nhost. Core finds the season by its signup window, so a request made outside that window is refused and saved nowhere.
- Subs for placement days are only posted in Discord. They aren't written to the sheet or Nhost.
- Nobody checks who sent it. Anyone can request a sub or a roster change for any team.
- The team is matched by the name typed in, and the team's division is whatever the requester picks.
- Requests sit at `pending` forever. Admins decide them from the sheet and Discord, so there's no record of who decided, when, or why. An approved roster change never updates the team in Nhost.
- The league's sub and roster rules (posted in Discord) are checked by admins by eye: roster change limits, subbing up and not down, game limits.

League admins need one place to see requests, with the rules that apply already checked, and approve or deny them, with the team's roster in Nhost kept right.

## Users

- **Team players:** any of the team's three current players. They send sub and roster change requests from the bot or the website, and can withdraw them on either. Core has no captain.
- **League admins (`manage_signups_league`):** they decide requests in a queue on the website. They can also send a request on a team's behalf.

## Goals

- Teams send sub and roster change requests from the bot or the website, for their own team only.
- Core refuses requests that would make the data wrong, and flags the ones that break a league rule for an admin to judge.
- League admins approve or deny every request in one queue, with who decided, when and why on record.
- An approved roster change updates the team in Nhost.
- Limits that change between seasons are season settings, not code.

## Non-goals

- Notifications (to the team on a decision, to admins on a new request). Planned for later.
- Undoing a decision. A wrong roster change is fixed with another roster change.
- Writing approved roster changes to the roster sheet.
- Enforcing the team name lock. Admins apply it by hand ([Renames](../specs/signup-change-requests.md#approved-change-edits-after-the-season-starts)).
- Voluntary player departures that leave a team with two, no-show penalties and point forfeits. Admins keep handling these.
- A league ban table. Proposed as its own feature.
- The game limits (12-game cap, "not more than a rostered member", Match Point 6 games). Admins check them by hand until league game data is in Nhost.

## Open questions

None.
