# 0011. Signup edits after the season starts depend on the application's review status

_Status: accepted (2026-12-24), not built yet: waiting for the lobby board. Supersedes [0001](0001-signup-changes-after-deadline-are-requests.md) once it's built; until then 0001 is how it works. Feature: [signup change requests](../features/signup-change-requests.md)._

## Context

[ADR 0001](0001-signup-changes-after-deadline-are-requests.md) closes signup changes when the season starts (`start_date`, day one of placements), because sub requests and roster changes take over. That fits accepted teams. But signups stay open well into the season, so pending, waitlisted and rejected teams exist after the start too. None of them can change their signup. Pending and waitlisted teams can't sign up again either, because their players are already on a team.

(0001 says placements start at the priority deadline. That's when League admins start placing teams; the games start at `start_date`.)

Admins need control over changes to teams that are in a lobby. The lobby board can place accepted, waitlisted and pending teams, because some teams play placements before they're accepted. So whether a pending team's changes need an admin depends on whether it has been placed in a lobby (decided 2026-12-26). Waitlisted teams are the exception for now: they're used to fill lobbies when teams don't show up, and what matters is whether they've played, which core can't tell yet.

## Decision

- **Until the season starts,** nothing changes from 0001: teams save directly until the priority deadline, then send requests.
- **From the season start until signups close,** it depends on the review status:
  - Pending, not placed in a lobby: saved directly.
  - Pending, placed in a lobby: a request.
  - Waitlisted: saved directly, for now, whether or not it's been placed. The team stays waitlisted and the change is flagged for reviewers, unlike other team edits to a reviewed application ([ADR 0002](0002-changed-applications-go-back-to-review-with-history.md)) (decided 2026-12-26). Once core can tell, only waitlisted teams that haven't played will save directly.
  - Rejected: a request. Approving it doesn't change the review status.
  - Accepted: closed. These teams use sub requests and roster changes.
- **Once signups close,** no signup or open request can be changed. Open requests can still be withdrawn, approved or denied.
- **One open request per team,** as in 0001. A request that's open when the season starts stays a request. A team that's accepted while it has an open request can still change it until signups close.
- **The season can't start before the priority deadline,** so these periods never overlap. Season setup refuses those dates.

The details are in [the spec](../specs/signup-change-requests.md#approved-change-edits-after-the-season-starts), and what counts toward the roster change limit is in [Counting roster changes](../specs/roster-changes.md#counting-roster-changes).

## Alternatives considered

- **Keep everything closed after the start (0001):** teams still waiting for a decision can't fix a mistake without an admin editing the database.
- **Let pending teams save directly from the priority deadline:** simpler for them, but rosters could move without an admin seeing it while placements are being set.
- **Make every pending team send requests after the start too:** admins would approve changes to applications nobody has reviewed yet.
- **Let pending teams save directly even when they're in a lobby:** a team could swap players mid-placements without an admin seeing it.
- **Send a waitlisted team back to pending when it saves:** it would come off the waitlist until someone reviewed it again, and if it was in a lobby its next change would need a request.
- **Make waitlisted teams send requests:** this was the first plan, since a waitlisted team can be placed in a lobby. But most haven't played, and they should be able to fix their signup freely.
- **Keep rejected teams closed, and have them sign up again:** it loses the application's history and leaves a second row for the same roster in the signup sheet, which breaks sheet backups for the new team.
- **Turn a pending team's open request into a direct save at the season start:** nobody would have approved it at that moment, and an admin may already be looking at it.

## Consequences

- What a team can do now depends on its review status and whether it's been placed in a lobby, as well as the date, so clients must show core's edit mode rather than work it out from dates.
- A waitlisted team that has filled in for a no-show can still change its players without an admin seeing it first, until core can tell who has played.
- A pending team that isn't placed goes from requests to direct saves when the season starts, and back to requests if it's placed.
- Reviewers may see a pending or waitlisted application change until they decide it. A review of an out-of-date version is already refused.
- A rejected team can keep sending requests that will never be approved. One open request per team keeps that to one place in the queue. If it becomes a problem, admins will need a way to stop a team's requests.
- An existing season that starts before its priority deadline must have its dates fixed before it can be edited.
- A team that plays before it's accepted could swap players without using its roster change limit, because only changes sent once it's accepted count for now. Admins still see a placed pending team's changes as requests, but not a waitlisted team's. The roster changes spec plans to [count from a team's first game](../specs/roster-changes.md#future-work) once league game data is tracked.
- If signups close before the season starts, teams can't change players in between: signup changes are closed and roster changes haven't opened. This is a known limitation.
- What a change does can switch while a team is editing. The team is asked to confirm first, rather than having a save sent as a request or a request saved directly.
- Changing an open request stops when signups close. Under 0001 it had no end.
