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

## Rule settings

- **Roster change limit:** how many roster changes a team gets in the regular season (default 2). See [counting roster changes](roster-changes.md#counting-roster-changes).
- **Review cutoff:** a time of day in Eastern time (default 7 PM). The late [rule flags](sub-requests.md#rule-flags) use it.
- The game limits join them when game data exists.

## Which season something belongs to

- A sub request or roster change belongs to the season of the team it's for.
- Where no team is known yet (an admin typing a team name, the admin queue), core looks at seasons whose signups have opened and whose end date hasn't passed. Two seasons can be in that window at once, because a new season's signups can open while the last one is played.

## Rollout and testing

- The migration adds the end date, week schedule and rule settings to seasons.
- Ships together: the migration, core, and season setup on the website. The bot needs a core upgrade only if [question 3](#open-questions) is a yes.
- Testing: unit tests in core, plus a run on local Nhost with a season whose weeks are around the current time.

## Future work

- **League scrim prio tiers** also find the season by its signup window, and should stop (separate bugfix).
- **Rename "week" to "match day"** in core, the bot and the docs (`week_number`, `week_type`, `weekNumber`, and the bot's `WeekNumbers` and `week-number` option). Deferred (2026-12-23): it needs a migration plus core and bot releases for a name change. Revisit if VESA plays more than one regular season match day a week. The website's public schedule would keep calendar weeks.

## Open questions

Found while splitting this out. Each has a suggested answer.

1. **Can the schedule change once the season has started,** for example when a match day is postponed? Suggested: yes. Anything core works out afterwards uses the new dates, and flags already saved on a request stay as they are.
2. **Which dates should season setup refuse?** Suggested: an end date before the last match day, and a first placement day that isn't on the season start date.
3. **Should the bot's current `/sub-request` and `/roster-change` find the season this way as soon as this ships?** Suggested: yes. Otherwise nothing improves until sub requests ship.
