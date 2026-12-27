# Spec: players on two teams

_Status: approved (2026-12-26, decided by the Head of League), not built yet. Brief: [players on two teams](../features/players-on-two-teams.md). ADR: [0008](../adr/0008-league-rule-limits-are-flags-not-refusals.md)._

Today core refuses any signup, edit, request or approval that would put a player on two active teams in a season. This becomes a flag, so a player can move between teams in quick succession without requests being refused over the order they arrive in.

## What's allowed

- **An active team** is one that isn't dropped and whose application isn't rejected, as today.
- **Nothing is refused** just because a player is on another active team: new signups, direct edits, change requests, approvals, [roster changes](roster-changes.md#rule-flags), and [taking back a rejection](application-review.md#setting-a-review).
- **The player doesn't have to agree.** A team can add a player who's on another team without them knowing. Admins handle problems case by case for now; notifying the player comes with the later [notifications feature](../features/signup-change-requests.md#non-goals).
- **Being on two teams is meant to be short.** Core doesn't take the player off either team. The teams and admins sort it out together, with a signup change or a roster change. League admins can't edit a signup, but once the season has started they can send a roster change for a team. As long as the player is on both teams, they can act for either one.

## The one refusal

Two active teams can't have the same three players. That's one team entered twice, not a player moving. If both also have the same name, it breaks the sheet backup, which can't tell the two rows apart. Core refuses anything that would cause it, and names the other team:

- a new signup;
- a direct edit, including one that sends a rejected team back to pending;
- a change request or [roster change](roster-changes.md#hard-checks), both when it's sent and when it's approved;
- [taking back a rejection](application-review.md#setting-a-review). One of the two teams has to be dropped or rejected, or change its players, first.

## The flag and the warning

- **Who sees the flag:** admins on the change request or roster change they're deciding, and reviewers on the [review page](application-review.md#players-on-two-teams). It names the player and the other team, and shows both teams' review status, so it's clear when one of them is rejected. A rejected team is flagged too, for now, even though it isn't active.
- **The flag is always current.** It's worked out when it's shown, so it goes away once the player is off one of the teams.
- **The team is warned** when it saves or sends a change with a player on another active team, and can go ahead.

## League scrim prio

League scrims rank a team by how many of its players share a league team ([business rules](../business-rules.md#prio-and-bans)). The lookup keeps one team per player, so for a player on two teams it uses whichever was read last. Three teammates could drop from tier 5 to tier 4 because one of them is also joining another team.

There are two versions of the lookup, and both have the problem:

- **The roster sheet** (`LeagueSheetRepository.getRosterDiscordIds`), which the bot uses today. It only goes wrong if admins list the player under both teams.
- **Nhost** (`getLeagueRosterMap` in `src/db/db.ts`). It also counts dropped and rejected teams, so a player who left one of those for a new team can already be counted for the old one. The bot starts using it with the [Nhost-first bot release](sub-requests.md#bot-release-nhost-first-shared), and counting those teams until this fix ships is accepted.

The rule:

- The lookup returns every active team a player is on, not one. From Nhost, dropped and rejected teams are left out. From the sheet, every row counts, as today.
- Teams are told apart by ID, since names aren't unique. The sheet has no IDs, so there it's the division tab and row.
- A scrim team gets the best tier any of its players' teams allow:

| The three scrim players | Tier |
|---|---|
| All three share a league team | 5 |
| Two share one, the third is on another league team | 4 |
| Two share one, the third isn't in the league | 3 |
| No two share one, but all three are on league teams | 2 |
| Anything else | 1 |

- So a player on teams A and B counts with A's players in one scrim and B's in another. That's fine, because being on two teams is meant to be short.
- If two different pairs share a team (one player with each of the other two), it's still tier 4. The reason shown names the team that comes first alphabetically, so it doesn't change between runs.
- Low prio still drops the team to -1.

It changes `getRosterDiscordIds` everywhere it's defined (the `LeagueDataRepository` interface, `LeagueDbRepository`, `LeagueSheetRepository`, `MirrorLeagueRepository` and `LeagueService`), `getLeagueRosterMap` in `src/db/db.ts`, and in `src/services/prio.ts` `getLeagueTierInfo` and the code that calls it. It needs a bot release, no migration.

## Rollout and testing

It ships in three parts, with no migration:

1. **League scrim prio** ships before or with the signup part.
2. **The signup part** (signups, direct edits, change requests and reviews) ships together with [application review](application-review.md). If it shipped earlier, nobody would see the flag on new signups and direct edits. If it shipped later, taking back a rejection could leave two teams sharing a player, and today's check would refuse every edit that keeps that player.
3. **The roster change part** ships with [roster changes](roster-changes.md), which must not ship before the signup part: approving a roster change can put a player on two teams, and today's check would then refuse every signup change that keeps that player.

The signup part changes, in core:

- **The checks in `src/db/db.ts`:** `insertLeagueSignup` (new signups), `updateLeagueSignup` (direct edits and approvals), and the helpers `refusePlayersOnOtherTeams`, `refuseDiscordIdsOnOtherTeams` (sending a change request, and answer edits by a rejected team), `refuseOnOtherTeams` and `throwIfPlayersTaken`.
- **The repositories that pass them on:** `refusePlayersOnOtherTeams` in `LeagueDbRepository`, `LeagueApplicationRepository` and the `SignupEditRequestStore` interface.
- **`LeagueService`:** `signup`, `getTeamSignup` and `editSignup` (the team's warning), `listSignupEditRequests` (the admin's flag) and `approveSignupEditRequest`.
- **`LeagueApplicationService`:** `editTeamApplication`, `listApplicationsForReview` and `getApplicationForReview` (the reviewer's flag), and `reviewApplication`, which checks nothing about other teams today, so its refusal and warning are new.

The website adds the warning and the flags.

Tests:

- **Signups and reviews:** each action that used to be refused now goes through with the flag, and each one in [the one refusal](#the-one-refusal) is still refused.
- **Scrim prio:** each row of the table with a player on two teams, two teams with the same name, and a player whose other team is dropped or rejected.

**Known limitation:** the review page only lists applications, so in a season without an application form nobody sees the flag on a new signup. Roster changes in those seasons still show it. Fix it later if VESA runs seasons that way.

## Open questions

None.
