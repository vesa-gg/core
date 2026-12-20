# 0007. Seasons have an end date, a week schedule and rule settings

_Status: proposed (2026-12-18). Feature: [sub and roster change approval](../features/sub-and-roster-change-approval.md)._

## Context

Core finds "the active season" by its signup window. Signups stay open almost to the end of a season, so this mostly works, but it's the wrong question: a sub request or roster change belongs to the season being played, not the one taking signups. Subs also need to know each week's type (placement, regular, Match Point) and when its games start, for the 12-hour cutoff, the 7 PM flag, and counting placement roster changes as one. The league's limits (2 roster changes, game caps) change from season to season.

## Decision

- `league_seasons` gets a required `end_date`. Existing seasons are backfilled by hand.
- A sub request or roster change belongs to the season of the team it's for, not to a global "current season". A team can send requests from the moment it signs up until its season's `end_date`, so subs for placement days can be sent before `start_date`. A sub request names a week in that season's schedule. Where no team is known yet (an admin typing a team name, the admin queue), core looks at seasons whose signups have opened and whose `end_date` hasn't passed.
- A season gets a week schedule: one row per week with its number and type (placement, regular, match_point), and each division's games start time that week. Each division plays one match day a week, so a week names a team's match day. Admins set it in season setup.
- A season gets its rule settings, starting with the regular season roster change limit (default 2). Game limits are added when league game data exists.

## Alternatives considered

- **Keep using the signup window:** works by accident while signups stay open, and breaks if a season ever closes signups early.
- **A current season from `start_date` to `end_date`:** teams couldn't send subs for placement days before the season starts.
- **A current season from `signup_start_date` to `end_date`:** a new season's signups can open while the last season is still being played, so two seasons would be current at once.
- **Use `league_lobbies.lobby_date` for week times:** it's a date with no time, and lobbies are created per division, so it can't give one start time per week.
- **Hard-code the limits:** the rules say they can change each season.

## Consequences

- Season setup gets more fields: end date, the week schedule and the rule settings.
- League scrim prio tiers should move to the current-season lookup too (separate bugfix).
