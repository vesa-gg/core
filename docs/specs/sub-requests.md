# Spec: sub requests

_Status: approved (2026-12-25), not built yet. Brief: [sub requests](../features/sub-requests.md). ADRs: [0008](../adr/0008-league-rule-limits-are-flags-not-refusals.md), [0009](../adr/0009-sub-and-roster-change-requests-are-checked-in-core-and-saved-to-nhost-first.md)._

Sections marked **(shared)** also apply to [roster changes](roster-changes.md), which link here instead of repeating them. In those sections, "a request" means either kind.

## The league's rules on subs

From the Discord rules (they can change each season, so limits are per-season settings, not code):

- **Subbing up:** a player from a lower division may sub into a higher one. A Division 8 player can sub into any division. So can a player who isn't on a league team, though a late request for one is [flagged](#rule-flags). Some players may be denied for skill (admin judgment).
- **No subbing down,** except into the lowest division, with approval. A player moved down by a roster change may not sub back up into their original division.
- **Game limits:** a rostered player may not play more than 12 regular season games for a team that isn't their own. A sub may not exceed the games played by a rostered member of the team.
- **Approval timing:** subs can be approved any time in advance. The review cutoff is 7 PM Eastern on match day, but late requests are sometimes still processed. After 7 PM, an emergency sub can only come from a lower division.
- **One match day at a time:** a sub is approved for one match day (one set of matches). A player approved for one day needs a new approval for another day. The same player can be requested again for later weeks, and admins may deny a sub for future weeks (for example, one who plays better than expected).
- **Placements:** subs follow the same rules as the regular season, including admin approval for each match day. For a while, placements had no hard limits on who could sub where (admins still rejected some). Placements may get their own sub rules again in a future season, so each request keeps its week type and the checks can be split by week type later.
- **Match Point:** every sub needs approval, and must have played at least 6 games in the team's division or a weaker one.

## Sending a request (shared)

- Teams send requests from the bot or from the website (their team page). Both call the same core methods, so every check and flag is the same. The website picks incoming players from League Discord members, as the signup form does.
- Only the team's three current players, or a League admin (`league_admin`, here and in the rest of this spec; not `manage_signups_league`, which is for signup change requests), can send one. The bot no longer asks players for a team name: it uses the requester's own team. If they're on a team in two open seasons, it uses the season that has started; if both or neither has, the bot refuses the request and sends them to the website, where they pick the team. A player can also be on two teams in the same season (see [players on two teams](players-on-two-teams.md)): the bot ignores dropped teams, uses the only team left that isn't rejected, and otherwise sends them to the website to pick. If the only team left is rejected, it uses that one. Only an admin types a team name in. If the name matches more than one team, in the same season (names aren't unique) or in two, the bot refuses the request and sends the admin to the website, where they pick the team itself.
- The team's division comes from Nhost, not from the requester: it's the division of the team's lobby in the latest published lobby board round it was in, by [round order](lobby-board.md#rounds) and not by when it was published. It keeps that division while a round is reopened, and if a later round leaves it out, until a newly published round places it somewhere else. A team is placed once it has been in any published round this season, the same meaning as for [signup changes](signup-change-requests.md#pending-teams-in-a-lobby).
- **Placement rounds have lobbies, not divisions,** so each lobby on the lobby board has a name and the division it counts as (decided 2026-12-26). That division is used everywhere a rule needs the team's division: flags, start times and the sheet tab.
  - Head of League can set both. By default lobby 1 counts as Division 1, lobby 2 as Division 2, and so on. A lobby between two others counts as the lower division: lobby 1.5 is Division 2, and lobby 2 still is too.
  - Core's lowest division is Division 8, so by default any lobby numbered above 8 counts as Division 8.
  - Flags that compare divisions say they're based on a placement lobby.
- **If the team isn't placed yet,** the requester picks the division, as every team does today. It's shown to admins, decides the sheet tab, and sets which match day date the late flag uses. The rules that compare divisions, and the 12-hour cutoff, aren't checked against it: the request is saved and [flagged](#rule-flags) instead. The website only asks when the team isn't placed. The bot always asks, because it can't come back with a question after the command is sent. For a placed team, core ignores the answer and uses the placement.
- Checks run in core before anything is written. A request that fails a hard check writes nothing, to Nhost or the sheet.
- A saved request is written to Nhost as `pending`, then backed up to its sheet. Subs go in the "DIV n Log" tab for the team's division, as today, and the row stays in that tab if the team is placed or moved later.
- **The bot's Discord message is stored with the request** (decided 2026-12-27), so it can be used later (see [future work](#future-work)). For now it's only stored.
  - The bot posts the message after core saves the request, then sends core the channel and message IDs. Discord needs both to find a message.
  - If saving the IDs fails, the request still stands, and the failure goes to the alert channel.
  - Requests sent from the website, and ones [from before go-live](#requests-from-before-go-live-shared), have no message.
- Any of the team's players can withdraw a pending request, on the website only. The bot has no command for it. To change one, withdraw it and send a new one.
- A request an admin sends is still pending, and the admin can approve it right away.

## Asking for a sub

- Any team in the season that isn't dropped can ask, placed or not, so a team moved in at the last minute can still get a sub.
- A team can send sub requests from the moment it signs up until its season's end date, so subs for placement days can be sent before the season starts.
- A sub request names one week in the season's [schedule](season-schedule-and-settings.md#week-schedule). The bot and the website list the weeks from that schedule, not from a fixed list, since each season can have a different number. Teams can send requests for any coming week ahead of time, and for a week already played until the [cutoff](#hard-checks).
- A sub can be approved for several teams in the same week, and even the same night (for example, a couple of games for one team and the rest for another). A player out can have more than one sub in a week. Admins see a [flag](#rule-flags) when the sub is needed in two places at the same time.
- **The sub's division** comes from Nhost when the sub is on an active team this season that's been placed: it's that team's division, worked out [the same way](#sending-a-request-shared) as for the team asking, placement lobbies included. If they're on two placed teams, it's the higher division.
  - Otherwise the requester picks it, as today, or says the sub has none. Admins see that it was picked, since the flags that use it are only as right as that answer.
  - The website only asks when core can't look it up. The bot always asks, and core ignores the answer when it has the sub's division.

## Hard checks

These refuse the request.

**Every request (shared)**

- The requester is on the team, or is a League admin.
- The team isn't dropped.
- Each player out is on the team.
- The season's end date hasn't passed.
- Each incoming player is in the League Discord. Core can't check this, so clients do ([ADR 0009](../adr/0009-sub-and-roster-change-requests-are-checked-in-core-and-saved-to-nhost-first.md)): the website checks it, and so does the bot since v2.3.1, in `/sub-request` and `/roster-change`. Its commands are only available in the League Discord, but Discord also accepts the ID of someone who isn't in the server.
- Overstat links are always checked, with the same rules as today: a link that's given must be a valid Overstat player link and match the one stored for that player, and each player out needs a link, given or stored, unless the request says they have none.

**Subs**

- The sub isn't already on the team.
- The week is a match day in the season's [schedule](season-schedule-and-settings.md#week-schedule).
- The team doesn't already have the same request (same player out, same sub, same week) pending or approved.
- The request is sent no later than 12 hours after the week's games start for the team's division. A team that isn't placed yet has no cutoff; admins see the "not placed" flag instead.

## Rule flags

These are shown to admins and don't refuse the request when it's sent.

**Flags are live (shared).** They're worked out when the queue is shown, not saved when the request is sent, because a team can be placed or change lobby in between. The late flags still go by when the request was sent. When an admin decides a request, the flags at that moment are saved with the decision as a record.

**Every request (shared)**

- The team changed since the request was sent, so it can't be approved: the team dropped, a player out is no longer on the team, or an incoming player has already joined it. It says which, and names the player. A drop, a signup change or a roster change can cause this. Unlike the other flags, this one blocks approval (see [deciding requests](#deciding-requests-shared)), except for subs [from before go-live](#requests-from-before-go-live-shared).
- The team isn't placed yet, so its division is the one the requester picked, and the rules that compare divisions weren't checked.
- The incoming player is scrim banned (shown with the ban reason). It doesn't block the request. For a sub, core checks the date of the match day, for the team's division (the one the requester picked, if the team isn't placed). For a roster change, it checks the day the admin is looking at the queue, since the player joins for the rest of the season.

**Subs**

- Subbing down: the sub's division is higher than the team's. The rules only allow this into the lowest division, with approval. Today core refuses it; it becomes a flag. A sub with no division is never subbing down.
- Late: sent after the season's [review cutoff](season-schedule-and-settings.md#rule-settings) on the date of the request's match day for the team's division, or any time after that date. For a team that isn't placed, it uses the division the requester picked, and the flag says so.
- Late emergency sub not from a lower division: late, and the sub's division isn't lower than the team's. After the cutoff, the rules only allow subs from a lower division. A sub with no division doesn't get this flag; the next one covers those who aren't league players.
- Late sub who isn't a league player: late, the sub has no division, and Nhost doesn't have them on an active team this season. A sub from a team that isn't placed yet is a league player, so they don't get this flag even if the requester says they have no division. It's shown as well as the late flag, whatever the team's division, and also when the team isn't placed. League players are quicker to judge, so late on, admins put teams who found one first. A request that isn't late gets no flag for this.
- Needed elsewhere at the same time (decided 2026-12-27). It names the other team, and shows when either of these has games starting at the same time as the request's:
  - Another pending or approved request with the same sub. For a team that isn't placed, it uses the division the requester picked, and the flag says so.
  - The sub's own team, if it's active and placed. It doesn't show if the sub is already the player out on an approved request for that match day.

**Known limitation:** no flag shows when a sub was moved down by a roster change and is subbing back up into their original division, which the rules don't allow. Core doesn't know a player's original division until league data is in Nhost (see [future work](#future-work)). Until then, admins check it by hand.

## Deciding requests (shared)

- A queue on the website lists every pending request from Season 16 on (see [requests from before go-live](#requests-from-before-go-live-shared)), with the team, its application's review status, its division, the players in and out, the week (for subs), who sent it, when, comments, and any rule flags. Requests still pending when the season ends stay in the queue until an admin decides them. The one exception is subs for a [removed match day](#removed-match-days), which leave it.
- The review status is the team's current one, or "no application" if it signed up without one. Pending, waitlisted and rejected teams can send requests too, so admins need to see which they're deciding for. It's information, not a flag, and doesn't block approval.
- An admin approves or denies each with an optional note. The decision records who and when.
- Approval re-checks the team as it is now: the team isn't dropped, each player out is still on it, and each incoming player isn't on it already. If the team changed since the request, approval is refused and the admin denies it. Subs [from before go-live](#requests-from-before-go-live-shared) are the exception.
- Approval doesn't re-check the requester (they may have left the team since), the duplicate check, the season's end date, or the 12-hour cutoff (an admin can record a late approval). It doesn't re-check the League Discord either; the admin sees incoming players who aren't in it.
- Approval claims the request first, so two admins can't decide it at once (as in [ADR 0003](../adr/0003-requests-are-guarded-by-the-version-they-were-made-against.md)).
- Every decision or withdrawal updates the request's row in its sheet. The sheets get new columns at the end, so the existing ones don't move: the request's Nhost ID, then its status (pending, approved, denied, withdrawn), who decided and the note. Core finds the row by the Nhost ID. The sheet templates get these columns. When a spreadsheet is linked, season setup checks they're in every "DIV n Log" tab and in "Roster Change Requests". The website queue and the sheet replace Discord reactions as the record of decisions.
- If the sheet write fails, the Nhost change still lands, and the failure goes to the alert channel.

## Requests from before go-live (shared)

The bot has been saving requests to Nhost without core's new checks (except placement day subs sent before bot v2.3.0, which were [never saved](#rollout-and-testing)). They're all still `pending`, even ones admins decided in Discord or the sheet, so Season 16's show up in the new queue. Some have no team ID, because the typed name didn't match exactly one team, and subs only have the week's name.

- **Only Season 16's are included** (decided 2026-12-26). The queue leaves out requests from earlier seasons, and core refuses to approve or deny them. Any in Nhost stay there as they are.
- **Admins review them in the same queue and can approve or deny them** (decided 2026-12-26). The queue marks them as sent before go-live, and shows what was saved: the typed team name, the division picked and, for subs, the week's name.
- **Approving an old sub request only records the decision.** It isn't refused when the team has no ID, has dropped, or its players don't match the request: the roster in Nhost may be out of date, since the old `/roster-change` never updated it. The admin sees any mismatch core can find as a flag. Only a [removed match day](#removed-match-days) still rules it out.
- **Approving an old roster change swaps the players in Nhost,** so it gets the [same checks as a new one](roster-changes.md#approving-a-roster-change). If it has no team ID, the admin picks the team first, from that season's teams.
- **Match days:** the migration links old subs to their match day by season and week name (`Week1` is Week 1, `PlacementDay1` to `PlacementDay4` are the placement days, and `MatchPoint` is Match Point). The old bot runs the old core, so it can't link the ones it saves after the migration. The new core links those the same way when it loads the queue. One that matches no match day stays unlinked and can still be decided.
- **Flags** are worked out from what the request has. The queue says which couldn't be checked because the team or match day is missing.
- Core tells old requests apart by a new column, `checked_by_core`, false by default. Only the new request methods set it to true. That covers the rows already there when the migration runs, and any subs the old bot saves between the migration and its new release. Nhost refuses its roster changes in that window (see [roster changes](roster-changes.md#rollout-and-testing)).
- Otherwise they count like any other request, for example in the duplicate check, when their team and match day are known.

## Approving a sub

- A sub is approved for that one week only. The team's roster doesn't change. A team can request the same sub for later weeks, each as its own request.

## Removed match days

- When an admin [removes a match day](season-schedule-and-settings.md#changing-the-schedule), its sub requests are kept as a record, with the day's name and date as they were. Pending ones leave the queue and can't be approved. Nobody has to deny or withdraw them.
- A request belongs to its match day, not to a week number. If later weeks are renumbered, or a day moves to a new date, its requests go with it.

## Edge cases

- Dropped teams can't send requests, and their pending requests can't be approved, except subs [from before go-live](#requests-from-before-go-live-shared) (shared).
- A player who leaves the League Discord mid-season can still send requests for their team (shared).

## Rollout and testing

### Bot release: Nhost first (shared)

A small, temporary fix, live before the [roster changes](roster-changes.md#rollout-and-testing) migration (decided 2026-12-26): the bot bumps core to 0.8.0 or later and swaps the order in `MirrorLeagueRepository`, so Nhost is the primary and the sheet is the backup ([ADR 0009](../adr/0009-sub-and-roster-change-requests-are-checked-in-core-and-saved-to-nhost-first.md)). If Nhost refuses a request, the team is told and nothing is written to the sheet. The core bump matters: 0.7.0 writes to both at once, so a refused request would still reach the sheet.

**League scrim prio changes with it.** The swap also makes league scrim prio read rosters from Nhost instead of the roster sheet. The sheet only has teams listed in its "DIV n" tabs, while Nhost has every team that signed up this season, whatever its review status. So teams get their tier as soon as they sign up, which helps in the league scrims right before placements. Until the [scrim prio fix](players-on-two-teams.md#league-scrim-prio) ships, dropped and rejected teams count too. That's accepted (decided 2026-12-26).

**Known limitation:** the bot's sub and roster change messages lose their sheet row number and link, because those come from the primary and Nhost has neither. Requests still reach the sheet. That's accepted until the [new queue](#deciding-requests-shared) is live (decided 2026-12-26).

### The feature itself

- The migration adds to sub requests:
  - The decision fields, including the flags at the time of the decision.
  - `checked_by_core` (boolean, default false), to tell apart [requests from before go-live](#requests-from-before-go-live-shared).
  - The Discord channel and message IDs of the bot's message (text, both optional).
  - A link to the match day the request is for, and that day's name and date, saved when the day is removed (see [removed match days](#removed-match-days)). Today a request only has the week's name as text (`week_number`), which the migration uses to link existing ones.
- Ships together: the migration, core, the bot (requester checks, team division still asked for but only used when the team isn't placed, core's new errors), and the website (the team's send and withdraw form, and the admin queue).
- The new sheet columns are added by hand to the templates and to the sub tabs ("DIV n Log") of Season 16's sheet before go-live. Season setup only checks a spreadsheet when it's linked or replaced, and Season 16's is already linked, so someone checks by hand that every tab has the columns. Rows from before then have no Nhost ID, so deciding those requests only updates Nhost, without an alert.
- `/roster-change` keeps working as it does after the [Nhost-first bot release](#bot-release-nhost-first-shared) until [roster changes](roster-changes.md) ship.
- **Goes live before Season 16 starts** (first placement day January 4, 2027), **together with or ahead of [roster changes](roster-changes.md), which must also be live by then (shared)** (decided 2026-12-26). Core checks requests against the team's roster in Nhost, and today's `/roster-change` never updates it. Going live mid-season would lock out players who had already been swapped in, and miss earlier swaps when counting the roster change limit. Requests from earlier seasons aren't imported, and any already in Nhost stay out of the queue.
- **Known limitation (shared):** [requests from before go-live](#requests-from-before-go-live-shared) show up in the new queue even if admins already decided them in Discord or the sheet, so admins have to record those decisions again. That's accepted (decided 2026-12-26), since there aren't many.
- **Known limitation:** placement day subs sent before bot v2.3.0 aren't in the new queue. The bot only posted them in Discord and saved them nowhere, so there's nothing to bring over. Teams that sent one before then have to send it again, and League admins tell them so at go-live. Later ones are saved like any other week's.
- Testing: unit tests in core, including sub requests from before go-live (approved and denied, with and without a team ID or a matching match day, with a player out who isn't on the team in Nhost, and from an earlier season, which stay out of the queue), the review status shown for each kind of team, saving the bot's message IDs (and the request still standing if that fails), and the "needed elsewhere" flag (two teams at the same time in the same division and in different ones, two teams at different times, and the sub's own team with and without an approved sub for them), plus a run on local Nhost with a season whose weeks are around the current time.

## Future work

- **League bans:** a league ban table separate from scrim bans, checked on league signups, subs and roster changes.
- **Notifications** for requests and decisions.
- **Discord reactions (shared):** the bot reacts to the request's message when it's approved or denied, wherever that was decided. Admins can also approve or deny a request by reacting to its message. That goes through the same core methods as the queue, so the same permission (`league_admin`) and approval checks apply. Still to decide then: how admins see the flags in Discord, how they add a note, and whether the bot posts a message for requests sent from the website.
- **League game data** in Nhost, for the game limits, and to flag a sub going back up into a division they were moved down from by a roster change.

## Open questions

None.
