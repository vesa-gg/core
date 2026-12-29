# Business rules already in core

_Written 2026-12-18, last updated 2026-12-28, from core's code. This is a map of what's built, so new feature briefs can build on it. Where a spec or ADR covers an area in depth, it's linked; the code is the final word._

## Who can do what (permissions)

- Permissions belong to Discord roles (`role_permissions`). A player has a permission if any of their roles grants it. There are no per-season or per-lobby grants yet (`PermissionScope` is accepted but ignored).
- CEO, Head of Tech and Head of Operations hold every permission on both servers.
- `scrim_admin`: create scrims, scrim bans and prio. `scrim_staff`: compute and close scrims.
- `manage_signups` (being renamed `manage_signups_scrims`, [ADR 0004](adr/0004-signup-permissions-are-split-into-scrims-and-league.md)): see scrim signups with MMR, change any team's scrim signup, sign up a player missing Overstat, ignore roster lock.
- `manage_player_links`: see and set other players' Overstat links.
- `league_admin`: league admin commands. `manage_seasons`: create and edit seasons. `manage_signups_league`: approve or deny signup change requests, read an application's signup history and review log. `league_application_reviewer`: edit forms, read, comment on and review applications.
- `lobby_host` and `moderator` exist but no code checks them.
- `manage_permissions`: grant and revoke. You can only grant or revoke a permission you hold yourself, and the last role holding `manage_permissions` can't lose it.

## Players

- `players` is a directory of each Discord ID's latest name, Overstat ID and ELO. Signups, subs and bans refresh it. A signup or signup edit can refresh it even if it's then refused, for example because another team has the same three players ([ADR 0005](adr/0005-player-details-are-saved-even-when-a-signup-edit-is-refused.md)). A sub request that fails core's checks writes nothing. Writing to it never puts anyone on a team.

## Scrims

- A scrim is tied to a Discord channel and has a type: regular, tournament or league.
- **Signing up:** exactly three different players; team names unique within the scrim; a player can only be on one team in a scrim. Players must have Overstat linked unless the `require_overstat_for_signup` setting is off or the person signing up has `manage_signups`. Scrim-banned players are refused. All three must be in the scrim Discord, even when someone with `manage_signups` signs them up. Core can't check that, so the bot does (since v2.3.1).
- **Changing a team:** a player on the team, or someone with `manage_signups`, can replace a teammate, rename the team, or remove the signup. A sub must not be on another team, must have Overstat, must not be banned, and must be in the scrim Discord (the bot checks). After roster lock (default 2 hours before the scrim, set in `lobby_event_times`) only `manage_signups` can sub.
- **Ordering:** teams sort by prio (high first), then signup time. The main list is the largest multiple of the lobby size (at least one lobby); the rest is the waitlist.
- **Lobby seeding:** with at least two full lobbies, main-list teams are seeded by average player MMR, strongest first; teams missing MMR go first so admins place them by hand.
- **Compute and close:** `scrim_staff` computes a scrim from Overstat links (one per lobby), saves stats, and backs up each lobby's JSON to Hugging Face. A failed upload only raises an alert. Closing is `scrim_staff` too.

## Prio and bans

- **Prio:** `scrim_admin` gives players a prio amount and reason for a date range (through the whole last day, Eastern time), and can expunge it. A team's prio comes from its players; any negative entry makes the player negative. Players with the scrim pass role get +1 in regular scrims. Tournaments ignore prio.
- **League scrims:** positive prio is ignored. Teams are tiered by how many players come from one league team: 3/3 from one team is tier 5, 2+1 from another team 4, 2+1 not in league 3, three different league teams 2, otherwise 1. A player on two active league teams counts for both, and the scrim team gets [the best tier that allows](specs/players-on-two-teams.md#league-scrim-prio). Low prio still drops a team to -1.
- **Bans:** `scrim_admin` bans players for a date range with a reason, and can expunge bans. Bans are checked at signup and sub time. Banning through `SignupService` also removes the signups banned players are already on (active scrims in the ban window).

## League seasons

- `manage_seasons` creates and edits seasons. Dates must be in order: signups open, prio window ends, signups close; the season starts after signups open. Names are unique, signup windows can't overlap (only one season has open signups at a time), and each season needs its own three spreadsheets (signups, sub input log, rosters; roster changes are a tab in the sub input log), with the expected tabs.
- A season has a schedule of match days (placement days, then regular weeks, then Match Point days), each with a start time per division. It starts (`start_date`) on its first match day, and the regular season begins with the first games of Week 1, in any division. Once it has started, its start date can't change and its first match day can only be postponed. See the [season schedule spec](specs/season-schedule-and-settings.md) for every check.
- A season ends (`end_date`) at least 12 hours after its last games start, and not before signups close.
- Each season has its own roster change limit (default 2) and review cutoff (default 7 PM Eastern). They're only stored so far: nothing applies them until sub requests and roster changes are built.
- A season can point at an application form.

## League signups and applications

See the [signup change requests spec](specs/signup-change-requests.md) for the full rules.

- **Signing up:** three players, and whoever signs up must be one of them. All three must be in the League Discord (clients check). If the season has a form, the signup must include answers to that form, and the form must not have changed since the page loaded. A player can be on another active team this season (dropped teams and rejected applications don't count): the team is warned and has to confirm, and admins and reviewers see a flag. Two active teams with the same three players are refused. See [players on two teams](specs/players-on-two-teams.md). Core tells the client when the team signed up (on time, after the prio window, or after the season started); it's worked out from the dates, not stored.
- **Forms:** questions live in Nhost. A form locks at its first submission; to change questions, copy it.
- **Review:** reviewers set status (pending, accepted, waitlisted, rejected), one affinity score (1 to 10, whole or half points; the website's new page doesn't show it) and notes, and can comment and flag a pending team to revisit after placements. A review is refused if the application changed since it was loaded, or if it changes nothing. Every review is kept in `league_application_review_log`. Dropped teams can't be reviewed. Teams only see their status. The rules are in the [application review spec](specs/application-review.md).
- **Changing a signup:** before the prio deadline, players edit directly; from the deadline to season start, changes are requests for `manage_signups_league`; after the start, only existing requests can be edited or withdrawn. One open request per team. Every change goes in `league_team_signup_history`; a team's own edit to a reviewed application sends it back to pending. The sheet row is rewritten on each saved change.
- **Dropping a team** is done by hand in the database (`league_teams.status = dropped`).

## League subs and roster changes (during the season)

- **Sub requests:** team division and the sub's division must be real division names; the team must be in a division; the sub can't come from a higher division than the team (a player with no division can sub anywhere). Overstat links must be valid and match stored links, and the player subbing out needs one, given or stored, unless the request says they have none. The request is written to Nhost (`league_sub_requests`, status `pending`) and the season's sub sheet. Placement day subs are saved like any other week's since bot v2.3.0. Ones sent before that were only posted in Discord and saved nowhere.
- **Roster changes:** the team must be in a real division, and the Overstat checks are the same. The incoming player's division isn't asked for or checked. Written to `league_roster_changes` (status `pending`) and the roster change sheet.
- **Which season:** both go to the open season (signups have opened and the end date hasn't passed). If two are open, it's the only one with a team by the typed name (ignoring case and spaces around it, and teams that dropped out), or else the only one that has started; otherwise the request is refused and nothing is saved ([spec](specs/season-schedule-and-settings.md#which-season-something-belongs-to)).
- **Not built** (planned in the [sub requests](specs/sub-requests.md) and [roster changes](specs/roster-changes.md) specs): nothing moves a sub request or roster change out of `pending`, and nothing checks that the requester is on the team, that the incoming player isn't on another team, or that the team exists (the team is matched by name; `team_id` can be empty). Admins handle them from the sheets.

## Lobby board

- League admins (`league_admin`) sort a season's teams into lobbies together, on a live board, strongest lobby first. Accepted, waitlisted and pending teams can be placed; rejected and dropped ones can't. A team someone is dragging is held for 30 seconds, every move is logged, and a move can be undone once.
- Each season has a round per placement day, in schedule order, then one for the final divisions, each a copy of the one before. A placement day added late still gets its round in its place, and the final divisions still decide each team's division. A placement day with a round can't be removed from the schedule.
- Head of League (`manage_seasons`) sets each round's lobbies (how many, their names, and the division each counts as), publishes, reopens and starts rounds. Publishing freezes the round and saves a record of every placed team.
- `LobbyBoardService.getTeamDivision` gives a team's division and `hasBeenPlaced` whether it's been placed, both from those records. Nothing uses them yet: they're for sub requests and signup changes after the season starts.
- The board shows review status but doesn't set it. Brief: [lobby board](features/lobby-board.md); spec: [lobby board](specs/lobby-board.md); ADR: [0012](adr/0012-the-lobby-board-is-a-round-per-placement-day-with-publish-records.md).

## Backups and alerts

- Nhost is the source of truth. Google Sheets is a backup written after Nhost succeeds; a sheet failure raises an alert to the Worker's Discord alert sink but doesn't undo the change.
- The bot's sub requests and roster changes follow this too since bot v2.3.0, through `MirrorLeagueRepository` with Nhost as primary and the sheet as a shadow. The bot sends its own alert when the sheet fails ([ADR 0009](adr/0009-sub-and-roster-change-requests-are-checked-in-core-and-saved-to-nhost-first.md)).
