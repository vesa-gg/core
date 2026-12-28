# 0009. Sub and roster change requests are checked in core and saved to Nhost first

_Status: accepted (proposed 2026-12-18, accepted 2026-12-25). Saving to Nhost first is live since bot v2.3.0, and the League Discord check since v2.3.1. The other new hard checks, and updating the sheet on each decision, come with sub requests and roster changes, which aren't built yet. Features: [sub requests](../features/sub-requests.md) and [roster changes](../features/roster-changes.md)._

## Context

The bot writes sub requests and roster changes through `MirrorLeagueRepository`, with the sheet as primary and Nhost as a shadow. A Nhost failure is only alerted, so the sheet can hold requests Nhost doesn't. Once core refuses requests ([ADR 0008](0008-league-rule-limits-are-flags-not-refusals.md)'s hard checks) and admins decide them from Nhost, a request that reached the sheet but was refused, or never reached Nhost, would confuse both.

## Decision

- Every hard check core can make runs in `LeagueService` before any write. League Discord membership is the exception: core doesn't look up the Discord ([ADR 0006](0006-only-new-players-must-be-in-the-league-discord.md)), so clients make sure of it before calling core.
- Nhost is the primary for sub requests and roster changes. The sheet row is written after Nhost succeeds, and updated on each decision. A sheet failure is alerted and doesn't undo the Nhost change, as for signups.

## Alternatives considered

- **Keep the sheet as primary:** the queue would miss requests whenever the shadow write fails.
- **Drop the sheet:** admins still rely on it as a backup and a view.

## Consequences

- The bot's league service needs the Nhost repository as primary for these two writes, and a core bump. This ships first, in [its own bot release](../specs/sub-requests.md#bot-release-nhost-first-shared).
- This replaces scrim-bot's own ADR 0011 (sheet primary, Nhost shadow) for these writes. That repo needs an ADR superseding it, in that same release.
- If Nhost is down, the bot can't take requests. Teams fall back to pinging admins in Discord.
