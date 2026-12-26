# Roster changes

_Status: approved (2026-12-25), not built yet. Rules and details: [the spec](../specs/roster-changes.md)._

_Depends on: [sub requests](sub-requests.md) (the request queue and shared checks), [season schedule and settings](season-schedule-and-settings.md), [signup change requests](signup-change-requests.md), and [application review](application-review.md) (it ships with the signup part of [players on two teams](../specs/signup-change-requests.md#approved-change-players-on-two-teams), which must be out before or with this)._

## Problem

During a league season, teams ask for roster changes (a permanent swap) with the bot's `/roster-change`. It has the same problems `/sub-request` has today: nobody checks who sent it, the team is matched by a typed name, and requests stay `pending` forever (see [sub requests](sub-requests.md#problem)). It also has its own:

- An approved roster change never updates the team in Nhost, so the old roster stays there.
- Nothing checks that the incoming player isn't on another team.
- Admins count each team's changes against the league's limit by eye, including the rule that all placement changes count as one.

League admins need to decide roster changes in the same queue as subs, with the limit already counted, and with the team's roster in Nhost kept right.

## Users

- **Team players:** any of the team's three current players. They send roster changes from the bot or the website, and can withdraw them on either.
- **League admins (`manage_signups_league`):** they decide requests in the queue. They can also send a request on a team's behalf.

## Goals

- Teams send roster changes from the bot or the website, for their own team only.
- An approved roster change updates the team in Nhost and its history.
- Core counts each team's changes and flags the ones over the limit for an admin to judge.
- Roster changes and signup change requests can't undo each other.

## Non-goals

- Notifications. Planned for later, with sub requests.
- Undoing a decision. A wrong roster change is fixed with another roster change.
- Writing approved roster changes to the roster sheet.
- Enforcing the team name lock. Admins apply it by hand ([Renames](../specs/signup-change-requests.md#rules)).
- Voluntary player departures that leave a team with two. Admins keep handling these.

## Open questions

None.
