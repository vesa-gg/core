# Lobby board: sorting aids (core)

Status: approved (2026-12-31), built in core (2026-12-31). Follow-up to the [lobby board](lobby-board.md). This brief covers what core provides and its rules. How the page shows it is in VESAWeb's `docs/features/lobby-board-cards.md`.

## Depends on

- Lobby board (core 0.13.0), with pending teams and current ELO (0.15.0) and Seed by previous division (0.16.0).
- Core PR 26 (application review): it adds the average previous division of a team's returning players, shared by both pages.

## Problem

Head of League sorts teams by skill. Today that's done in a spreadsheet, where they can see review comments, sort by any column and take notes. Core gives the board each team's players, their previous divisions and review data. It doesn't give the board the things admins sort by. We don't have ELO data yet, so core 0.16.0 added Seed by previous division.

## Users

- Head of League and league admins sorting teams into lobbies.

## Goals

- **Core sends the board everything it has for each team,** as it does for the review page, and the website decides what to show:
  - From signup: scheduling conflicts, competitive experience, additional comments, each player's previous team and Overstat ID, and the returning player count.
  - From reviews: review status, who reviewed and when, changed since review, revisit after placements, open change requests, players on two teams, and the comment count.
  - The average previous division, and the team's lobby in each earlier published round.
  - Form answers, notes and comments load when a team is opened, as on the review page, because the board resends every team on each change.

## Non-goals

- Working out schedule clashes from the conflict text.

## Already built

- **Seed by previous division** (0.16.0): sorts by the average of the previous divisions returning players gave at signup, best first, ties in signup order, with Seed by ELO's rules. Unplaced teams with no returning players are left for admins to place by hand. Seed by ELO stays alongside it, hidden on the page until there's ELO data.
- **Pending teams** (0.15.0): the lobby suggestion and both seeds count accepted and pending teams.
- **ELO at query time** (0.15.0): the board uses each player's current ELO.

## Future work

- Undoing a seed, in [its own brief](lobby-board-undo-seed.md).
- Placement-day results (scores, finishing place) from Overstat. Not being built yet.
- Problem history lives in review notes and comments, so the board gets it with them.

## Open questions

None.
