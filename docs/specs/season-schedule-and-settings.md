# Spec: season schedule and settings

_Status: approved (2026-12-25), built (2026-12-27). Brief: [season schedule and settings](../features/season-schedule-and-settings.md). ADR: [0007](../adr/0007-seasons-have-an-end-date-a-week-schedule-and-rule-settings.md)._

## End date

- Seasons get a required end date, with a time. It must be at least 12 hours after the last match day's games start, in the division that starts latest. That way the season is still open until the [sub request cutoff](sub-requests.md#hard-checks) for its last games has passed.
- It also can't be before signups close, so nobody can sign up or change a signup once the season is over.
- The migration backfills existing seasons with the start of their last match day's games plus 12 hours, or when signups close if that's later (see [rollout](#rollout-and-testing)).

## Week schedule

- Seasons get a week schedule, set in season setup: one row per match day, with its number, type (placement, regular, match point), and when each division's games start.
- **Each season sets its own number of match days of each type.** Season setup starts with the usual schedule (4 placement days, 6 regular weeks, 1 Match Point day), and an admin can add or remove days of any type. Nothing in core, the website or the bot may assume those numbers. The one exception is the bot's fixed list of weeks, until [sub requests](sub-requests.md) replace it.
- A schedule needs at least one regular match day. Placement and Match Point days are optional.
- Match days go in order: placement days, then regular weeks, then Match Point days. Each type is numbered from 1 (Placement Day 1, Week 1, Match Point 1; just "Match Point" when there's only one).
- Each placement day is its own row. A "week" in the schedule always means one match day, even though placements play two in a calendar week. Renaming it to "match day" is [deferred](#future-work).
- The schedule keeps a start time per division, in case divisions play on different nights. On placement days every division plays at the same time, so they all get the same start time.

## When the regular season begins

- The season start (`start_date`) is the first match day, which is day one of placements if the season has them, so it can't say when placements end. The schedule does. The two only differ if the first match day is [postponed after the season starts](#changing-the-schedule).
- The season start has a time, and it can't be later than when the first match day's games start, in the division that starts earliest. Otherwise teams would be playing in a season that hasn't started.
- The regular season begins when the first games start on the schedule's first regular match day, in any division, so it's the same moment for every team.

## Changing the schedule

- The schedule can change after the season starts, for example when a match day is postponed. Anything core works out afterwards uses the new dates, including which roster changes count as placement changes. Flags on pending requests follow the new dates too. Flags saved with a decision stay as they are.
- Removing a match day shows a general warning first: the day goes away for every division, and any sub requests for it no longer apply. The admin confirms, and doesn't have to clean anything up (see [removed match days](sub-requests.md#removed-match-days)). Later days of that type are renumbered. If it's the first match day, the warning also asks the admin to move the season start date to the new first match day, in the same save, since the two must match.
- A placement day that has a round on the [lobby board](lobby-board.md#rounds) can't be removed, only postponed.
- Once the season has started (`start_date`), the first match day can't be removed, and `start_date` can't change, or a season that has already started could count as not started. The first match day can still be postponed to a later date, which leaves `start_date` as it is (decided 2026-12-26). Season setup saves the season start as midnight Eastern, so without this a first night called off that evening couldn't be moved. It can't move to a date before `start_date`.
- Season setup refuses an end date less than 12 hours after the last match day's games start or before signups close (see [end date](#end-date)), a first match day that isn't on the season start date (in Eastern time, and for the division that starts earliest if the season has no placements), a placement day whose divisions start at different times, a season start later than the first games, and match days out of order. This applies to new seasons and to later changes. The one exception is that once the season has started, the first match day can be later than the season start date.

## Rule settings

- **Roster change limit:** how many roster changes a team gets in a season (default 2). All its placement changes together count as one of them. See [counting roster changes](roster-changes.md#counting-roster-changes).
- **Review cutoff:** a time of day in Eastern time (default 7 PM). The late flags for [subs](sub-requests.md#rule-flags) and [roster changes](roster-changes.md#rule-flags) use it.
- The game limits join them when game data exists.

## Which season something belongs to

- A sub request or roster change belongs to the season of the team it's for.
- Where no team is known yet (an admin typing a team name), core looks at seasons whose signups have opened and whose end date hasn't passed. Two seasons can be in that window at once, because a new season's signups can open while the last one is played.
- The bot's current `/sub-request` and `/roster-change` find the season by these dates as soon as this ships, instead of by the signup window. The rest of how they work, including `/sub-request`'s fixed list of weeks (Placement Day 1 to 4, Week 1 to 6, Match Point), stays the same until [sub requests](sub-requests.md) and [roster changes](roster-changes.md) ship.
- **If two seasons are open,** those commands only have a typed team name to go on, so they pick the season in this order:
  1. The only one with a team by that name, ignoring case and spaces around it. Teams that dropped out don't count.
  2. If both or neither has one, the only one that has started.
  3. Otherwise (for example, both have started), the command fails, saves nothing, and tells the user to use the website. Until the website has a form for it, the message says to ask a League admin instead.

## Rollout and testing

- The migration adds the end date, week schedule and rule settings to seasons, and backfills existing ones. Nothing in Nhost says when a season's games start (`league_lobbies.lobby_date` has no time, and core doesn't fill it in), so each existing season's match days and start times are written into the migration, from its published schedule. The end date is worked out from them and the signup close date, and rule settings get their defaults. Any existing season whose start isn't on its first match day (in Eastern time), or is later than that day's first games, must have its start date fixed in the same migration. Otherwise season setup would refuse the next edit to it (see [changing the schedule](#changing-the-schedule)). The end date only becomes required after the backfill.
- Ships together: the migration, core, season setup on the website, and a bot release with the new core version.
- The website's season pages (`/admin/seasons`) are behind a feature flag that is on in dev and, from the lobby board's release, in production.
- **Known limitation:** the migration goes live when core is merged, before the website is updated. Until it is, creating a season fails, because the old version doesn't send the required end date. That's accepted (decided 2026-12-26): Season 16 is already set up and has been taking signups since December 13, so no new season is due for a long time. Editing existing seasons still works, but nobody should change a season's dates until the website is updated: the old page doesn't check them against the match days, so it can save a start date that isn't on the first match day. The updated season setup would then refuse every edit to that season until the dates are fixed.
- Testing: unit tests in core, including each case of two open seasons, an end date before signups close, a placement day with different start times, schedules of different lengths, a season start later than the first games, removing or moving the first match day before and after the season starts (after, it can only be postponed, `start_date` stays, and later edits to the season still save), plus a run on local Nhost with a season whose weeks are around the current time.

## Future work

- **League scrim prio tiers** also find the season by its signup window, and should stop (separate bugfix).
- **Rename "week" to "match day"** in core, the bot and the docs (`week_number`, `week_type`, `weekNumber`, and the bot's `WeekNumbers` and `week-number` option). Deferred (2026-12-23): it needs a migration plus core and bot releases for a name change. Revisit if VESA plays more than one regular season match day a week. The website's public schedule would keep calendar weeks.

## Open questions

None.
