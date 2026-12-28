# 0008. League rule limits are flags for admins, not refusals

_Status: accepted (proposed 2026-12-18, accepted 2026-12-25). Built for a player on two teams at signup and review; the rest isn't built yet. Features: [sub requests](../features/sub-requests.md), [roster changes](../features/roster-changes.md), [signup change requests](../features/signup-change-requests.md), [players on two teams](../features/players-on-two-teams.md) and [application review](../features/application-review.md)._

## Context

Every sub and roster change needs admin approval anyway, and most league rules have exceptions: "unless otherwise approved", subbing down into the lowest division "with approval", subs "sometimes processed after 7 PM", top-lobby subs for bye teams "with staff approval". Refusing these in code would block cases admins mean to allow, often right before games.

## Decision

- **Hard checks refuse** a request, and only cover data that would be wrong: for example, the requester isn't on the team or a League admin, the player out isn't on the team, or an incoming player is already on it.
- **A few refusals protect the process,** not the data: a roster change before the season starts (the signup is the route then), any request after the season's end date, a sub request sent more than 12 hours after the games start, and a sub request the team already has pending or approved.
- **Rule flags** are shown in the admin queue but don't block a request. They're worked out when they're shown, since a team can be placed or change lobby after it sends a request, and saved only with the decision. Examples: subbing down, the roster change limit reached, a late request, a team not yet placed, or an incoming roster player who's on another active team.
- **One team per player is a flag too, everywhere in the league** (Head of League, 2026-12-26): signups, signup changes, roster changes and taking back a rejection. The one refusal left is two active teams with the same three players: that's one team entered twice. The details are in [players on two teams](../specs/players-on-two-teams.md).
- **Approval re-checks** only what could make the data wrong by then: the hard checks about the team as it is now and, for a roster change, that the season has started, that no other active team has the same three players and that the team has no open signup change request. Nothing an admin means to allow is blocked.
- The specs for [sub requests](../specs/sub-requests.md#hard-checks) and [roster changes](../specs/roster-changes.md#hard-checks) hold the full lists of hard checks and rule flags. This ADR doesn't repeat them, so the two can't drift.

## Alternatives considered

- **Refuse on every rule:** blocks the exceptions the rules allow, and pushes admins back to Discord.
- **No checks, admins judge everything:** this is today, and it's how rule breaks slip through.
- **Refuse a player who's on another active team:** a player moving between teams would have to be taken off the old team before the new one could even ask, so requests would be refused over the order they were sent or approved in.

## Consequences

- Admins see why a request needs a closer look without the bot getting in the way.
- A new rule is usually a new flag, not a new refusal.
- A player can be on two active teams until the teams and admins sort it out, so nothing may assume one team per player in a season.
