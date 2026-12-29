# Application review

_Status: approved (2026-12-26) and built. Rules and details: [the spec](../specs/application-review.md). [The review spreadsheet](application-review-spreadsheet.md) replaces the list and takes the affinity score off the page._

_Depends on: [signup change requests](signup-change-requests.md) (built). It owns review status, the signup history, and flagging an application that changed since its last review. This feature shows those things and links to their rules instead of repeating them. It ships together with the signup part of [players on two teams](players-on-two-teams.md)._

## Problem

Teams applying to VESA League answer an application at signup. Core can already store a review (status, one VESA affinity score, notes), but reviewers have no page to do it on. Today the only way is to edit the database by hand.

Several admins review at the same time, around the priority deadline and again around placements. Without help, two of them open the same team, one save gets refused as stale, and the argument about who decided what happens in Discord with no record.

"Pending" also means two things. The Head of League won't accept some teams until after placements, so a pending team may be one nobody has looked at yet, or one that was read and deliberately held to see how it plays.

## Users

- **Application reviewers (`league_application_reviewer`):** League Admin, Head of League, and the roles that hold every permission. They read applications, discuss them and set the review.
- **Head of League:** makes the final call on borderline teams, often after placements.
- **Teams:** not users of this page. They keep seeing only their review status on My Application, never scores, notes or comments.

## Goals

**Must have**

- One page that lists a season's applications with their review status, score and whether the team signed up late, and opens any one to read its answers and players.
- Reviewers can find applications by review status, answers, team name and player name. How the page does that is in VESAWeb's [review page spec](https://github.com/vesa-gg/VESAWeb/blob/main/docs/specs/application-review.md).
- Set the review (status, score, notes). A save never overwrites an answer edit or another reviewer's save made since the page loaded (already a core rule).
- Show when an application changed since its last review, with its previous status and what changed, using the signup change requests rules.
- Flag an application whose team has an open signup change request, and show what it would change.
- Flag an application with a player who's on another active team this season.
- Comments per application: a plain-text discussion thread, separate from the review notes. Authors can delete their own comments; the text goes, and "Comment deleted" stays in its place with who and when. Comments can't be edited.
- Comments are for reviewers only. League admins can also see an application's history, including the scores and notes recorded in it. Teams see none of it.
- A history per application that answers "who decided this, and when": the submission, the team's changes, every review, and changes to the placements flag. Team changes stay in the signup history; reviews get their own log; the page shows both in time order.
- Any reviewer can set any status, as long as the change is in the history.
- This page is the only place that sets review status. League admins can open a team's application here from the lobby board, so they have the answers in front of them when they change its status.
- The list updates on its own as other reviewers work, without reloading.
- A "revisit after placements" flag on a pending application, so reviewers can tell a team held to see how it plays from one nobody has read yet. It stays pending; the four review statuses don't change.

**Nice to have**

- See who else is reviewing an application right now, so two reviewers don't work on the same team, with a way to take over.
- Bulk actions, for example accepting several teams at once.
- Export the season's applications with their reviews to a sheet.

## Non-goals

- Notifications to teams or admins about a review decision. Same as signup change requests: a later feature.
- Writing review data to the signup sheet. The sheet stays a backup of the signup only.
- Editing the application form. That's its own feature (form editor, deferred).
- Placing teams in lobbies. That's the lobby board; the board shows review status but can't change it.
- Automatic scoring. The score stays a reviewer's judgment.
- Several people typing in the same notes at once (live co-editing). Comments cover discussion.

## Open questions

None.
