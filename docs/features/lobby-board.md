# Lobby board

_Status: approved (2026-12-28), built (2026-12-28). Rules and details: [the spec](../specs/lobby-board.md)._

_Depends on: [application review](application-review.md) (built and merged), which is the only place that sets review status, and [season schedule and settings](season-schedule-and-settings.md), which names the placement days. Needed by: [signup change requests](signup-change-requests.md#pending-teams-in-a-lobby) (edits after the season starts) and [sub requests](sub-requests.md#sending-a-request-shared), and so [roster changes](roster-changes.md), which take a team's division from the board's published rounds._

## Problem

Sorting teams into lobbies by skill is the slowest part of setting up a season. Several League admins do it together, before placements and again after each placement day, so they need one shared view where everyone sees each move and two people can't move the same team. Nothing in Nhost records which lobby a team was in on which day, so core can't tell a team's division, and sub requests have to ask the team for it.

## Users

- **League admins (`league_admin`):** sort teams into lobbies, together and live.
- **Head of League (`manage_seasons`):** sets how many lobbies each round has and what they're called, publishes and reopens rounds, and starts the next one.
- **Core and the bot:** read published rounds for each team's division and whether a pending team has been placed.
- **Teams and players:** not users. They can't see the board.

## Goals

**Must have**

- One live board per round: placement day 1, 2 and so on, then the final divisions. Each round starts as a copy of the one before. A placement day added late still gets its round, before the final divisions.
- Lobby 1 is the strongest. Drag a team into a lobby, between two teams, or back out. A team someone is moving can't be moved by anyone else.
- Accepted, waitlisted and pending teams can all be placed. The board shows each team's review status and opens its review page, but can't change it.
- Lists of teams not in a lobby, in signup order, grouped by review status.
- Head of League chooses the lobby count each round (the board only suggests), and each lobby's name and the division it counts as.
- Publish freezes a round and records who was in which lobby and division. Reopen allows changes again; earlier records are kept.
- A history of every change, with undo for a move.

**Nice to have**

- Seed by ELO or by previous division, as a starting draft.
- Export a lobby or all of them for Google Sheets.
- Copy a published lobby's Discord IDs for the bot's `/role-assign` command.
- A hint for which lobby a team fits by ELO.

## Non-goals

- Changing review status from the board. That's the [application review](application-review.md) page.
- Writing the Rosters sheet, assigning Discord roles or announcing anything when a round is published.
- Moving teams automatically by placement results.
- Showing the board to teams or players.
- Live cursors or shared editing beyond moving teams.

## Open questions

See [the spec](../specs/lobby-board.md#open-questions).
