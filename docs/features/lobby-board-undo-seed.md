# Lobby board: undo a seed

_Status: filed for later (2026-12-31), not approved._

_Depends on: the [lobby board](lobby-board.md) (built)._

## Problem

A seed re-sorts a whole round at once. If the result isn't wanted, admins have to move every team back by hand, because only single moves can be undone.

## Users

League admins sorting teams into lobbies.

## Goals

- One action puts every team back where it was before the seed, including moves made since, after a warning that lists the changes it will undo.

## Non-goals

- Undoing a publish, or changes to the lobbies themselves.
- Redoing an undone seed.

## Open questions

Draft rules to revisit, none of them agreed yet:

- Any league admin can undo a round's latest seed, whoever ran it, by ELO or previous division. Every team goes back to the lobby and place it had before the seed, or to its list. That includes teams that signed up or were first placed after it.
- **Moves made since are undone too, after a warning.** Core first lists every team whose place was changed since the seed, by whom, and where each one goes back to. Nothing changes until the admin confirms.
- If anyone moves a team, seeds, or changes the lobbies between the warning and the confirmation, nothing is undone and the admin gets the new list to confirm.
- **Lobbies stay as they are.** One added since stays, empty of teams. A new name, order or division stays.
- A team that has been rejected or dropped since still goes back to its old place, and is flagged like any other.
- Once a seed is undone, the one before it can be. A seed can be undone only once, and undoing it can't itself be undone. Seeding again is a new seed.
- **It's refused, and nothing changes, when:**
  - the round is published. After a reopen it works again, even if the round was published since the seed. Publish records don't change;
  - someone else is holding a team;
  - a lobby that had teams before the seed has been removed since. It says which one;
  - the seed is already undone, or a newer one hasn't been;
  - the seed was made before this feature, since where the teams were wasn't saved.
- Undoing a single move afterwards follows the [usual rule](../specs/lobby-board.md#sorting): only while the team is where that move put it.
- Rounds already started from this one don't change.
- The history says who undid which seed, and how many later moves went with it.
