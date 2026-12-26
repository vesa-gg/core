# Spec: application review

_Status: approved (2026-12-26), not built yet. Brief: [application review](../features/application-review.md). Builds on [signup change requests](signup-change-requests.md), which owns review status, `league_team_signup_history` and the "changed since review" flag. ADR: one in VESAWeb, for relaying the live list through the Worker (to be written)._

## Who

- **Reviewers (`league_application_reviewer`)** use the review page: read, comment, set reviews, set the placements flag. Any reviewer can set any status.
- **League admins on the lobby board (`league_admin`)** open a team's review from the board. They need `league_application_reviewer` to use it, which every role holding `league_admin` has today (migration `1797000000100`).
- **Teams** see only their review status on My Application, as today. Never scores, notes, comments, the placements flag or the review log.

Core checks the permission on every call. The website only decides what to show.

## The review list

- Shows one season's applications: team name, submitted date, [when it signed up](#late-signups), review status, score, comment count, the placements flag, and the "changed since review" flag. Teams that have dropped aren't shown.
- The season picker lists every season that has a form or applications, newest first. It opens on the season whose signups are open, otherwise the newest.
- **Filters:** review status (with counts), when it signed up, the placements flag, "changed since review", the answer to any choice or multi question, and a text search over team names, player names and answers (including option labels). **Sort:** submitted date, score (unscored last) or team name.
- **Live:** the list updates within a few seconds when anyone reviews, edits, comments or sets the flag, and when a new team signs up. If the live connection drops, the page says so and keeps retrying; nothing is lost, since every save is checked by core.

## Late signups

- Each application shows when the team signed up: on time, after the priority deadline, or after the season started. Late ones are marked in the list and on the application itself.
- It compares the team's submission time with the season's priority deadline and start date, using the same rule core already applies at signup. Editing the application later doesn't change it.
- It isn't stored, so if an admin moves a season's dates, the marks follow the new dates.

## Reading an application

- Answers in form order, with follow-ups shown only when their condition is met (same rules as My Application), and the three players.
- What changed since the last review, its previous status, and the team's full signup history: as defined in [signup change requests](signup-change-requests.md#review-status-and-history). This spec doesn't change those rules.
- Comments and the review log, merged with the signup history into one timeline, oldest first.
- Answers and the review on screen don't change while the reviewer reads. If the team edits or someone else saves, the page says what changed ("The team edited their answers", "Alex saved a review") and offers Reload. An unsaved draft is kept across the reload.

## Setting a review

- A review is status, VESA affinity score and notes, saved together. The existing guard stays: the save sends back the `updatedAt` and `reviewedAt` it loaded, and is refused if either moved ("reload and review it again").
- Reviewers can set or change the review of any team that hasn't dropped, whatever its current status.
- Reviewing has no deadline. Reviewers can still change a review once signups have closed, and once placements have been played.
- Dropped teams can't be reviewed, as [today](../business-rules.md). Dropped is the team's own status (`league_teams.status`), separate from the review status: the team has left the season.
- The score is 1 to 10, whole or half points, or left empty. Core checks it; today it takes any number.
- Taking back a rejection: rejecting a team frees its players to sign up on another team. If a reviewer changes a rejected team to any other status and one of its players is now on another active team this season, core refuses the save until the reviewer confirms. The warning names the player and the other team.
- A change takes effect for the team straight away on My Application, as today.
- Every saved review writes a review log entry (below), even when only the notes changed. A save that changes nothing is refused, unless the application changed since its last review: then the reviewer can confirm the review as it is, which clears the "changed since review" flag and is logged.

## Revisit after placements

- A yes/no flag on an application, for a team held to see how it plays. It doesn't change the review status, and no other rule reads it (edit rules, the lobby board and roster changes go by status only).
- Only a pending application can have it. Any reviewer can set or clear it, on its own or with a review. Each change is logged. Changing only the flag doesn't make another reviewer's unsaved review stale.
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
| Review saved | Reviewer; status, score and the full notes text before and after, so replaced notes can still be read; whether the placements flag cleared |
| Flag set or cleared | Reviewer |

Entries are written in the same transaction as the change (a database trigger for reviews, so hand-run SQL is logged too). Existing applications get one backfilled entry for their latest review. The log is never edited or deleted, except with its application.

## Permissions

- All reads and writes on this page: `league_application_reviewer`.
- A reviewer who loses the permission mid-session: every save is refused at once, and the live list stops within 5 minutes (the Worker rechecks roles).
- The new tables have no Hasura role permissions. Only the Worker reads them, with the admin secret.

## Data changes

One migration, numbered after main's latest (for example `1797000000400`):

- `league_team_applications.revisit_after_placements` (boolean, default false).
- `league_application_review_log`, as above.
- `league_application_comments`: team, author, body, `created_at`, `deleted_at`. A check keeps the two in step: a comment has text or a `deleted_at`, never both or neither.
- Hasura metadata for the new columns, tables and relationships.

The draft branch `feature/league-application-review` is reworked to this spec: its claim columns and its `answers_edited` events are dropped (the signup history covers team changes), and its migration is renumbered.

## Rules and edge cases

- **Two reviewers at once:** both can open and edit; the second save is refused as stale and keeps its draft. The live list shows the first save within seconds.
- **The team edits mid-review:** the reviewer sees the banner; a save is refused until they reload. The application goes back to pending under the signup change requests rules.
- **A new team signs up:** it appears in the live list, marked if it's late.
- **A team drops while a reviewer has it open:** it leaves the list, the page says the team has dropped, and saves and new comments are refused.
- **A dropped team is reinstated** (by hand in the database today): it's back on the page with its answers, review, comments and history as they were.
- **A season with no form:** not in the picker unless it has applications.
- **Huge seasons:** the list loads every application of a season at once (about 150 teams at most today).

## Website and bot

- Website: `/admin/applications`, a link in the account menu for reviewers, behind a feature flag (on in dev, off in prod until launch). The Worker serves the routes and relays the live list, because the browser can't subscribe to Hasura itself: permissions come from Discord roles, which Hasura doesn't know, and the admin secret stays in the Worker. My Application is unchanged.
- Bot: nothing.

## Rollout and testing

- Core, the migration and the website ship together. The lobby board branch drops its accept and waitlist moves and adds the link to a team's review; either feature can ship first, and the link waits for this page.
- Tests: unit tests in core for every rule above (guard, late signup marks, score range, confirming an unchanged review, taking back a rejection, flag clearing, comment delete rules, log entries). One full run on local Nhost with two reviewers in two browsers: review, stale save, team edit mid-review, opening a review from a team's link, comment and delete, flag set and auto-clear.

## Future work

The brief's nice-to-haves: see who else is reviewing with a way to take over, bulk actions, export to a sheet.

An announcement time: hold decisions until a set time, then show every team its result at once.

## Open questions

None.
