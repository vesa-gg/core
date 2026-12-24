# Signup change requests

_Status: approved (2026-12-16). ADRs: [0001](../adr/0001-signup-changes-after-deadline-are-requests.md), [0002](../adr/0002-changed-applications-go-back-to-review-with-history.md), [0003](../adr/0003-requests-are-guarded-by-the-version-they-were-made-against.md), [0004](../adr/0004-signup-permissions-are-split-into-scrims-and-league.md), [0005](../adr/0005-player-details-are-saved-even-when-a-signup-edit-is-refused.md), [0006](../adr/0006-only-new-players-must-be-in-the-league-discord.md)._

_Approved change, not built yet (signed off 2026-12-24): [edits after the season starts](#approved-change-edits-after-the-season-starts), [ADR 0011](../adr/0011-edits-after-the-season-starts-depend-on-review-status.md). Everything outside that section describes what's built today, except the roster change limit (part of the [sub and roster change draft](sub-and-roster-change-approval.md)) and Future work._

## Problem

League placements start when a season's priority signup window ends. A team can change its own signup on the website until then. After the deadline the only route is "ask in Discord", so late changes aren't tracked and admins have no single place to see them, approve them or turn them down. Admins need to control every change to a signup once placements start. Reviewers need to know when an application they already reviewed has changed, and what changed.

## Users

- **Team players:** any of the team's three players. They edit their own signup and send change requests.
- **League admins (`manage_signups_league`, ADR 0004):** they approve or deny change requests.
- **Application reviewers (`league_application_reviewer`):** they see changed applications come back for review, with what changed.

## Requirements

### Must have

**Changing a signup**
- **Before the priority deadline (inclusive):** any of the three players can change team details, the roster (including taking themselves off) and application answers. The change saves straight away.
- **From the deadline until the season starts:** a change goes through the same checks, then is stored as a request for an admin.
- **After the season starts:** a team can't start a new request. It can only edit or withdraw a request it already has. New changes go through sub requests and roster changes.
- A team has at most one open request. Editing it, or sending a new one, replaces it. The old version is kept as "replaced".
- Any of the team's players can withdraw the team's open request.
- The team sees its open request, who sent it, when, and the outcome of its past requests, including any deny note.

**Deciding requests**
- Admins with `manage_signups_league` list a season's requests. Each one shows the signup before (as it was when the request was made), the requested signup, and the signup as it is now.
- An admin approves or denies a request with an optional note. Both stay possible after the season starts.
- **Sheet backup:** every saved change (a direct edit, or an approved request) rewrites the team's row in its season's signup sheet from column B. Column A, the submission time, is kept. This works even after signups close. The row is found by the team's name before the change. If several rows have that name, the three Discord IDs pick between them. This matching is brittle, since a team renamed in the sheet won't match, but it's kept as built. Pending requests don't touch the sheet.
- Approval is refused if the signup changed after the request was made (ADR 0003). Approving re-checks the roster rules, including that no player is on another team. If applying fails, the request goes back to pending and the admin sees why.

**Review status and history (ADR 0002)**
- Every change to a signup, whether a direct edit or an approved request, records an entry in `league_team_signup_history`. The entry holds who made it, when, how (edit or approved request), the full signup before and after, which fields changed, and the application's review status before the change.
- When a team changes an application that has already been reviewed, it goes back to **pending**.
- Before the save, the team is clearly warned, for example: "Your application was Accepted. Saving these changes sends it back for review." The team must confirm. Core tells the website when to warn (`editResetsReview`).
- A save or request that changes nothing is refused.
- In the review queue, a changed application is flagged with its previous status and everything that changed since the last review, compared against the version that was last reviewed.
- An application changed by an **approved request** keeps its review status, because an admin has already looked at the change. It is still flagged for reviewers with what changed.
- Admins and reviewers see the full history. Teams see their own requests and their outcomes, but not reviewers' scores or notes.

### Nice to have

- A polished before/after diff view in the admin queue and the review queue. The underlying data is a must.

## Non-goals

- Notifications of any kind (Discord or DM): to admins on a new request, to the team on a decision, or to a player who is taken off a team. This is a later feature.
- Change history or marking of changed rows in the sheet. History lives in Nhost only.
- A way to drop a team in the app, for a team or an admin. Today `league_teams.status` is set to dropped by hand in the database. Once a team is dropped, its players can sign up again on a new team while signups are open.
- An admin tool to edit a signup directly, and an undo button. Admins fix mistakes with a new change.
- Teams that signed up without an application. They stay "ask an admin in Discord".

## Rules and edge cases

- Late signups (made after the deadline) can only change their signup through requests, and one made after the season starts can't be changed at all. The approved change below replaces this for teams that aren't accepted.
- Concurrent edits are each guarded by the version as it was loaded. A stale save is refused with "reload and try again".
- Dropped teams can't edit, request, or have a request approved. Their players can sign up on a new team; if that happens after the prio deadline, it's a late signup.
- A player taken off a team (by a teammate's edit or an approved request) loses access to its signup right away.
- If the sheet row can't be matched (see Sheet backup above), the Nhost change still lands. The failure goes to the Worker's alert sink, and an admin fixes the row by hand.
- The public teams list only changes once a change is saved or approved. Pending requests don't show there.
- **League Discord membership (ADR 0006):** a new signup needs all three players in the League Discord. An edit or request only needs players new to the team. A player already on the team can stay after leaving the Discord, so the team can still change anything and replace them. Approving doesn't check, but admins see a request's new players who aren't in the Discord. This applies to every client: the website follows it, and the bot no longer takes signups.
- **Placement roster changes and the league's limit:** (not built yet) approved requests that changed the team's players, last sent while it was accepted and before the regular season begins, count together as 1 of the season's roster changes, along with any roster changes sent by then, as the league rules say for placements. The regular season begins with the first regular match day, not at the season start, which is day one of placements. Requests sent while a team is pending, waitlisted or rejected don't count. Renames, answer fixes and direct edits before the deadline don't count. See [sub and roster change approval](sub-and-roster-change-approval.md) (draft).
- A player's ELO isn't treated as a signup change. A save may update it, but it isn't recorded in the history or shown in a request's diff, and an edit that changes only ELO counts as no change.

## Rollout and testing


- Core, the Nhost migration and the website (the team's edit page with its warning and request state, the admin request queue, and the review-queue flag) ship together. The bot needs no changes.
- Testing: unit tests in core, plus one full run on local Nhost with a season whose deadlines are moved around the current time. The run covers edit, request, replace, withdraw, approve, deny, a stale request, and the review flag.

## Approved change: edits after the season starts

_Signed off (2026-12-24), not built yet. [ADR 0011](../adr/0011-edits-after-the-season-starts-depend-on-review-status.md) replaces ADR 0001 once this is built._

**Problem.** Signups stay open long after a season starts, but a signup can't be changed once it has. A team that is still pending or waitlisted then can't fix its answers or roster, and it can't sign up again either, because its players are already on a team. A rejected team can't fix its application, only sign up again from scratch. A team that signs up after the start is locked as soon as it submits. Editing the signup is the better route for them, though the planned sub and roster change requests stay open to them too.

**Who can change what.** From the priority deadline on, by review status:

| Application | Deadline until the season starts | Season start until signups close | After signups close |
|---|---|---|---|
| Pending | Request (as today) | **Saves right away** | Closed |
| Waitlisted | Request (as today) | **Request** | Closed |
| Accepted | Request (as today) | Closed: sub request or roster change (as today) | Closed |
| Rejected | Request (as today) | **Request** | Closed |

Before the priority deadline nothing changes: every team saves directly.

**Rules**
- **Direct saves after the start** work like edits before the deadline: the same roster, Discord and answer checks, an entry in `league_team_signup_history`, and a rewrite of the team's sheet row. The application stays pending.
- **A request that's open when the season starts stays a request**, for a pending team too. Admins can approve or deny it as usual. Until signups close, the team can change it (which updates the request, not the signup) or withdraw it. Once it's decided or withdrawn, the table applies: a pending team saves directly again.
- **Once signups close, nobody can change a signup or an open request,** whatever the review status, and even if signups close before the season starts. The team can still withdraw an open request, and admins can still approve or deny it. Today an open request can be changed at any time.
- **Approving a request doesn't change the review status,** as today: a waitlisted team stays waitlisted and a rejected team stays rejected. The application is flagged as changed in the review queue, and a reviewer decides whether to change its status.
- **Repeated requests from a rejected team:** a team can only have one open request, so it never takes up more than one place in the queue. If a team keeps sending changes that will never be accepted, admins can leave its request open instead of denying it: anything more it sends replaces that request.
- **Sub and roster change requests stay open to pending, waitlisted and rejected teams** once they're built ([draft](sub-and-roster-change-approval.md)). Editing the signup is the preferred route, but a roster change request gets to the same result. If a signup change has already moved the players a roster change swaps, approving that roster change is refused.
- **Only player changes made while accepted count toward the season's roster change limit.** Changes made while pending, waitlisted or rejected don't, whether they're direct saves, approved signup requests or roster changes. A team without an application has no review status, so its roster changes count as if it were accepted. What matters is the team's review status, and the date, when the request was last sent; editing a request sends it again. So a request sent while waitlisted doesn't count, even if the team is accepted before it's approved. If the team edits it after being accepted, it counts: as part of the one placement change if that's before the regular season begins (the first regular match day, not the season start), or as a change of its own if it's after. A request sent before the regular season begins and not edited since stays part of the placement change, even if it's approved later.
- **The season can't start before the priority deadline.** Season setup refuses those dates, so a team is never under two rules at once.
- **Renames:** team names lock after Placement Day 1 for accepted teams. Core doesn't check it: admins apply it when deciding requests. Pending teams are exempt, since they can't be placed in a lobby.
- **The team is told what a change will do before making it:** saved right away, sent to League admins as a request, or closed and why. My Application and the edit page both say so.
- **If a reviewer decides while the team is editing,** the save is refused with "reload and try again", as today. After reloading, the page shows what a change does under the new status. For example, a team that was just waitlisted sees that its change will be a request.

**Out of scope:** what happens before the season starts (except when signups close first), admins editing a signup directly, and notifications.

**What it touches when built**
- Core: `LeagueService.editMode` takes the review status and the signup end date, and its "closed" reasons cover the new cases. `LeagueApplicationService.editTeamApplication` (answers only) refuses every edit after the priority deadline, so it needs the same rules or should be removed if nothing uses it. Season setup (`LeagueSeasonService`) refuses a start before the priority deadline. No migration, but any existing season with those dates must be fixed.
- Website: My Application decides "edit" from the priority deadline alone, so it needs core's edit mode after the season starts. The edit page's text says "until the priority deadline" and "placements have started", which won't fit direct saves or requests after the start.
- Bot: nothing.
- Tests: each cell of the table, an open request across the season start and across signups closing, and a review decided mid-edit.

**Open questions:** none.

## Future work

- **Proposed: block an identical roster from signing up again after a rejection.** A rejected team should edit its signup, not sign up again. Today the signup check (`activeLeagueTeams` in `src/db/db.ts`) ignores rejected teams, so the same three players can sign up again, even under the same name. That leaves two sheet rows that match on name and Discord IDs, so sheet backups for the new team fail with an alert. Proposal: refuse a signup whose three players match a rejected team's roster this season. Players from a rejected team can still join different teams, as #15 intended. This is a separate bugfix branch. Build it with or after the approved change above: until then, a rejected team can't edit its signup once the season starts, and the block would lock it out.
- **Proposed: read team ELO live.** ELO is copied onto the signup when it's saved, so it goes out of date. It would be better to query each player's current ELO when it's shown, rather than store it with the signup.

## Open questions

None.
