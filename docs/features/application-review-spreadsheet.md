# Application review spreadsheet

_Status: approved (2026-12-29) and built, in core 0.14.0. This brief covers what core provides. How the page looks and works is in [VESAWeb's brief](https://github.com/vesa-gg/VESAWeb/blob/main/docs/features/application-review-spreadsheet.md), which also says whether it's released. Changes [application review](application-review.md)._

## Problem

Reviewers look across many teams at once, to decide which are a good fit for the league and to compare them by skill. So the website needs every team's details, notes and comments together, instead of one application at a time.

## Users

- **Application reviewers (`league_application_reviewer`):** the same people as before, with the same permission.
- **Teams:** they still see only their review status. My Application isn't sent anything more.

## Goals

- **Core sends reviewers everything it has about an application, and the website decides what to show:** every signup detail, the answers, which version of the form they answered, and who last set or cleared "revisit after placements". The one exception is ELO: reviewers get each player's current one, read when the application loads, not the copy saved at signup.
- **A season's comments load together**, without deleted ones or those of teams that have dropped.
- **The average previous division is worked out once, in core**, for the review page and the lobby board.

## Non-goals

- Placement results from Overstat.
- Comments from earlier seasons.
- Saving reviewers' display choices.

## Rules and edge cases

- **Average previous division** counts returning players only: those who gave a previous division at signup. Division 1 is the strongest. A team with no returning players has none.
- **One shared note per application.** Any reviewer can change it, and it's saved with the status. Saving it counts as a review: it clears "changed since review" and is recorded in the history.
- **Two reviewers saving the same application:** the second save is refused.
- **Comments** are 1 to 2,000 characters and can't be edited. Authors can delete their own.
- **Affinity scores** already stored are kept. The website's new page doesn't show them, and sends them back unchanged when it saves a review.
- **Reviewing after placements** needs no new rules. Pending teams can play, and reviews have no deadline. A rejected team that has already played stays in its lobby, flagged, until an admin moves it or the next round starts (see [the lobby board spec](../specs/lobby-board.md)).
- **Live updates leave out note and comment text.** With it, each update would be about 2 MB for 300 teams, against about 0.2 MB without (worked out, not measured).
- **No migration and no permission change.**

## How we'll know it works

- Unit tests for the average (none, some and all players returning) and for loading a season's comments.
- My Application gets nothing new.

## Open questions

None.
