# 0006. Only players new to a team must be in the League Discord

_Status: accepted (2026-12-17). Feature: [signup change requests](../features/signup-change-requests.md)._

## Context

Every client that saves a signup looks its players up in the League Discord to get their current names, and refused the save if anyone wasn't there. That's right for a new signup. On an edit, it meant one player leaving the Discord blocked every change to the team: a rename, an answer fix, a rank change. When two players left, the team couldn't replace them one at a time, because each save still included the other. A player who tells their team they're leaving, then leaves the Discord, shouldn't stop the team replacing them.

## Decision

The rule is the same for every client (website and Discord bot):

- **New signups:** all three players must be in the League Discord.
- **Edits and requests:** only players new to the team must be in it. A player already on the team can stay after leaving.
- **Approving a request** doesn't check. The admin sees which new players aren't in the Discord, and decides.

Core doesn't look up the Discord. The clients do, before calling core, so each client applies this rule itself. The details are in the spec, under [League Discord membership](../specs/signup-change-requests.md#league-discord-membership).

## Alternatives considered

- **Require all three players on every save:** this is how it worked before, and one player leaving blocked every change to the team.
- **Check again when a request is approved:** it would refuse changes an admin has looked at and means to allow. Admins see who isn't in the Discord instead.

## Consequences

- A team can always replace a player who left, or change anything else, without that player rejoining.
- A team can keep a player who left on its roster indefinitely. Admins see it only through the marks and their own checks.
