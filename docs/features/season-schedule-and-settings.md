# Season schedule and settings

_Status: draft (2026-12-24, split out of sub and roster change approval). Not signed off and not scheduled. Rules and details: [the spec](../specs/season-schedule-and-settings.md)._

_Depends on: nothing. [Sub requests](sub-requests.md) and [roster changes](roster-changes.md) need this first._

## Problem

Core knows when a season's signups open and close, and when it starts, but not when it ends, which days its games are on, or when the regular season begins.

- Core finds "the current season" by its signup window. That mostly works, because signups stay open almost to the end of a season, but it's the wrong question for anything that happens mid-season.
- Nothing can check a rule that depends on the day, such as how late a sub request is, or whether a roster change was made during placements.
- The league's limits can change each season, and there's nowhere to set them.

## Users

- **Season admins (`manage_seasons`):** they set the end date, week schedule and rule settings in season setup.
- **Teams and League admins:** they don't use this directly. Sub requests and roster changes rely on it. The bot's current commands stop refusing requests made outside the signup window.

## Goals

- A season has an end date and a schedule of its match days.
- Core can say which season something belongs to without looking at the signup window.
- Core can say when placements end and the regular season begins.
- Limits that change between seasons are season settings, not code.

## Non-goals

- Changing the website's public schedule.
- Renaming "week" to "match day".
- Settings for the game limits, until league game data is in Nhost.

## Open questions

None for the brief. The [spec](../specs/season-schedule-and-settings.md#open-questions) has one.
