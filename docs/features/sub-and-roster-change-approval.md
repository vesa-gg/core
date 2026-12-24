# Sub and roster change approval

_Status: draft, documented for later (2026-12-20). Not signed off and not scheduled; no open questions. ADRs: [0007](../adr/0007-seasons-have-an-end-date-a-week-schedule-and-rule-settings.md), [0008](../adr/0008-league-rule-limits-are-flags-not-refusals.md), [0009](../adr/0009-sub-and-roster-change-requests-are-checked-in-core-and-saved-to-nhost-first.md), [0010](../adr/0010-league-weeks-are-renamed-match-days.md) (deferred: not part of this build)._

## Problem

During a league season, teams ask for subs (a player temporarily replacing a rostered player) and roster changes (a permanent swap) with the bot's `/sub-request` and `/roster-change`. Today:

- The request goes to the season's Google Sheet first, then Nhost. Core finds the season by its signup window, so a request made outside that window is refused and saved nowhere.
- Subs for placement days are only posted in Discord. They aren't written to the sheet or Nhost.
- Nobody checks who sent it. Anyone can request a sub or a roster change for any team.
- The team is matched by the name typed in, and the team's division is whatever the requester picks.
- Requests sit at `pending` forever. Admins decide them from the sheet and Discord, so there's no record of who decided, when, or why. An approved roster change never updates the team in Nhost.
- The league's sub and roster rules (posted in Discord) are checked by admins by eye: roster change limits, subbing up and not down, game limits.

League admins need one place to see requests, with the rules that apply already checked, and approve or deny them, with the team's roster in Nhost kept right.

## Users

- **Team players:** any of the team's three current players. They send sub and roster change requests from the bot or the website, and can withdraw them on either. Core has no captain.
- **League admins (`manage_signups_league`, [ADR 0004](../adr/0004-signup-permissions-are-split-into-scrims-and-league.md)):** they decide requests in a queue on the website. They can also send a request on a team's behalf.

## The league's rules this feature works with

From the Discord rules (they can change each season, so limits are per-season settings, not code):

- **Rosters:** exactly 3 players. A player is on one team's roster in a league at a time, unless admins approve otherwise.
- **Double replacements:** when a roster change replaces two players at once, the captain can start it, and the team can overrule it by majority vote.
- **Roster changes:** up to 2 in the regular season. One change can swap several players. Any number of changes during placements count as 1 of the 2 together. Every change needs admin approval; changes that raise a team's skill a lot are usually denied (admin judgment).
- **Subbing up:** a player from a lower division may sub into a higher one. A player with no league team (Division 8 / none) can sub anywhere. Some players may be denied for skill (admin judgment).
- **No subbing down,** except into the lowest division, with approval. A player moved down by a roster change may not sub back up into their original division.
- **Game limits:** a rostered player may not play more than 12 regular season games for a team that isn't their own. A sub may not exceed the games played by a rostered member of the team.
- **Approval timing:** subs can be approved any time in advance. The review cutoff is 7 PM Eastern on match day, but late requests are sometimes still processed. After 7 PM, an emergency sub can only come from a lower division.
- **One match day at a time:** a sub is approved for one match day (one set of matches). A player approved for one day needs a new approval for another day. The same player can be requested again for later weeks, and admins may deny a sub for future weeks (for example, one who plays better than expected).
- **Placements:** subs follow the same rules as the regular season, including admin approval for each match day. For a while, placements had no hard limits on who could sub where (admins still rejected some). Placements may get their own sub rules again in a future season, so each request keeps its week type and the checks can be split by week type later.
- **Match Point:** every sub needs approval, and must have played at least 6 games in the team's division or a weaker one.

## Requirements

### Must have

**Seasons and their weeks**
- Seasons get a required end date (existing seasons are backfilled by hand).
- A request belongs to the season of the team it's for. A team can send sub requests from the moment it signs up until its season's end date, so subs for placement days can be sent before the season starts. Roster changes open when the season starts. A sub request names a week in that season's schedule. (League scrim prio tiers look up the season by its signup window; that's a separate bugfix.)
- Seasons get a week schedule, set in season setup: one row per match day, with its number, type (placement, regular, match point), and when each division's games start. Each placement day is its own row (Placement Day 1 to 4, then Week 1 to 6 and Match Point, as the bot lists them today), so a "week" in the schedule always means one match day, even though placements play two in a calendar week. [ADR 0010](../adr/0010-league-weeks-are-renamed-match-days.md)'s rename to "match day" is deferred. The schedule keeps a start time per division in case divisions play on different nights. It drives the 12-hour cutoff, from the team's own division's start time, and says when placements end for counting roster changes, so it needs at least one regular match day.
- Seasons get their rule settings: the regular season roster change limit (default 2) and the review cutoff, a time of day in Eastern time (default 7 PM) that the late flags use. The game limits join them when game data exists.

**Sending a request (bot and website)**
- Teams send requests from the bot or from the website (their team page). Both call the same core methods, so every check and flag is the same. The website picks incoming players from League Discord members, as the signup form does.
- Only the team's three current players, or a League admin, can send one. The bot no longer asks players for a team name: it uses the requester's own team. Only an admin types one in. If the name matches more than one team, in the same season (names aren't unique) or in two (a new season's signups can open while the last one is played), the bot refuses the request and sends the admin to the website, where they pick the team itself.
- Any team in the season that isn't dropped can send sub requests, and roster changes once the season has started, placed or not, so a team moved in at the last minute can still get a sub.
- The team's division comes from Nhost (its lobby in the latest published lobby board round), not from the requester. If the team isn't placed yet, the request is still saved and flagged (see below).
- Checks run in core before anything is written. A request that fails a hard check writes nothing, to Nhost or the sheet.
- **Hard checks (refuse the request):**
  - The requester is on the team, or is a League admin.
  - The team isn't dropped.
  - Each player out is on the team.
  - Roster change: the season has started. Before that, the refusal links to the signup edit page, or for a team without an application says to ask a League admin.
  - Roster change: each incoming player isn't on another active team this season.
  - Roster change: no incoming player is already on the team, or listed twice.
  - Roster change: each incoming player is in the League Discord. The website checks this before calling core, as in [ADR 0006](../adr/0006-only-new-players-must-be-in-the-league-discord.md); core doesn't look up the Discord. The bot doesn't need a check: `/roster-change` is only available in the League Discord, so its players are picked from there.
  - Sub: the sub isn't already on the team.
  - Sub: the team doesn't already have the same request (same player out, same sub, same week) pending or approved.
  - Sub: the request is sent no later than 12 hours after the week's games start for the team's division. A team that isn't placed yet has no cutoff; admins see the "not placed" flag instead.
- **Rule flags (shown to admins, don't refuse):**
  - Subbing down: the sub's division is higher than the team's. The rules only allow this into the lowest division, with approval. Today core refuses it; it becomes a flag.
  - Subbing into a division the player was moved down from by a roster change.
  - The roster change limit is reached (see how changes are counted below).
  - A roster change replaces two or more players (admins confirm the team agrees, since the team can overrule it by majority).
  - Late: sent after the season's review cutoff (default 7 PM Eastern) on the request's match day.
  - Late emergency sub not from a lower division: late, and the sub's division isn't lower than the team's. After the cutoff, the rules only allow subs from a lower division.
  - The team isn't placed yet, so division rules weren't checked.
  - The sub, or an incoming roster player, is scrim banned on the request's date (shown with the ban reason). It doesn't block the request.
  - Roster change: approving it would remove a player who is the player out on approved subs for future weeks (listed). Those subs stay approved either way.
- **The sub's division** is picked by the requester, as today, so the flags that use it are only as right as that answer. Once league data is in Nhost, core looks it up instead (future work).
- A roster change can swap one, two or three players. The limit counts requests, not players.
- **Before the season starts, teams use signup change requests, not roster changes.** From the priority deadline until the season starts, a team changes players through a signup change request ([signup change requests](signup-change-requests.md)); `/roster-change` and the website's roster change form are for after the season starts. The season start is day one of placements, so accepted teams use roster changes for the rest of placements.
- **Counting roster changes.** The league's "placement changes count as 1" rule is applied by counting approved requests that changed the team's players, both signup change requests and roster changes. All of those sent before the regular season begins count as 1 together; each one sent after that counts as 1. The regular season begins when the first games start on the schedule's first regular match day, in any division, so it's the same moment for every team. Only requests sent while the team was accepted count, even if its status changes before they're approved. Editing a signup change request sends it again, so an edit after the team is accepted or the regular season begins counts by the new date and status. Each request (signup or roster change) therefore stores the team's review status when it was sent, since history only has the status and time at approval. For signup requests sent before that's stored, the status at approval is used. A team without an application has no status, so its roster changes count as if it were accepted. Renames, answer fixes and direct saves don't count.
- A sub request names one week. Teams can send requests for any week from now on, ahead of time.
- A sub can be approved for several teams in the same week, and even the same night (for example, a couple of games for one team and the rest for another). A player out can have more than one sub in a week.
- A saved request is written to Nhost as `pending`, then backed up to the season's sub or roster change sheet.
- Any of the team's players can withdraw a pending request. To change one, withdraw it and send a new one.
- A request an admin sends is still pending, and the admin can approve it right away.

**Deciding requests (website)**
- A queue lists pending sub requests and roster changes for seasons that haven't ended, with the team, its division, the players in and out, the week, who sent it, when, comments, and any rule flags.
- An admin approves or denies each with an optional note. The decision records who and when.
- Approval re-checks the team as it is now: the team isn't dropped, each player out is still on it, the sub isn't on it, and each incoming roster player isn't on it already or on another active team. If the team changed since the request (for example, a roster change already took the player out), approval is refused and the admin denies it.
- A roster change can't be approved while the team has an open signup change request, because the swap would make that request out of date and the team would have to send it again ([ADR 0003](../adr/0003-requests-are-guarded-by-the-version-they-were-made-against.md)). The admin sees why, and decides the signup request first (or the team withdraws it).
- Approval doesn't re-check the requester (they may have left the team since), the duplicate check, the 12-hour cutoff (an admin can record a late approval), or the League Discord (as in ADR 0006; the admin sees new players who aren't in it).
- Approval claims the request first, so two admins can't decide it at once (as in ADR 0003).
- **Approved roster change:** swaps the players on the team in Nhost and adds an entry to `league_team_signup_history` (source: roster change). It also moves the application's `updated_at`, so a signup edit loaded before the swap is refused as stale rather than undoing it (as in ADR 0003). A team without an application gets a history entry with no review status or application version. The change counts toward the season's limit if the team was accepted, or had no application, when the request was sent (see how changes are counted above). The roster sheet stays hand-maintained for now.
- **Approved sub:** approved for that one week only. The team's roster doesn't change. A team can request the same sub for later weeks, each as its own request.
- Every decision updates the request's row in its sheet: a Status column (pending, approved, denied, withdrawn), plus who decided and the note. The sub and roster change sheet template gets these columns, and season setup checks they're there. The website queue and the sheet replace Discord reactions as the record of decisions.

### Nice to have

- None. The game limits (12-game cap, "not more than a rostered member", Match Point 6 games) are out of v1: admins check them by hand until league game data is in Nhost (future work).

## Non-goals

- Notifications (to the team on a decision, to admins on a new request). Planned for later.
- Undoing a decision. A wrong roster change is fixed with another roster change.
- Writing approved roster changes to the roster sheet.
- Enforcing the team name lock after Placement Day 1 (accepted and waitlisted teams). Admins apply it when deciding signup change requests; pending teams are exempt.
- Voluntary player departures that leave a team with two, no-show penalties and point forfeits. Admins keep handling these.
- A league ban table. Proposed as its own feature.

## Rules and edge cases

- Dropped teams can't send requests, and their pending requests can't be approved.
- A player removed by an approved roster change loses the right to send requests for that team right away.
- An approved roster change doesn't change the application's review status.
- The public teams list shows a roster change once it's approved, not while pending.
- If the sheet write fails, the Nhost change still lands, and the failure goes to the alert channel.
- Two pending roster changes for the same team: the second one approved is refused if the first changed the players it swaps.
- An approved sub for a future week whose player out is later removed by a roster change stays approved. The admin sees it as a flag on the roster change before approving it (see rule flags).
- A player who leaves the League Discord mid-season can still send requests for their team (as in ADR 0006, only incoming players must be in it).
- Known limitation: if a season's signups close before it starts, teams can't change players in between. Signup changes are closed and roster changes haven't opened. Subs can still be requested.

## Rollout and testing

- The migration adds:
  - To seasons: the end date, week schedule and rule settings.
  - To sub requests and roster changes: the decision fields.
  - To roster changes: a child table with one row per swap. Existing rows are moved into it.
  - To signup change requests and roster changes: the team's review status when the request was sent.
  - To `league_team_signup_history`: a roster change source. The review status and `application_updated_at` columns become optional, for teams without an application.
- Ships together: the migration, core, the bot (requester checks, no typed team division, core's new errors), and the website (the team's send and withdraw form, and the admin queue).
- Cut over between weeks. Requests made before go-live stay in the sheet and Discord; nothing is imported.
- Testing: unit tests in core, plus a run on local Nhost with a season whose weeks are around the current time.

## Future work

- **League bans:** a league ban table separate from scrim bans, checked on league signups, subs and roster changes.
- **Notifications** for requests and decisions.
- **League game data** in Nhost, for the game limits and to look up a sub's division.

## Open questions

None.
