# Players on two teams

_Status: approved (2026-12-26), not built yet. Rules and details: [the spec](../specs/players-on-two-teams.md)._

_Depends on: [signup change requests](signup-change-requests.md) (built). It ships in parts, alongside [application review](application-review.md) and [roster changes](roster-changes.md)._

## Problem

Core refuses any signup, edit, request or approval that would put a player on two active teams in a season. When a player moves between teams, the new team can't even ask until the old one has let them go, so requests are refused over the order they were sent or approved in.

League scrim prio also assumes a player has one league team. Once a player can be on two, it could rank their scrim team too low.

## Users

- **Teams:** they can sign up or ask for a player who's still on another team, and are warned first.
- **League admins:** they see the flag on the requests they decide: signup change requests (`manage_signups_league`) and roster changes (`league_admin`).
- **Application reviewers (`league_application_reviewer`):** they see the flag on applications.

## Goals

- A player can move between teams without the order of requests mattering.
- Admins and reviewers can see who's on two teams, and which teams.
- The same team still can't be entered twice.
- League scrim prio is right for a player on two teams.

## Non-goals

- Telling a player they were added to another team, or asking them to agree. That comes with the later [notifications feature](signup-change-requests.md#non-goals).
- Taking a player off either team automatically. The teams and admins sort it out together.

## Open questions

None.
