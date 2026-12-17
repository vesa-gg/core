# 0005. Player details are saved even when a signup edit is refused

_Status: accepted (2026-12-16). Feature: [signup change requests](../features/signup-change-requests.md)._

## Context

Saving a signup edit, or approving a request, first upserts the three players (display name, Overstat ID, ELO) into `players`. Only then does the guarded save run its stale and other-team checks. When it refuses, the `players` rows have already changed.

## Decision

This is on purpose. `players` is a directory of each Discord ID's latest known details, not part of a team's signup. The upsert only refreshes those details, and it never puts a player on a team. New signups and sub requests write to it the same way.

## Consequences

- A refused edit can still refresh a player's name, Overstat ID or ELO. No roster changes.
- Reviews will keep noticing that the upsert runs before the checks. Point them here.
