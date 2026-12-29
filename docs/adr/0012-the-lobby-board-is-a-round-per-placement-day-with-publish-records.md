# 0012. The lobby board is a round per placement day, whose publishes are kept as records

_Status: accepted (proposed 2026-12-28, accepted 2026-12-29), built (2026-12-28). Feature: [lobby board](../features/lobby-board.md)._

## Context

League admins sort teams into lobbies before placements, again after each placement day, and once more for the final divisions, several of them at once. Other features then need facts from it that must not shift under them: [sub requests](../specs/sub-requests.md#sending-a-request-shared) need each team's division, and [signup changes](../specs/signup-change-requests.md#pending-teams-in-a-lobby) need to know whether a pending team was ever placed, even after a published round is reopened and changed.

Lobbies aren't only numbers either. Head of League names them, says which division each counts as, and adds one between two others (a "Lobby 1.5a").

## Decision

- **Each round is its own board.** Its row belongs to a placement day in the season's schedule, or is the final divisions. A round copies the lobbies and placements of the round before it into new rows. The database allows one round per placement day and one final round per season.
- **Rounds are in schedule order, not the order they were started,** with the final divisions always last. So a placement day added late gets its round in its place, and the final divisions still decide each team's division.
- **A round's name isn't stored.** It comes from the placement day's number, so it follows the schedule. A placement day with a round can't be removed: core refuses it, and a foreign key backs that up.
- **Lobbies are rows** with a fractional rank, a name and a division. A placement names its lobby by id and has a fractional rank of its own. Moving a team writes one placement, and adding or moving a lobby writes one lobby and no placements.
- **The database makes every id.** Core saves a new round, its lobbies and their teams as one nested insert, so nothing needs an id before it's saved.
- **Publishing writes a record,** in a database trigger, in the same transaction as the publish: every placed team with its lobby's name and division as text. Records are never changed, and reopening keeps them. A team's division and whether it's been placed are read only from records.
- **A trigger freezes a published round** for every writer. It locks the board's row first, so a move racing a publish is either in the record or refused.
- **A change is saved only on the board it was worked out from.** Every write sets the board's `updated_at`, and core's write names the one it read (and, for teams, that nobody else holds them). When it doesn't match, nothing is written, not even the log entry, and core works the change out again from the new board.

## Alternatives considered

- **One board per season, changed through the season:** nothing to copy, but it can't say where a team was on Placement Day 1, and a mistake after a placement day loses the lobbies that were played.
- **Numbered lobbies, with names and divisions in settings beside them:** simpler placements, but putting a lobby between two others renumbers every one below it and rewrites their placements, while other admins are moving teams.
- **Read a team's division from the published board itself:** no extra tables, but a reopened round has no answer, or a half-changed one, and a pending team moved out of its lobby would look as if it had never been placed.
- **Write the record from core:** no trigger to maintain, but the record and the publish could disagree if a move landed between reading the placements and saving them.
- **Store the round's name when it's made:** it would go wrong when an earlier placement day is removed and the later ones are renumbered.
- **Put a late placement day after the final divisions,** with a second final round after it: the newest sorting would always count, but the added day's lobbies would stand in for divisions until the second final round was published, and a season could have several final rounds.
- **Lock the board while an admin changes it:** no retries, but Hasura can't hold a lock between a read and a write, so the rules would have to move from core into SQL functions.

## Consequences

- A change to an earlier round doesn't reach the later ones that were copied from it. The page warns about this. If a late placement day changes the divisions, the final round is reopened and changed by hand.
- A reopened round keeps counting as it was last published, until it's published again.
- The records grow by one row per placed team at every publish: a few hundred rows each time, which is small.
- Seasons that predate the board have no rounds, so their teams have no division from it.
- Admins who save at the same instant take turns, so a move can need a second try. After five it's refused.
