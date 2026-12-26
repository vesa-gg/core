# 0008. League rule limits are flags for admins, not refusals

_Status: accepted (proposed 2026-12-18, accepted 2026-12-25), not built yet. Features: [sub requests](../features/sub-requests.md) and [roster changes](../features/roster-changes.md)._

## Context

Every sub and roster change needs admin approval anyway, and most league rules have exceptions: "unless otherwise approved", subbing down into the lowest division "with approval", subs "sometimes processed after 7 PM", top-lobby subs for bye teams "with staff approval". Refusing these in code would block cases admins mean to allow, often right before games.

## Decision

- **Hard checks refuse** a request, and only cover data that would be wrong: for example, the requester isn't on the team or a League admin, the player out isn't on the team, or an incoming roster player is on another active team.
- **Two more refusals protect the process,** not the data: a roster change before the season starts (the signup is the route then), and a sub request sent more than 12 hours after the games start.
- **Rule flags** are saved with the request and shown in the admin queue, but don't block it: for example, subbing down, the roster change limit reached, a late request, or a team not yet placed.
- Approval re-checks only the hard checks about the team as it is now, and that no signup change request is open when approving a roster change, so data can't go wrong, and nothing an admin means to allow is blocked.
- The specs for [sub requests](../specs/sub-requests.md#hard-checks) and [roster changes](../specs/roster-changes.md#hard-checks) hold the full lists of hard checks and rule flags. This ADR doesn't repeat them, so the two can't drift.

## Alternatives considered

- **Refuse on every rule:** blocks the exceptions the rules allow, and pushes admins back to Discord.
- **No checks, admins judge everything:** this is today, and it's how rule breaks slip through.

## Consequences

- Admins see why a request needs a closer look without the bot getting in the way.
- A new rule is usually a new flag, not a new refusal.
