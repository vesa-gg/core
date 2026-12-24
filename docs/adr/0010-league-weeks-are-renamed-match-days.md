# 0010. League weeks are renamed match days

_Status: deferred (2026-12-23): not part of sub and roster change approval. That build keeps "week", with each placement day as its own schedule row ([ADR 0007](0007-seasons-have-an-end-date-a-week-schedule-and-rule-settings.md)). Revisit if VESA plays more than one regular season match day a week. Feature: [sub and roster change approval](../features/sub-and-roster-change-approval.md)._

## Context

Core, the bot and the docs call each league play date a "week" (`week_number` on `league_sub_requests` and `league_lobbies`, `week_type` on `league_lobbies`, `weekNumber` in `LeagueService.subRequest`, the bot's `WeekNumbers` choices and its `week-number` option). In the regular season each division plays one match day a week, so the two mean the same thing. They don't always:

- Placements already run two match days in a physical week (Monday and Wednesday), which the bot lists as Placement Day 1 to 4 alongside Week 1 to 6 and Match Point.
- Subs are approved one match day at a time, so the thing a sub request names is a match day, not a calendar week.
- VESA may move to more than one match day a week in the regular season.

## Decision

- League play dates are called **match days** in core, the bot and the docs. A season's schedule is a list of match days, each with a number, a type (placement, regular, match_point) and each division's start time.
- Rename in code: `week_number` becomes `match_day` and `week_type` becomes `match_day_type` (migration plus Hasura metadata), `weekNumber` becomes `matchDay`, the bot's `WeekNumbers` becomes `MatchDays` and its option `week-number` becomes `match-day`.
- The website's public schedule keeps calendar weeks ("Week 1", "BYE Week"), since those describe real weeks.
- ~~Do the rename while building sub and roster change approval.~~ Deferred: that build keeps "week" (see status).

## Alternatives considered

- **Keep "week":** fine while every division plays once a week, but already wrong for placements and misleading for sub approvals.
- **Rename now, on its own:** a migration, a core release and a bot release for a name change, ahead of the feature that needs it.

## Consequences

- The sub and roster change brief and ADR 0007 say "week", with each placement day as its own row. If this is accepted later, they're updated to say "match day".
- The bot's slash command option is renamed, so Discord re-registers `/sub-request`.
- Sub sheets may have a "Week" column header; admins rename it or core keeps writing to it under the old header.
