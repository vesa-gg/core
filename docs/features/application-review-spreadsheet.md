# Application review spreadsheet

_Status: approved (2026-12-29). Core's part is built; the website's isn't yet. [Clickable prototype](https://claude.ai/artifact/UnjDw2e73DsiJdRqpke6ww), with made-up teams._

_Changes the page from [application review](application-review.md) (built). Anything this brief doesn't mention stays as [the spec](../specs/application-review.md) says._

## Problem

About 160 teams have applied so far this season, and that number can grow. Reviewers have two jobs: deciding which teams are a good fit for the league, and comparing teams by skill. The order changes from season to season. This season every team plays placements first, and reviewers then remove the teams that aren't a good fit.

Both jobs mean looking across many teams at once, but the review page shows one application at a time, so reviewers do this work in a separate sheet.

## Users

- **Application reviewers (`league_application_reviewer`):** the same people as today, with the same permission.
- **Teams:** not users of this page. They still see only their review status.

## Goals

- **Two sheets replace the sidebar list**, one row per team. Reviewers can use them in any order, and neither depends on the other. The page opens on the sheet the reviewer used last on that device. Any heading with something to sort by sorts its sheet.
  - **Who gets in:** most returning players first, then signup order. Shows returning players, signup order, scheduling conflicts, notes, comments, status, and the players with their previous divisions.
  - **Compare skill:** strongest average previous division first. Shows that average, each player with their previous division, rank and Overstat link, notes, comments, returning players, expected division and status.
- **The review note shows in both sheets,** the full application and the comparison. It stays as it is today: one shared note per application that any reviewer can change, edited in the full application and saved with the status.
- **Comments in the sheet.** Read and add them on a team's row while sorting. "Only my comments" hides everyone else's comments, not the teams. In the full application, a reviewer can comment on a particular answer. Problem history goes in the note or comments; it has no field of its own.
- **Compare.** Tick teams on either sheet and see them side by side. The Compare button stays in view above the sheet. On Compare skill, "Ticked teams first" puts them at the top, and is on by default.
- **Choose columns.** Every signup detail and every question on the season's form can be a column. Each sheet's choices are remembered on that device, and "Back to default" undoes them.
- **The full application is its own page**, opened from the team name, with the status, comments, and Previous and Next in the sheet's current order. Going back returns to the same place in the sheet.
- **Status is changed only in the full application**, with a Save button as today.
- **Warnings always show** as small labels under the team name: "changed since review", "open change request", "player on two teams" and "late signup". The "revisit after placements" mark shows there too, as it does in today's list.
- **The affinity score is hidden everywhere**, including the application's history and the lobby board. Stored scores are kept.
- **Today's filters and search stay**, plus a filter by number of returning players. Search also covers notes and comments.
- **Everything else on the live page stays:** live updates, late signup marks, open change requests, "changed since review", revisit after placements, players on two teams, the history and log, and what happens when a team changes its roster or drops.

## Non-goals

- ELO. It isn't shown on this page, though core sends it.
- Saving column choices to a reviewer's account. They're saved per device.
- Placement results from Overstat. That's a later feature; for now there's a link per player.
- Comments from earlier seasons.
- Putting teams into lobbies. That's the [lobby board](lobby-board.md).
- Seeing who else is reviewing a team. The page doesn't have this today.

## Rules and edge cases

- **Average previous division** counts returning players only: those who gave a previous division at signup. It's shown to one decimal, and Division 1 is the strongest. Ties go in signup order. Teams with no returning players have no average and always sort last, in signup order.
- **Rows don't jump.** Ticking a team, or someone else's change, updates a row where it is. Rows move only when the reviewer opens a sheet, sorts or filters. A new team is added at the bottom until then.
- **Reviewing after placements** needs no new rules. Pending teams can already be placed in lobbies, and reviews have no deadline. A team rejected after it has played stays in its lobby, flagged, until an admin moves it or the next round starts (see [the lobby board spec](../specs/lobby-board.md)).
- **Ticks** belong to one reviewer. They stay while they sort, filter, switch sheets and open applications, and are cleared when they reload or change season. A ticked team that a filter hides is still in the comparison. A ticked team that drops is unticked, and the page says so. There's no limit; a wide comparison scrolls sideways.
- **A half-written comment** survives live updates and sorting, and stays with an error message if saving it fails. The page asks before leaving an application with an unsaved status, note or comment, as today.
- **Two reviewers changing the same note:** the second save is refused and keeps what they typed, as today, so nobody's text is lost.
- **Saving a note counts as a review,** as today. It clears "changed since review" and is recorded in the history.
- **A comment on an answer** is an ordinary comment that starts with the question. Comment rules don't change: 1 to 2,000 characters, no editing, and authors can delete their own, from the full application. Deleted comments don't show in the sheet.
- **A follow-up question a team wasn't asked** is blank in the sheet and left out of the full application. It shows "Not asked" only when comparing teams side by side, and only if another team in the comparison was asked it.
- **An optional question a team skipped** shows "No answer".
- **Saved columns that a season's form doesn't have** are skipped. If the browser can't save choices, the defaults show.
- **Links and the Back button:** each application keeps its own address, so the lobby board's link still opens it directly. The browser's Back button returns to the sheet.
- **On a phone** the sheet scrolls sideways, with the team name staying in view.

## What it needs

- **Core ([PR 26](https://github.com/vesa-gg/core/pull/26)), released first:** the signup details, a season's comments in one read, and the average previous division, worked out once for this page and the lobby board.
- **Website:** the new page, in place of the current list. When a note or comment changes, the page loads only that team's text. Sending all the text with every live update would be about 2 MB each time for 300 busy teams, against about 0.2 MB today. The unpublished "Team & Players" section is reused, without its ELO column. The score badge comes off the unpublished lobby board page.
- **No migration and no permission change.** Comments and scores are already stored, and a saved review sends the stored score back unchanged.

## What this changes in the current rules

The application review brief and spec, and [business rules](../business-rules.md), get updated with the build. Until the website is, the spec lists this under [approved changes](../specs/application-review.md#approved-change-the-spreadsheet):

- Both say a review is status, score and notes, and that the list sorts by score. The score goes; status and notes stay.
- The spec's search leaves out notes and comments. Its list doesn't show notes, and shows only how many comments there are.
- The [lobby board spec](../specs/lobby-board.md) shows the reviewers' score on each card. It goes.

## How we'll know it works

- Unit tests in core for the average (none, some and all players returning) and for loading a season's comments, without deleted ones.
- A run on local Nhost with 300 teams, well above today's number, and two reviewers: sort, comment and compare while the other reviewer comments, saves a status and a team edits.
- Reviewers get through a season's reviews, in whichever order they work, without their own sheet.

## Open questions

These only affect the website. To confirm before it's built:

1. **How much text does a row show?** A note can be 5,000 characters and a comment 2,000, so one busy team could fill the screen. _Recommended: the first three lines of the note and the two newest comments, with "Show all" to open up that row._
2. **Can the note be edited in the sheet?** _Recommended: no, only in the full application. Saving a note counts as a review, so a quick note from the sheet would clear "changed since review" without anyone reading the change. Comments are for quick notes while sorting._
3. **What happens to rejected teams in the sheets?** They stay in today's list, but this season reviewers will be rejecting teams as they go. _Recommended: they stay, with a "Hide rejected teams" switch, off by default and remembered on the device._
