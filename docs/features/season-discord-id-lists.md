# Season Discord ID lists

_Status: approved by Jacob (2026-12-28), not built yet. Small feature: no spec, the rules are below._

_Depends on: nothing new. Uses the season's signups and review statuses._

## Problem

League admins give every captain, and every player, of a season a Discord role with the bot's `/role-assign` command. It takes a list of Discord IDs separated by spaces or commas. Today they build that list by hand from the sheets.

## Users

- **League admins (`league_admin`)**, on the league season admin page.

## Goals

**Must have**

- On the league season admin page, a **Role assignment** section for each season, with **Copy captains** and **Copy all players** for each of three groups:
  - **All teams:** every team that isn't rejected or dropped (accepted, waitlisted and pending).
  - **Accepted teams.**
  - **Waitlisted teams.**
- The captain is the first player on the team's signup, as the team is now (after any roster change). This stands in until teams have real [captains](team-captains.md).
- Copies Discord IDs separated by spaces. Discord limits a command's text to 6,000 characters (about 300 IDs), so a longer list is copied in parts under the limit, and the page says how many parts there are.
- A player with no Discord ID is left out, and the page lists them.
- The section explains how to use the list: in the League Discord, type `/role-assign`, pick the role, paste the copied list into `user-ids`, and send. A list in parts needs one command per part, with the same role. The bot's reply says how many got the role and lists any that failed; running it again for someone who already has the role does no harm.
- A player on two teams appears once.

**Nice to have**

- A count before copying ("142 captains, 1 part").

## Non-goals

- Lists per lobby. Those are on the [lobby board](lobby-board.md) after a round is published.

## Future work

- Assigning the roles from the website, instead of copying IDs into `/role-assign`.

## Open questions

None. Answered by Jacob, 28 December 2026.
