# 0007. Seasons have an end date, a week schedule and rule settings

_Status: proposed (2026-12-18). Feature: [sub and roster change approval](../features/sub-and-roster-change-approval.md)._

## Context

Core finds "the active season" by its signup window. Signups stay open almost to the end of a season, so this mostly works, but it's the wrong question: a sub request or roster change belongs to the season being played, not the one taking signups. Subs also need to know each week's type (placement, regular, Match Point) and when its games start, for the 12-hour cutoff. The league's limits (2 roster changes, the 7 PM review cutoff, game caps) change from season to season.

## Decision

- A season gets a required `end_date`, a week schedule, and its rule settings (such as the roster change limit).
- A sub request or roster change belongs to the season of the team it's for, not to a global "current season".
- The schedule has one row per match day, with its type (placement, regular, Match Point) and each division's start time. A "week" in it always means one match day, so each placement day is its own row.
- The schedule, not `start_date`, says when placements end and the regular season begins. `start_date` is day one of placements.

The details are in the spec, under [Seasons and their weeks](../specs/sub-and-roster-change-approval.md#seasons-and-their-weeks).

## Alternatives considered

- **Keep using the signup window:** works by accident while signups stay open, and breaks if a season ever closes signups early.
- **A current season from `start_date` to `end_date`:** teams couldn't send subs for placement days before the season starts.
- **A current season from `signup_start_date` to `end_date`:** a new season's signups can open while the last season is still being played, so two seasons would be current at once.
- **Use `league_lobbies.lobby_date` for week times:** it's a date with no time, and lobbies are created per division, so it can't give one start time per week.
- **Hard-code the limits:** the rules say they can change each season.
- **A separate regular season start date:** the schedule already says it, so a second date could disagree with it.
- **One row per calendar week:** placement weeks have two match days, and a sub is approved for one match day, so a week row couldn't give each placement day its own start time.

## Consequences

- Season setup gets more fields: end date, the week schedule and the rule settings.
- Each schedule needs at least one regular match day.
