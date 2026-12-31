# Spec: lobby board

_Status: approved and built (2026-12-28). Brief: [lobby board](../features/lobby-board.md). ADRs: [0012](../adr/0012-the-lobby-board-is-a-round-per-placement-day-with-publish-records.md) (accepted), a board per round with publish records; and 0003 in VESAWeb (`docs/adr/0003-live-review-list-is-relayed-by-the-worker.md`), live updates relayed through the Worker._

## Who can do what

- **League admins (`league_admin`):** open the board, move teams, undo moves, seed by ELO or previous division, export.
- **Head of League (`manage_seasons`):** also sets each round's lobby count, lobby names and divisions, publishes, reopens and starts the next round.
- The link to a team's review shows only to someone with `league_application_reviewer`, as the [review spec](application-review.md#opening-a-review-from-the-lobby-board) says.
- Teams and players can't see the board, and publishing makes nothing public.

## Rounds

- A season is sorted in rounds: one for each placement day, in schedule order, then the final divisions, which are always last. Each round is its own board, and earlier rounds stay as a record.
- **Each placement round belongs to a placement day in the [season schedule](season-schedule-and-settings.md)** and takes its name ("Placement Day 2").
- The first round is made when someone first opens the board for the season: Placement Day 1, or Final divisions if the schedule has no placement days. Head of League starts the others, in order: the next round is always the first placement day that has no round yet, or Final divisions once they all have one.
- A round starts as a copy of the round before it in that order, which has to be published: the same teams in the same places, the same lobbies. Admins then move teams by that day's results.
- There are as many placement rounds as the schedule has placement days, so the schedule is the cap. A placement day can be added to the schedule at any time. A placement day that has a round can't be removed from the schedule, only postponed, and its round follows the new date.
- **A placement day added after a later round has started**, even Final divisions, still gets its own round, in its place in schedule order. If there's no round before it to copy, it copies the round after it. Starting it doesn't change the later rounds or need them published. Final divisions stays the latest round and still decides each team's division. If the added day changes the divisions, Head of League reopens Final divisions, admins move the teams by hand, and it's published again.
- Any round can be reopened at any time. A change to an earlier round doesn't flow into later ones, so an earlier round shows a warning banner. A round is "earlier" when a round after it in order has been started, so an added day's round can show the banner from the start.

## Lobbies

- Each round has its own lobby count, which carries over to the next round. Head of League sets it. The suggested lobby count is one lobby per 20 teams that are accepted or pending. The board also shows a table of counts with spots and teams left waiting (counting teams that signed up, except dropped and rejected ones). The real count is usually lower, to keep a healthy waitlist.
- A lobby holds 20 teams. A fuller lobby shows a red count but isn't blocked.
- Lobbies are in order, the strongest first. Each lobby has a **name** and the **division it counts as** ([sub requests](sub-requests.md#sending-a-request-shared) use it). Head of League can set both. By default, placement lobbies are named "Lobby N" and final ones "Division N", and the Nth lobby counts as Division N, capped at Division 8, core's lowest.
- When a round is copied, default names change to suit it: "Lobby 2" becomes "Division 2" in Final divisions, and "Division 2" becomes "Lobby 2" if a placement round is copied from it. Names Head of League chose stay, and so do the divisions lobbies count as.
- A name is free text, so a lobby mixing teams from two others can be named for players to see, for example "Lobby 1.5a" and "Lobby 1.5b" between Lobby 1 and Lobby 2. Head of League sets their division (by the league's rule, the lower one: Division 2). There's no separate "1.5" lobby number: the order on the board is what counts.
- A lobby added between others counts as the division of its position. It's named for its position too or, if that name is taken, with the next free number; the other lobbies keep their names. Two lobbies can have the same name.
- Lobbies can be added anywhere and moved up or down. A lobby with teams in it can't be removed.

## Who is on the board

- Every team that signed up for the season is on the board. Teams not in a lobby are listed in signup order, not by ELO, since ELO is often missing when sorting starts. They're grouped as **Unsorted** (accepted), **Waitlist**, **Pending**, **Rejected** and **Dropped**.
- A team's combined ELO uses each player's current ELO when the board is read, not the ELO saved at signup.
- Accepted, waitlisted and pending teams can be placed. Rejected and dropped teams can't.
- A placed team keeps its review status badge. If its status changes (on the review page) or it drops, it stays where it is, flagged, until an admin moves it. A dropped or rejected team goes back to its list when the next round is copied.
- A season with no application form has no review statuses: every team that hasn't dropped is Unsorted.
- In a season with a form, a team that has no application is Unsorted too, with a "No application" badge.
- Each card shows the team, its combined ELO (`~` when a player has none), its players, and their previous divisions, and links to its review. The reviewers' affinity score isn't on it (see [the review spreadsheet](../features/application-review-spreadsheet.md)). Review status updates on the board without a reload after a review is saved.

## What the board gets about each team

_Approved and built (2026-12-31), released with the next core version. Brief: [sorting aids](../features/lobby-board-sorting-aids.md)._

- Core sends every league admin everything it has about each team, and the website decides what to show:
  - **From signup:** scheduling conflicts in the team's own words, competitive experience, additional comments, and each player's rank, platform, previous division, previous team and Overstat ID.
  - **Worked out by core:** combined ELO, how many players are returning, and their average previous division, the same as on the [review page](application-review.md).
  - **From reviews:** everything in the team's row of the [review list](application-review.md#the-review-list): status, score, who reviewed it and when, changed since review, revisit after placements, open change request, players on two teams, and the comment count.
  - **From earlier rounds:** the lobby the team was in, with the lobby's name and division, for each round before this one that has been published. It's from the round's latest publish record, so a round that's been reopened keeps showing what was last published. A round the team wasn't placed in is left out.
- Form answers, review notes and comments aren't sent with the board, because it sends every team again on each change. They load when a team's application is opened, which needs `league_application_reviewer`.
- A team with no application has no review details. In a season with no application form, no team has.
- A dropped team keeps its details, but isn't counted for players on two teams.
- All of it updates live, like the review status.

## Sorting

- Drag a card into a lobby, between two cards or back to its list, or use the card's move menu (keyboard and touch).
- A team is held for 30 seconds while someone drags it. Everyone else sees who is moving it and can't move it. A hold from a closed tab lapses on its own.
- Every move is logged. A move can be undone while the team is still where that move put it, once.
- Undoing a move puts the team back in the lobby it came from, or on its list. If that lobby's order has changed since, the team goes straight below the team it was below. If that team has left the lobby, it goes straight above the team it was above. If both have left, it goes to the bottom. A team that was first goes back to the top. If the lobby has been removed, the undo is refused.

## Seed by ELO

- Re-sorts the round by combined ELO, strongest in Lobby 1, after asking. Teams already in a lobby keep a place, but may move within their lobby or to another one. They never go back to a list.
- Fills the remaining spots with unplaced accepted and pending teams, strongest first. Teams that don't fit stay on their lists. Waitlisted teams are included only if already placed. Rejected and dropped teams are never used to fill a spot.
- Unplaced teams with no ELO are left out, and admins place them by hand.
- A placed team that has dropped or been rejected is re-sorted like the others, and stays flagged until an admin moves it.
- A placed team with no ELO stays in its lobby; the others are sorted around it.
- Refused while someone else is holding a team.
- If someone moves a team or changes the lobbies while the seed is running, it saves nothing, reads the board again and re-sorts it, so their change counts. If that happens three times in a row, the seed stops, leaves the board as it is and says "The board changed, try again".

## Seed by previous division

- Re-sorts the round by the team's average previous division, best first, with ties in signup order. The average is the one the [review page](application-review.md) shows: over returning players only, with Division 1 the best.
- It follows the same rules as Seed by ELO: placed teams keep a place, unplaced accepted and pending teams fill the open spots, and waitlisted teams count only if already placed. Rejected and dropped teams never fill a spot.
- A team with no returning players stays in its lobby if it's placed, and is left for admins to place by hand if it isn't.
- It's refused, and tried again, in the same cases as Seed by ELO. The history says which of the two was used.

## Publish and reopen

- Publishing freezes the round. It says how many accepted teams are still unsorted, and doesn't block on it.
- Each publish saves a **record**: every placed team, its lobby, the lobby's name and its division. Reopening and republishing adds a new record and keeps the old ones.
- A team's division is its lobby's division in the latest round, in round order, whose latest record has the team in it. So if a round is published again without a team, its division comes from the latest earlier round it was in. A pending team has been placed once it's in any record this season, even one that was later replaced. Those rules belong to [sub requests](sub-requests.md#sending-a-request-shared) and [signup change requests](signup-change-requests.md#pending-teams-in-a-lobby); core gives them one method for each.

## Export

- Copies one lobby or all of them, from the round on screen, as rows for Google Sheets (lobby, place, team, ELO, players and Discord IDs), or downloads a CSV. Cells that a spreadsheet would read as a formula are made safe. Discord IDs in the CSV are written as `="…"`, so spreadsheets keep every digit and a copied cell is just the ID.
- **Copy for /role-assign:** on a published round, each lobby (and "all lobbies") has a button that copies its players' Discord IDs, separated by spaces, for the bot's `/role-assign` command, which takes IDs split by spaces or commas. Discord limits a command's text to 6,000 characters (about 300 IDs), so a longer list is copied in parts, each under the limit, with a note saying how many parts there are. Players with no Discord ID are left out and listed. The same how-to as the [season Discord ID lists](../features/season-discord-id-lists.md) shows beside the button.

## Live updates and failures

- Live updates are relayed through the Worker, as on the [application review](application-review.md) page: the browser never subscribes to Hasura itself, the Worker rechecks Discord roles every 5 minutes, and heartbeats catch a connection that dies silently.
- The board updates within a few seconds for everyone when anyone moves, holds, publishes, starts a round or saves a review. If the connection drops, the page says so and keeps retrying; every write is checked by core, so nothing is lost.
- Two admins grab one team: one wins, and the other is told who has it. Two "start next round" at once: one wins. A move racing a publish: a database trigger refuses it.
- A move, an undo, a seed or a change to the lobbies is saved only if the board hasn't changed since it was read. If it has, it's worked out again from the new board, so both admins' changes count. It's refused if it's no longer possible, for example because someone else removed that lobby. After five tries (three for a seed) it stops, changes nothing and says "The board changed, try again".
- Holds are checked again as a move, an undo or a seed is saved, so a hold that starts just before counts.
- The history entry is saved together with the change: a refused change leaves none.
- Someone who loses `league_admin` mid-session: they can still open and change the board for up to a minute, because the Worker caches Discord roles for 60 seconds. After that every request is refused. The live board stops within about 6 minutes: the Worker rechecks roles every 5 minutes, and a check can still see the cached ones.

## Data

- New tables for rounds, placements (team, lobby, fractional rank, so a move writes one row), holds, lobbies (name, division), publish records and the change log. Only adds tables.
- Writes go only through the Worker and core's lobby board service.

## Rollout and testing

- Core, the migration and the website ship together, behind a feature flag that is on in dev and in production. Try it on dev.vesa.gg before the website goes to production, since the board is live there as soon as it does.
- It must be live before [sub requests](sub-requests.md#rollout-and-testing), which go live before Season 16's first placement day (January 4, 2027).
- Unit tests in core and the website; end to end against a local Hasura with two admins in Chrome.

## Future work

- [Undoing a seed](../features/lobby-board-undo-seed.md).
- Writing the Rosters sheet "DIV n" tabs from a published round, or assigning Discord roles straight from the board instead of through `/role-assign`.
- Scrim MMR as another skill signal.
- Sub requests on a placement day taking the division from that day's round (on the sub requests branch).
- Roster changes not depending on the board for a team's division.

## Open questions

None.
