# 0008. League rule limits are flags for admins, not refusals

_Status: accepted (proposed 2026-12-18, accepted 2026-12-25), not built yet. Features: [sub requests](../features/sub-requests.md) and [roster changes](../features/roster-changes.md)._

## Context

Every sub and roster change needs admin approval anyway, and most league rules have exceptions: "unless otherwise approved", subbing down into the lowest division "with approval", subs "sometimes processed after 7 PM", top-lobby subs for bye teams "with staff approval". Refusing these in code would block cases admins mean to allow, often right before games.

## Decision

- **Hard checks refuse** a request, and only cover data that would be wrong: for example, the requester isn't on the team or a League admin, the player out isn't on the team, or an incoming player is already on it.
- **Two more refusals protect the process,** not the data: a roster change before the season starts (the signup is the route then), and a sub request sent more than 12 hours after the games start.
- **Rule flags** are shown in the admin queue but don't block a request. They're worked out when they're shown, since a team can be placed or change lobby after it sends a request, and saved only with the decision. Examples: subbing down, the roster change limit reached, a late request, a team not yet placed, or an incoming roster player who's on another active team.
- **One team per player is a flag too, everywhere in the league** (Head of League, 2026-12-26): signups, signup changes, roster changes and taking back a rejection. The one refusal left is two active teams with the same three players: that's one team entered twice. The details are in [players on two teams](../specs/signup-change-requests.md#approved-change-players-on-two-teams).
- Approval re-checks only the hard checks about the team as it is now, and that no signup change request is open when approving a roster change, so data can't go wrong, and nothing an admin means to allow is blocked.
- The specs for [sub requests](../specs/sub-requests.md#hard-checks) and [roster changes](../specs/roster-changes.md#hard-checks) hold the full lists of hard checks and rule flags. This ADR doesn't repeat them, so the two can't drift.

## Alternatives considered

- **Refuse on every rule:** blocks the exceptions the rules allow, and pushes admins back to Discord.
- **No checks, admins judge everything:** this is today, and it's how rule breaks slip through.
- **Refuse a player who's on another active team:** a player moving between teams would have to be taken off the old team before the new one could even ask, so requests would be refused over the order they were sent or approved in.

## Consequences

- Admins see why a request needs a closer look without the bot getting in the way.
- A new rule is usually a new flag, not a new refusal.
- A player can be on two active teams until an admin sorts it out, so nothing may assume one team per player in a season.
