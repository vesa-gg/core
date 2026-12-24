# 0007. Seasons have an end date, a week schedule and rule settings

_Status: proposed (2026-12-18). Feature: [sub and roster change approval](../features/sub-and-roster-change-approval.md)._

## Context

Core finds "the active season" by its signup window. Signups stay open almost to the end of a season, so this mostly works, but it's the wrong question: a sub request or roster change belongs to the season being played, not the one taking signups. Subs also need to know each week's type (placement, regular, Match Point) and when its games start, for the 12-hour cutoff. The league's limits (2 roster changes, the 7 PM review cutoff, game caps) change from season to season.

## Decision

- `league_seasons` gets a required `end_date`. Existing seasons are backfilled by hand.
- A sub request or roster change belongs to the season of the team it's for, not to a global "current season". A team can send sub requests from the moment it signs up until its season's `end_date`, so subs for placement days can be sent before `start_date`. Roster changes open at `start_date`; before that, players change through the signup. A sub request names a week in that season's schedule. Where no team is known yet (an admin typing a team name, the admin queue), core looks at seasons whose signups have opened and whose `end_date` hasn't passed. Two seasons can be in that window at once, and team names aren't unique even within a season, so if a typed name matches more than one team, the bot refuses the request and sends the admin to the website to pick the team.
- A season gets a week schedule: one row per match day with its number and type (placement, regular, match_point), and each division's games start time. Placements play two match days in a calendar week, so each placement day is its own row (Placement Day 1 to 4, as the bot lists them). A "week" in the schedule always means one match day; renaming it is deferred ([ADR 0010](0010-league-weeks-are-renamed-match-days.md)). Admins set it in season setup.
- A season gets its rule settings: the regular season roster change limit (default 2) and the review cutoff, a time of day in Eastern time (default 7 PM) used for late-request flags. Game limits are added when league game data exists.
- The schedule says when placements end. `start_date` can't: it's day one of placements. For counting roster changes, the regular season begins when the first games start on the first regular match day, in any division, so a schedule needs at least one regular match day. An accepted team's player changes sent before then count as one change together, whether they're signup change requests or roster changes (see the brief).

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
- League scrim prio tiers also find the season by its signup window, and should stop (separate bugfix).
