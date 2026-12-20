# 0008. League rule limits are flags for admins, not refusals

_Status: proposed (2026-12-18). Feature: [sub and roster change approval](../features/sub-and-roster-change-approval.md)._

## Context

Every sub and roster change needs admin approval anyway, and most league rules have exceptions: "unless otherwise approved", subbing down into the lowest division "with approval", subs "sometimes processed after 7 PM", top-lobby subs for bye teams "with staff approval". Refusing these in code would block cases admins mean to allow, often right before games.

## Decision

- **Hard checks refuse** a request, and only cover data that would be wrong: the requester isn't on the team or a League admin, the team is dropped, the player out isn't on the team, an incoming roster player is on another active team, the team already has the same sub request for that week, or the request is more than 12 hours after the week's games start.
- **Rule flags** are saved with the request and shown in the admin queue, but don't block it: subbing down, subbing back into a division a player was moved down from, a sub from a higher-division team, the roster change limit reached, a late request, a team not yet placed, a scrim-banned sub or incoming player.

## Alternatives considered

- **Refuse on every rule:** blocks the exceptions the rules allow, and pushes admins back to Discord.
- **No checks, admins judge everything:** this is today, and it's how rule breaks slip through.

## Consequences

- Admins see why a request needs a closer look without the bot getting in the way.
- A new rule is usually a new flag, not a new refusal.
