# Spec: season schedule and settings

_Status: draft (2026-12-24). Not signed off and not scheduled. Brief: [season schedule and settings](../features/season-schedule-and-settings.md). ADR: [0007](../adr/0007-seasons-have-an-end-date-a-week-schedule-and-rule-settings.md)._

## End date

- Seasons get a required end date. Existing seasons are backfilled by hand.

## Week schedule

- Seasons get a week schedule, set in season setup: one row per match day, with its number, type (placement, regular, match point), and when each division's games start.
- Each placement day is its own row (Placement Day 1 to 4, then Week 1 to 6 and Match Point, as the bot lists them today). A "week" in the schedule always means one match day, even though placements play two in a calendar week. Renaming it to "match day" is [deferred](#future-work).
- The schedule keeps a start time per division, in case divisions play on different nights.

## When the regular season begins

- The season start (`start_date`) is day one of placements, so it can't say when placements end. The schedule does.
- The regular season begins when the first games start on the schedule's first regular match day, in any division, so it's the same moment for every team.
- Every schedule needs at least one regular match day.

## Changing the schedule

- The schedule can change after the season starts, for example when a match day is postponed. Anything core works out afterwards uses the new dates, including which roster changes count as placement changes. Flags already saved on a request stay as they are.
- Season setup refuses an end date before the last match day, and a first placement day that isn't on the season start date (both in Eastern time). This applies to new seasons and to later changes.

## Rule settings

- **Roster change limit:** how many roster changes a team gets in the regular season (default 2). See [counting roster changes](roster-changes.md#counting-roster-changes).
- **Review cutoff:** a time of day in Eastern time (default 7 PM). The late flags for [subs](sub-requests.md#rule-flags) and [roster changes](roster-changes.md#rule-flags) use it.
- The game limits join them when game data exists.

## Which season something belongs to

- A sub request or roster change belongs to the season of the team it's for.
- Where no team is known yet (an admin typing a team name, the admin queue), core looks at seasons whose signups have opened and whose end date hasn't passed. Two seasons can be in that window at once, because a new season's signups can open while the last one is played.
- The bot's current `/sub-request` and `/roster-change` find the season by these dates as soon as this ships, instead of by the signup window. The rest of how they work stays the same until [sub requests](sub-requests.md) and [roster changes](roster-changes.md) ship.
- **If two seasons are open,** those commands only have a typed team name to go on, so they pick the season in this order:
  1. The only one with a team by that name.
  2. If both or neither has one, the only one that has started.
  3. Otherwise (for example, both have started), the command fails, saves nothing, and tells the user to use the website. Until the website has a form for it, the message says to ask a League admin instead.

## Rollout and testing

- The migration adds the end date, week schedule and rule settings to seasons.
- Ships together: the migration, core, season setup on the website, and a bot release with the new core version.
- Testing: unit tests in core, including each case of two open seasons, plus a run on local Nhost with a season whose weeks are around the current time.

## Future work

- **League scrim prio tiers** also find the season by its signup window, and should stop (separate bugfix).
- **Rename "week" to "match day"** in core, the bot and the docs (`week_number`, `week_type`, `weekNumber`, and the bot's `WeekNumbers` and `week-number` option). Deferred (2026-12-23): it needs a migration plus core and bot releases for a name change. Revisit if VESA plays more than one regular season match day a week. The website's public schedule would keep calendar weeks.

## Open questions

None.
