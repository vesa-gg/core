# 0011. Signup edits after the season starts depend on the application's review status

_Status: accepted (2026-12-24), not built yet. Supersedes [0001](0001-signup-changes-after-deadline-are-requests.md) once it's built; until then 0001 is how it works. Feature: [signup change requests](../features/signup-change-requests.md#approved-change-edits-after-the-season-starts)._

## Context

ADR 0001 closes signup changes when the season starts, because sub requests and roster changes take over. That fits accepted teams. But signups stay open well into the season, so pending, waitlisted and rejected teams exist after the start too. None of them can change their signup. Pending and waitlisted teams can't sign up again either, because their players are already on a team.

Admins need control over changes to teams that are, or could be, in a lobby. The planned lobby board can place accepted and waitlisted teams, but not pending ones.

## Decision

- **Before the priority deadline (inclusive):** teams save changes directly, as in 0001.
- **From the deadline until the season starts:** changes are requests, whatever the review status, as in 0001.
- **From the season start until signups close:** it depends on the review status.
  - Pending: saved directly, with a history entry.
  - Waitlisted or rejected: a request. Approving it doesn't change the review status; a reviewer decides that separately.
  - Accepted: closed. These teams use sub requests and roster changes.
- **Roster change requests stay open to pending, waitlisted and rejected teams** too, once they're built. Only player changes made while a team is accepted count toward the roster change limit. A team without an application has no review status, so its roster changes count as if it were accepted. What matters is the team's review status, and the date, when the request was last sent; editing a request sends it again. So a request sent while waitlisted doesn't count, even if the team is accepted before it's approved. If the team edits it after being accepted, it counts: as part of the one placement change if that's before the regular season begins, or as a change of its own if it's after. The regular season begins later than `start_date`, which is day one of placements; the week schedule in [0007](0007-seasons-have-an-end-date-a-week-schedule-and-rule-settings.md) says when.
- **A request that's already open stays a request** when the season starts. Until signups close the team can change it, as in 0001.
- **Once signups close:** no signup or open request can be changed, even if the season hasn't started. Open requests can still be withdrawn, approved or denied.
- **One open request per team**, as in 0001. Changing it replaces it, and the old version is kept as `replaced`.
- **The season can't start before the priority deadline.** Season setup refuses those dates, so the periods above never overlap. Core allows them today.

## Alternatives considered

- **Keep everything closed after the start (0001):** teams still waiting for a decision can't fix a mistake without an admin editing the database.
- **Let pending teams save directly from the priority deadline:** simpler for them, but rosters could move without an admin seeing it while placements are being set.
- **Make pending teams send requests after the start too:** admins would approve changes to applications nobody has reviewed yet.
- **Let waitlisted teams save directly:** a waitlisted team can be placed in a lobby, so an admin should see its changes first.
- **Keep rejected teams closed, and have them sign up again:** it loses the application's history and leaves a second row for the same roster in the signup sheet, which breaks sheet backups for the new team.
- **Turn a pending team's open request into a direct save at the season start:** nobody would have approved it at that moment, and an admin may already be looking at it.

## Consequences

- What a team can do now depends on its review status as well as the date, so clients must show core's edit mode rather than work it out from dates.
- A pending team goes from requests to direct saves when the season starts.
- Reviewers may see a pending application change until they decide it. A review of an out-of-date version is already refused.
- A rejected team can keep sending requests that will never be approved. One open request per team keeps that to one place in the queue. If it becomes a problem, admins will need a way to stop a team's requests.
- An existing season that starts before its priority deadline must have its dates fixed before it can be edited.
- A waitlisted team that's placed in a lobby can swap players without using its roster change limit.
- If signups close before the season starts, teams can't change players in between: signup changes are closed and roster changes haven't opened. This is a known limitation.
- Changing an open request stops when signups close. Under 0001 it had no end.
