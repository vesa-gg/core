# Spec: application review

_Status: approved (2026-12-26) and built, except [the spreadsheet](#approved-change-the-spreadsheet) (approved 2026-12-29), whose website part isn't built yet. Brief: [application review](../features/application-review.md). Builds on [signup change requests](signup-change-requests.md), which owns review status, `league_team_signup_history` and the "changed since review" flag. ADR: 0003 in VESAWeb (`docs/adr/0003-live-review-list-is-relayed-by-the-worker.md`), for relaying the live list through the Worker._

## Who

- **Reviewers (`league_application_reviewer`)** use the review page: read, comment, set reviews, set the placements flag. Any reviewer can set any status.
- **Lobby board admins (`league_admin`)** open a team's review from the board. They need `league_application_reviewer` to use it, which every role holding `league_admin` has today (migration `1797000000100`).
- **Teams** see only their review status on My Application, as today. Never scores, notes, comments, the placements flag or the review log.

Core checks the permission on every call. It sends reviewers everything it stores about an application, including fields the page doesn't use, and the website decides what to show. The one exception is the copy of each player's ELO saved at signup: it goes out of date, so reviewers only get the current one.

## The review list

- Shows one season's applications: team name, submitted date, [when it signed up](#late-signups), review status, score, comment count, the placements flag, the "changed since review" flag, the [open change request](#open-change-requests) flag, and the [player on two teams](#players-on-two-teams) flag. Teams that have dropped aren't shown.
- The season picker lists every season that has a form or applications, newest first. It opens on the season whose signups are open, otherwise the newest.
- **Filters:** review status (with counts), when it signed up, the placements flag, "changed since review", "open change request", "player on two teams", the answer to any choice or multi question, and a text search over team names, player names, players' previous team names, the team's three signup answers (Competitive Experience, scheduling conflicts and Anything Else?), and answers to the form's questions (including option labels). **Sort:** submitted date, score (unscored last) or team name.
- **Live:** the list updates within a few seconds when anyone reviews, edits, comments or sets the flag, when a change request is sent, withdrawn or decided, when a [roster change](roster-changes.md#approving-a-roster-change) is approved (added when [roster changes ship](roster-changes.md#rollout-and-testing)), and when a new team signs up. If the live connection drops, the page says so and keeps retrying; nothing is lost, since every save is checked by core.

## Late signups

- Each application shows when the team signed up: on time, after the priority deadline, or after the season started. Late ones are marked in the list and on the application itself.
- It compares the team's submission time with the season's priority deadline and start date, using the same rule core already applies at signup. Editing the application later doesn't change it.
- It isn't stored, so if an admin moves a season's dates, the marks follow the new dates.

## Reading an application

- **Team and players**, first, because they're entered on the signup form's own first step rather than as application questions:
  - Competitive Experience, Scheduling Conflicts and Anything Else?, under the names the signup form uses.
  - For each player: Rank, Previous VESA Division, Previous Season Team Name, Platform and Overstat Link. Core also sends their ELO, which the page doesn't show. It's the player's current one, read when the page loads the application.
  - How many of the three are returning players: those whose Previous VESA Division isn't "None", counted as on the signup sheet.
  - Their average previous division: over returning players only, with Division 1 the strongest, and none when nobody is returning. Core doesn't round it, so teams sort on the exact value; the page shows one decimal.
- Answers in form order, with follow-ups shown only when their condition is met (same rules as My Application).
- What changed since the last review, its previous status, and the team's full signup history: as defined in [signup change requests](signup-change-requests.md#review-status-and-history). This spec doesn't change those rules.
- Comments and the review log, merged with the submission and the signup history into one timeline, oldest first.
- Answers and the review on screen don't change while the reviewer reads. If the team edits or someone else saves, the page says what changed ("The team edited their answers", "Alex saved a review") and offers Reload. An unsaved draft is kept across the reload.

## Open change requests

- An application whose team has an open [signup change request](signup-change-requests.md#deciding-requests) is flagged in the list and on the application itself, so a reviewer doesn't decide on a roster or answers that are about to change.
- The application shows what the request would change, who sent it and when. It's read-only here: League admins still approve or deny it in their own queue.
- It's a flag, not a block. A reviewer can still save a review, and the request stays open.

## Players on two teams

- An application is flagged, in the list and on the application itself, when one of its players is on another active team this season. The flag names the player and the other team, shows both teams' review status, and links to the other team's application if it has one. A rejected application is flagged too, for now; the status shows the reviewer that it's rejected.
- It's a flag, not a block, except when [taking back a rejection](#setting-a-review) would make two active teams with the same three players. The rules are in the [players on two teams](players-on-two-teams.md) spec.

## Setting a review

- A review is status, VESA affinity score and notes, saved together. The existing guard stays: the save sends back the `updatedAt` and `reviewedAt` it loaded, and is refused if either moved ("reload and review it again"). It also sends back the [placements flag](#revisit-after-placements) as loaded, and is refused the same way if another reviewer has changed it since.
- Reviewers can set or change the review of any team that hasn't dropped, whatever its current status.
- Reviewing has no deadline. Reviewers can still change a review once signups have closed, and once placements have been played.
- Dropped teams can't be reviewed, as [today](../business-rules.md). Dropped is the team's own status (`league_teams.status`), separate from the review status: the team has left the season.
- The score is 1 to 10, whole or half points, or left empty. Core checks it.
- Taking back a rejection: rejecting a team frees its players to sign up on another team. If a reviewer changes a rejected team to any other status and one of its players is now on another active team this season, the page warns the reviewer, naming the player and the other team, and saves once they confirm. The team is then flagged (see [players on two teams](#players-on-two-teams)). If all three of its players are now together on another active team, core refuses the save instead: that would be the same team twice.
- A change takes effect for the team straight away on My Application, as today.
- Every saved review writes a review log entry (below), even when only the notes changed. A save that changes nothing is refused, unless the application changed since its last review: then the reviewer can confirm the review as it is, which clears the "changed since review" flag and is logged.

## Revisit after placements

- A yes/no flag on an application, for a team held to see how it plays. The lobby board can place any pending team, with or without the flag. The flag doesn't change the review status, and no other rule reads it (edit rules, the lobby board and roster changes never look at the flag).
- Only a pending application can have it. Any reviewer can set or clear it, on its own or with a review. Each change is logged.
- Setting or clearing the flag on its own doesn't move the application's `updated_at` or `reviewed_at`. Teams can't see the flag, so it must not refuse a team's unsaved edit or make its open change request stale. Another reviewer's unsaved review is still refused, because a review also checks the flag (see [setting a review](#setting-a-review)).
- It clears itself when the application's status changes from pending to anything else, and that's logged as part of the same entry.
- If a decided application goes back to pending because the team changed it, the flag starts unset.

## Opening a review from the lobby board

- The review page is the only place that sets review status, so whoever changes it has the answers in front of them. The lobby board shows each team's status but can't change it.
- Each team on the board links to its review: `/admin/applications` with that season and team already open. It opens in a new tab, so the board stays where it was.
- After a review is saved, the board shows the new status without a reload. What the board does with a team whose status changed, for example one already placed in a lobby, is the lobby board's rule, not this spec's.
- Someone without `league_application_reviewer` doesn't see the link.

## Comments

- A plain-text thread per application, 1 to 2,000 characters after trimming, with author and time. Separate from the review notes.
- Any reviewer can comment, on any application on the page.
- Authors can delete their own comments. The row stays, with its text wiped and `deleted_at` set in the same update, and the thread shows "Comment deleted" in its place with the author and both times. Deleted comments don't count in the list's comment count. Comments can't be edited. Nobody can delete someone else's comment.

## The review log

A new table, separate from `league_team_signup_history`. One entry per:

| Action | Records |
|---|---|
| Review saved | Reviewer; status, score and the full notes text before and after, so replaced notes can still be read; the placements flag before and after, whether the reviewer changed it or it cleared itself |
| Flag set or cleared on its own, without a review | Reviewer; whether it was set or cleared |

Entries are written in the same transaction as the change by database triggers. A review is logged only when `reviewed_at` changes, and a flag change on its own only when it doesn't. A team's own edit sets a reviewed application back to pending without touching `reviewed_at`, so it's recorded in the signup history and never logged as a review. Anyone changing a review with hand-run SQL must set `reviewed_at` and `reviewed_by_player_id` too, or it isn't logged; anyone changing the flag that way must set `revisit_changed_by_player_id`, or the log blames whoever changed it last. Existing applications get one backfilled entry for their latest review. The log is never edited or deleted, except with its application.

## Permissions

- All reads and writes on this page: `league_application_reviewer`, with one addition: League admins (`manage_signups_league`) can also read an application's signup history and review log. Every role holding that permission is also a reviewer today, so this only matters if it's ever granted on its own. The review log includes scores and notes, so they'd see those too.
- A reviewer who loses the permission mid-session: they can still read and save for up to a minute, because the Worker caches Discord roles for 60 seconds. After that every request is refused. The live list stops within about 6 minutes: the Worker rechecks roles every 5 minutes, and a check can still see the cached ones.
- The new tables have no Hasura role permissions. Only the Worker reads them, with the admin secret.

## Data changes

One migration, `1797000000500_league_application_reviews`:

- `league_team_applications.revisit_after_placements` (boolean, default false) and `revisit_changed_by_player_id`, who last set or cleared it, for the log entry.
- `league_application_review_log`, as above.
- `league_application_comments`: team, author, body, `created_at`, `deleted_at`. A check keeps the two in step: a comment has text or a `deleted_at`, never both or neither.
- Hasura metadata for the new columns, tables and relationships.

## Approved change: the spreadsheet

_Approved (2026-12-29). Core's part is built, the website's isn't yet. The rules are in the [brief](../features/application-review-spreadsheet.md); once the website is built, they replace the rules here that they change._

- Two sheets replace [the review list](#the-review-list), and each application opens on its own page.
- The VESA affinity score isn't shown anywhere, and nothing sorts by it. [Setting a review](#setting-a-review) sends the stored score back unchanged, so none is lost.
- Notes and comments show in the sheets, and the search covers both.

How the page gets the text:

- It loads every comment of the season at once (`listSeasonComments`), without deleted ones or teams that have dropped. Notes already come with the applications.
- The live list is the exception to sending everything: it carries no text, because it sends every team again on each change. When a team's `commentsChangedAt` moves, the page loads that team's comments again; when its `reviewedAt` moves, that application, for its note.

## Rules and edge cases

- **Two reviewers at once:** both can open and edit; the second save is refused as stale and keeps its draft. The live list shows the first save within seconds.
- **The team edits mid-review:** the reviewer sees the banner; a save is refused until they reload. If the team's edit saved directly, an application that was already reviewed goes back to pending, except a waitlisted team's edit after the season starts, which keeps it waitlisted. If it was an approved request, the review status stays (see [signup change requests](signup-change-requests.md#review-status-and-history)).
- **A roster change is approved mid-review** (added when [roster changes ship](roster-changes.md#rollout-and-testing), after this page): this can only happen once the season has started, for a team still being reviewed. The page says so ("A roster change was approved"), and a save is refused until the reviewer reloads, because the players changed. The review status stays, and the application isn't flagged as changed (see [approving a roster change](roster-changes.md#approving-a-roster-change)).
- **A new team signs up:** it appears in the live list, marked if it's late.
- **A team drops while a reviewer has it open:** it leaves the list, the page says the team has dropped, and saves and new comments are refused.
- **A dropped team is reinstated** (by hand in the database today): it's back on the page with its answers, review, comments and history as they were.
- **A season with no form:** not in the picker unless it has applications.
- **Huge seasons:** the list loads every application of a season at once (about 150 teams at most today).

## Website and bot

- Website: `/admin/applications`, a link in the account menu for reviewers, behind a feature flag (on in dev, turned on in prod in the [same release](#rollout-and-testing) as core). The Worker serves the routes and relays the live list, because the browser can't subscribe to Hasura itself: permissions come from Discord roles, which Hasura doesn't know, and the admin secret stays in the Worker. My Application is unchanged.
- Bot: nothing for this page. The league scrim prio fix that has to ship before or with it needs a bot release (see [rollout](#rollout-and-testing)).

## Rollout and testing

- Core, the migration and the website ship together, along with the signup part of [players on two teams](players-on-two-teams.md). That spec's [league scrim prio](players-on-two-teams.md#league-scrim-prio) fix, which needs a bot release, must ship before or with them. The page is turned on in production in that same release, so reviewers can see the two-team flag as soon as core stops refusing those signups. The lobby board branch drops its accept and waitlist moves, lets pending teams be placed, and adds the link to a team's review. This page ships before the lobby board, so there's always a page to set review status on.
- Tests: unit tests in core for every rule above (guard, late signup marks, score range, confirming an unchanged review, taking back a rejection when a player has joined another team (warned, then confirmed) or all three have (refused), flag clearing, the open change request and two-team flags, comment delete rules, log entries, and no review entry for a team's own edit). One full run on local Nhost with two reviewers in two browsers: review, stale save, team edit mid-review, opening a review from a team's link, comment and delete, flag set and auto-clear.

## Future work

The brief's nice-to-haves: see who else is reviewing with a way to take over, bulk actions, export to a sheet.

An announcement time: hold decisions until a set time, then show every team its result at once.

## Open questions

None.
