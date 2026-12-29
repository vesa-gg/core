# Season Discord ID lists

_Status: approved by Jacob (2026-12-28), not built yet. Small feature: no spec, the rules are below._

_Depends on: nothing new. Uses the season's signups and review statuses._

How the lists look on the season admin page, and the how-to beside them, are in VESAWeb's [season Discord ID lists brief](https://github.com/vesa-gg/VESAWeb/blob/main/docs/features/season-discord-id-lists.md).

## Problem

League admins give every captain, and every player, of a season a Discord role with the bot's `/role-assign` command. It takes a list of Discord IDs separated by spaces or commas. Today they build that list by hand from the sheets.

## Users

- **League admins (`league_admin`)**, on the league season admin page.

## Goals

**Must have**

- For each season, League admins can copy the Discord IDs of the captains, or of all players, for each of three groups:
  - **All teams:** every team that isn't rejected or dropped (accepted, waitlisted and pending).
  - **Accepted teams.**
  - **Waitlisted teams.**
- The captain is the first player on the team's signup, as the team is now (after any roster change). This stands in until teams have real [captains](team-captains.md).
- The IDs are separated by spaces. Discord limits a command's text to 6,000 characters (about 300 IDs), so a longer list is split into parts under the limit, and the admin is told how many parts there are.
- A player with no Discord ID is left out, and the admin is told who they are.
- The admin is told how to use a list with `/role-assign`. A list in parts needs one command per part, with the same role.
- A player on two teams appears once.

**Nice to have**

- The number of people and parts in a list, before copying it.

## Non-goals

- Lists per lobby. Those are on the [lobby board](lobby-board.md) after a round is published.

## Future work

- Assigning the roles from the website, instead of copying IDs into `/role-assign`.

## Open questions

None. Answered by Jacob, 28 December 2026.
