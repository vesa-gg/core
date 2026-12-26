# Signup change requests

_Status: approved (2026-12-16) and built, with an approved change that isn't built yet (2026-12-24): edits after the season starts, which waits for the lobby board. A second one (2026-12-26) lets a player be on two teams, with a flag for admins. Rules and details: [the spec](../specs/signup-change-requests.md)._

_Depends on: nothing for what's built. Edits after the season starts need the lobby board first._

## Problem

**After the priority deadline (solved).** League admins start placing teams when a season's priority signup window ends, so from then on they need to control every change to a signup. Teams could only ask in Discord. Late changes weren't tracked, and admins had no single place to see them, approve them or turn them down. Reviewers couldn't tell when an application they had already reviewed had changed, or what had changed.

**After the season starts (approved, not built yet).** Signups stay open long after a season starts (`start_date`, day one of placements), but a signup can't be changed once it has:

- A pending or waitlisted team can't fix its answers or roster. It can't sign up again either, because its players are already on a team.
- A rejected team can only sign up again from scratch.
- A team that signs up after the start is locked as soon as it submits.

## Users

- **Team players:** any of the team's three players. They edit their own signup and send change requests.
- **League admins (`manage_signups_league`):** they approve or deny change requests.
- **Application reviewers (`league_application_reviewer`):** they see changed applications come back for review, with what changed.

## Goals

- Teams change their own signup freely until the priority deadline.
- After the deadline, every change goes to League admins as a request they approve or deny in one place.
- Reviewers see when an application they reviewed has changed, what changed, and what its status was.
- Every change is kept in a history.
- After the season starts, teams that aren't accepted can still fix their signup (approved, not built yet).
- Nice to have: a polished before/after view in the admin queue and the review queue. The underlying data is a must.

## Non-goals

- Notifications of any kind (Discord or DM): to admins on a new request, to the team on a decision, or to a player who is added to or taken off a team. This is a later feature.
- Change history or marking of changed rows in the sheet. History lives in Nhost only.
- A way to drop a team in the app, for a team or an admin. Today `league_teams.status` is set to dropped by hand in the database. Once a team is dropped, its players can sign up again on a new team while signups are open.
- An admin tool to edit a signup directly, and an undo button. Admins fix mistakes with a new change.
- Teams that signed up without an application. They stay "ask an admin in Discord".

## Open questions

None.
