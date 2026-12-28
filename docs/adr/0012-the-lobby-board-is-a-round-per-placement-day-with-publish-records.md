# 0012. The lobby board is a round per placement day, whose publishes are kept as records

_Status: proposed (2026-12-28). Feature: [lobby board](../features/lobby-board.md)._

## Context

League admins sort teams into lobbies before placements, again after each placement day, and once more for the final divisions, several of them at once. Other features then need facts from it that must not shift under them: [sub requests](../specs/sub-requests.md#sending-a-request-shared) need each team's division, and [signup changes](../specs/signup-change-requests.md#pending-teams-in-a-lobby) need to know whether a pending team was ever placed, even after a published round is reopened and changed.

Lobbies aren't only numbers either. Head of League names them, says which division each counts as, and adds one between two others (a "Lobby 1.5a").

## Decision

- **Each round is its own board.** Its row belongs to a placement day in the season's schedule, or is the final divisions. The next round copies the last one's lobbies and placements into new rows. The database allows one round per placement day and one final round per season.
- **A round's name isn't stored.** It comes from the placement day's number, so it follows the schedule. A placement day with a round can't be removed: core refuses it, and a foreign key backs that up.
- **Lobbies are rows** with a fractional rank, a name and a division. A placement names its lobby by id and has a fractional rank of its own. Moving a team writes one placement, and adding or moving a lobby writes one lobby and no placements.
- **Publishing writes a record,** in a database trigger, in the same transaction as the publish: every placed team with its lobby's name and division as text. Records are never changed, and reopening keeps them. A team's division and whether it's been placed are read only from records.
- **A trigger freezes a published round** for every writer. It locks the board's row first, so a move racing a publish is either in the record or refused.

## Alternatives considered

- **One board per season, changed through the season:** nothing to copy, but it can't say where a team was on Placement Day 1, and a mistake after a placement day loses the lobbies that were played.
- **Numbered lobbies, with names and divisions in settings beside them:** simpler placements, but putting a lobby between two others renumbers every one below it and rewrites their placements, while other admins are moving teams.
- **Read a team's division from the published board itself:** no extra tables, but a reopened round has no answer, or a half-changed one, and a pending team moved out of its lobby would look as if it had never been placed.
- **Write the record from core:** no trigger to maintain, but the record and the publish could disagree if a move landed between reading the placements and saving them.
- **Store the round's name when it's made:** it would go wrong when an earlier placement day is removed and the later ones are renumbered.

## Consequences

- A change to an earlier round doesn't reach the later ones that were copied from it. The page warns about this.
- A reopened round keeps counting as it was last published, until it's published again.
- The records grow by one row per placed team at every publish: a few hundred rows each time, which is small.
- Seasons that predate the board have no rounds, so their teams have no division from it.
