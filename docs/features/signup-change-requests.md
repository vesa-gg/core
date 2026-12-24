# Signup change requests

_Status: approved (2026-12-16) and built, with an approved change that isn't built yet (2026-12-24): edits after the season starts. Rules and details: [the spec](../specs/signup-change-requests.md)._

## Problem

League admins start placing teams when a season's priority signup window ends. The season itself (`start_date`, day one of placements) starts later. A team can change its own signup on the website until the priority window ends. After that the only route is "ask in Discord", so late changes aren't tracked and admins have no single place to see them, approve them or turn them down. Admins need to control every change to a signup from then on. Reviewers need to know when an application they already reviewed has changed, and what changed.

Signups also stay open long after a season starts. Teams still waiting for a decision then can't change their signup at all, or sign up again, because their players are already on a team.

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

- Notifications of any kind (Discord or DM): to admins on a new request, to the team on a decision, or to a player who is taken off a team. This is a later feature.
- Change history or marking of changed rows in the sheet. History lives in Nhost only.
- A way to drop a team in the app, for a team or an admin. Today `league_teams.status` is set to dropped by hand in the database. Once a team is dropped, its players can sign up again on a new team while signups are open.
- An admin tool to edit a signup directly, and an undo button. Admins fix mistakes with a new change.
- Teams that signed up without an application. They stay "ask an admin in Discord".

## Open questions

None.
