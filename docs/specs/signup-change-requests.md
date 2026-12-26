# Spec: signup change requests

_Status: approved (2026-12-16) and built, except [edits after the season starts](#approved-change-edits-after-the-season-starts) (approved 2026-12-24, not built yet, waiting for the lobby board), the review queue page (core flags changed applications, but reviewers have no page to see them on until [application review](application-review.md) is built), [players on two teams](#approved-change-players-on-two-teams) (approved 2026-12-26, not built yet), the roster change limit and [future work](#future-work). Brief: [signup change requests](../features/signup-change-requests.md). ADRs: [0001](../adr/0001-signup-changes-after-deadline-are-requests.md), [0002](../adr/0002-changed-applications-go-back-to-review-with-history.md), [0003](../adr/0003-requests-are-guarded-by-the-version-they-were-made-against.md), [0004](../adr/0004-signup-permissions-are-split-into-scrims-and-league.md), [0005](../adr/0005-player-details-are-saved-even-when-a-signup-edit-is-refused.md), [0006](../adr/0006-only-new-players-must-be-in-the-league-discord.md), [0008](../adr/0008-league-rule-limits-are-flags-not-refusals.md), [0011](../adr/0011-edits-after-the-season-starts-depend-on-review-status.md)._

## Changing a signup

- **Before the priority deadline (inclusive):** any of the three players can change team details, the roster (including taking themselves off) and application answers. The change saves straight away.
- **From the deadline until the season starts:** a change goes through the same checks, then is stored as a request for an admin.
- **After the season starts:** a team can't start a new request. It can only edit or withdraw a request it already has. New changes go through sub requests and roster changes.
- A team has at most one open request. Editing it, or sending a new one, replaces it. The old version is kept as "replaced".
- Any of the team's players can withdraw the team's open request.
- The team sees its open request, who sent it, when, and the outcome of its past requests, including any deny note.

## Deciding requests

- Admins with `manage_signups_league` list a season's requests. Each one shows the signup before (as it was when the request was made), the requested signup, and the signup as it is now.
- An admin approves or denies a request with an optional note. Both stay possible after the season starts.
- Approval is refused if the signup changed after the request was made ([ADR 0003](../adr/0003-requests-are-guarded-by-the-version-they-were-made-against.md)). Approving re-checks the roster rules, including that no player is on another team (this [becomes a flag](#approved-change-players-on-two-teams)). If applying fails, the request goes back to pending and the admin sees why.

## Sheet backup

- Every saved change (a direct edit, or an approved request) rewrites the team's row in its season's signup sheet from column B. Column A, the submission time, is kept. This works even after signups close.
- The row is found by the team's name before the change. If several rows have that name, the three Discord IDs pick between them. This matching is brittle, since a team renamed in the sheet won't match, but it's kept as built.
- Pending requests don't touch the sheet.
- If the row can't be matched, the Nhost change still lands. The failure goes to the Worker's alert sink, and an admin fixes the row by hand.

## Review status and history

Why it works this way is in [ADR 0002](../adr/0002-changed-applications-go-back-to-review-with-history.md).

- Every change to a signup, whether a direct edit or an approved request, records an entry in `league_team_signup_history`. The entry holds who made it, when, how (edit or approved request), the full signup before and after, which fields changed, and the application's review status before the change.
- When a team changes an application that has already been reviewed, it goes back to **pending**. Once built, a waitlisted team's direct save after the season starts [won't do this](#rules).
- Before the save, the team is clearly warned, for example: "Your application was Accepted. Saving these changes sends it back for review." The team must confirm. Core tells the website when to warn (`editResetsReview`).
- A save or request that changes nothing is refused.
- In the review queue, a changed application is flagged with its previous status and everything that changed since the last review, compared against the version that was last reviewed.
- An application changed by an **approved request** keeps its review status, because an admin has already looked at the change. It is still flagged for reviewers with what changed.
- An approved [roster change](roster-changes.md#approving-a-roster-change) keeps the review status too, and isn't flagged.
- League admins and reviewers can see the full history. Core only lets reviewers read it today; [application review](application-review.md#permissions) opens it to League admins. Teams see their own requests and their outcomes, but not reviewers' scores or notes.

## League Discord membership

Core doesn't look up the League Discord, so each client applies these rules before calling core ([ADR 0006](../adr/0006-only-new-players-must-be-in-the-league-discord.md)).

- **New signups:** all three players must be in the League Discord.
- **Edits and requests:** only players new to the team must be in it. A player already on the saved team can stay after leaving, and keeps their saved name, so the team can still change anything and replace them. Clients refresh names from Discord when they can.
- **Open requests:** a player the request adds isn't on the team yet, so they count as new. If they leave the Discord before an admin decides, updating the request is refused until they rejoin or are taken out.
- **Approving a request** doesn't check. Clients flag a pending request's new players who aren't in the Discord, and the admin decides.
- **Showing it:** a client that edits a team marks each player who isn't in the Discord: on the saved team, "they can stay"; added by the request, "they need to rejoin". If Discord can't be asked, the page or command still works without the marks.
- **Who follows it today:** the website (VESAWeb `fillNames` and the signup edit routes). The Discord bot has nothing to check: it no longer takes signups (`/league-signup` links to the website), and `/roster-change` is only available in the League Discord, so its players are picked from there.

## Rules and edge cases

- Late signups (made after the deadline) can only change their signup through requests, and one made after the season starts can't be changed at all. The approved change below replaces this for teams that aren't accepted.
- Concurrent edits are each guarded by the version as it was loaded. A stale save is refused with "reload and try again".
- Dropped teams can't edit, request, or have a request approved. Their players can sign up on a new team; if that happens after the prio deadline, it's a late signup.
- A player taken off a team (by a teammate's edit or an approved request) loses access to its signup right away.
- The public teams list only changes once a change is saved or approved. Pending requests don't show there.
- **The league's roster change limit:** (not built yet) approved requests that change an accepted team's players count toward it, and direct edits before the priority deadline don't. The full rules are in [Counting roster changes](roster-changes.md#counting-roster-changes).
- A player's ELO isn't treated as a signup change. A save may update it, but it isn't recorded in the history or shown in a request's diff, and an edit that changes only ELO counts as no change.

## Rollout and testing

- Core, the Nhost migration and the website (the team's edit page with its warning and request state, and the admin request queue) shipped together. The review queue isn't built: core already works out the flag, and [application review](application-review.md) adds the page that shows it. The bot needs no changes.
- Testing: unit tests in core, plus one full run on local Nhost with a season whose deadlines are moved around the current time. The run covers edit, request, replace, withdraw, approve, deny, a stale request, and the review flag (from core, since it has no page yet).

## Approved change: edits after the season starts

_Signed off (2026-12-24), not built yet. [ADR 0011](../adr/0011-edits-after-the-season-starts-depend-on-review-status.md) replaces ADR 0001 once this is built._

### Who can change what

From the priority deadline on, by review status, and for pending teams by whether they've been [placed in a lobby](#pending-teams-in-a-lobby):

| Application | Deadline until the season starts | Season start until signups close | After signups close |
|---|---|---|---|
| Pending, not placed | Request (as today) | **Saves right away** | Closed |
| Pending, placed in a lobby | Request (as today) | **Request** | Closed |
| Waitlisted | Request (as today) | **Saves right away**, placed or not | Closed |
| Accepted | Request (as today) | Closed, unless it has an open request: sub request or roster change (as today) | Closed |
| Rejected | Request (as today) | **Request** | Closed |

Before the priority deadline nothing changes: every team saves directly.

### Rules

- **Direct saves after the start** work like edits before the deadline: the same roster, Discord and answer checks, an entry in `league_team_signup_history`, and a rewrite of the team's sheet row. The review status doesn't change: a pending application stays pending, and a waitlisted one stays waitlisted and is flagged as changed for reviewers (decided 2026-12-26). So there's no "sends it back for review" warning.
- **Waitlisted teams change freely for now** (decided 2026-12-26). League admins fill lobbies from the waitlist when teams don't show up, so a waitlisted team may have played. Core can't tell that yet. Once it can, only waitlisted teams that haven't played will save directly (see [future work](#future-work)).
- **A request that's open when the season starts stays a request**, for a pending or waitlisted team too. Admins can approve or deny it as usual. Until signups close, the team can change it (which updates the request, not the signup) or withdraw it. Once it's decided or withdrawn, the table applies: a waitlisted team, or a pending team that isn't placed, saves directly again.
- **A request sent after the season starts works the same way if the team is then accepted** (decided 2026-12-26): it can still change or withdraw that request until signups close. Once it's decided or withdrawn, the team uses sub requests and roster changes.
- **Once signups close, nobody can change a signup or an open request,** whatever the review status, and even if signups close before the season starts. The team can still withdraw an open request, and admins can still approve or deny it. Today an open request can be changed at any time.
- **Approving a request doesn't change the review status,** as today: a waitlisted team stays waitlisted and a rejected team stays rejected. The application is flagged as changed in the review queue, and a reviewer decides whether to change its status.
- **Repeated requests from a rejected team:** a team can only have one open request, so it never takes up more than one place in the queue. If a team keeps sending changes that will never be accepted, admins can leave its request open instead of denying it: anything more it sends replaces that request.
- **[Sub requests](sub-requests.md) and [roster changes](roster-changes.md) stay open to pending, waitlisted and rejected teams** once they're built. Editing the signup is the preferred route, but a roster change request gets to the same result. If a signup change has already moved the players a roster change swaps, approving that roster change is refused.
- **Player changes sent before a team is accepted don't count toward the roster change limit,** for now. See [Counting roster changes](roster-changes.md#counting-roster-changes).
- **The season can't start before the priority deadline.** Season setup refuses those dates, so a team is never under two rules at once.
- **Renames:** team names lock after the season's first match day (Placement Day 1, or Week 1 if the season has no placements) for accepted teams, and for pending teams that have been placed in a lobby. Core doesn't check it: admins apply it when deciding requests. Waitlisted teams, rejected teams and pending teams that haven't been placed are exempt.
- **The team is told what a change will do before making it:** saved right away, sent to League admins as a request, or closed and why. My Application and the edit page both say so.
- **If a reviewer decides while the team is editing,** the save is refused with "reload and try again", as today. After reloading, the page shows what a change does under the new status. For example, a pending team that was just rejected sees that its change will be a request.
- **If what a change does switches while the team is editing,** core never quietly does the other thing. Nothing is saved at first. The page keeps what the team typed, says what will happen now, and does it only if the team confirms. The team doesn't have to reload, because the edit page doesn't keep a draft and it would lose its changes. This covers:
  - the priority deadline passing: a direct save becomes a request (today it's sent as a request without asking);
  - the season starting: a request becomes a direct save, for a waitlisted team or a pending team that isn't placed, if it has no open request;
  - a pending team being placed in a lobby: a direct save becomes a request.
- **If editing closes while the team is editing** (an accepted team with no open request when the season starts, or any team when signups close), the save is refused with the reason, and what the team typed stays on the page.

### Pending teams in a lobby

Some teams play placements before they're accepted, so League admins can see how they fit. The lobby board can place them, like accepted and waitlisted teams. Once a pending team has been placed, its changes are requests and its name locks, so it can't swap players mid-placements without an admin seeing it (decided 2026-12-26).

- A pending team counts as placed once it's in a lobby in any published lobby board round this season. A draft round doesn't count.
- It stays that way for the rest of the season, even if a later round leaves it out or the round is reopened.
- So the lobby board must record which teams were in a round each time it's published, and keep that when the round is reopened. Its current placements aren't enough, since a reopened round can be changed.

This isn't built until the lobby board is, because core needs it to tell which teams have been placed (decided 2026-12-25).

### Out of scope

What happens before the season starts (except when signups close first, and the prompt when the priority deadline passes mid-edit), admins editing a signup directly, and notifications.

### What it touches when built

- Core: `LeagueService.editSignup` keeps the review status on a waitlisted team's direct save after the start, and `editResetsReview` is false for it. `LeagueService.editMode` takes the review status, whether the team has been placed in a lobby, and the signup end date, and its "closed" reasons cover the new cases. `LeagueApplicationService.editTeamApplication` (answers only) refuses every edit after the priority deadline, so it needs the same rules or should be removed if nothing uses it. An edit says whether the team was shown a direct save or a request. If that's no longer what would happen, in either direction, core saves nothing and returns an error the website can tell apart from a stale save. The priority deadline case doesn't need the lobby board, so it can ship first. Season setup (`LeagueSeasonService`) refuses a start before the priority deadline. No migration of its own (the lobby board's migration records the teams in each published round), but any existing season with those dates must be fixed.
- Website: My Application decides "edit" from the priority deadline alone, so it needs core's edit mode after the season starts. The edit page's text says "until the priority deadline" and "placements have started", which won't fit direct saves or requests after the start. It also needs the prompt for a switch mid-edit, which keeps the form as typed and saves or sends it once confirmed.
- Bot: nothing.
- Tests: each cell of the table, a waitlisted team's direct save (stays waitlisted, flagged), a team accepted while its request is open, an open request across the season start and across signups closing, a review decided mid-edit, each switch mid-edit (prompted, then confirmed or cancelled), editing closing mid-edit, and a placed pending team that's left out of a later round or whose round is reopened.

## Approved change: players on two teams

_Decided by the Head of League (2026-12-26), not built yet. Why: [ADR 0008](../adr/0008-league-rule-limits-are-flags-not-refusals.md)._

Today core refuses any signup, edit, request or approval that would put a player on two active teams in a season. This becomes a flag, so a player can move between teams in quick succession without requests being refused over the order they arrive in.

- **An active team** is one that isn't dropped and whose application isn't rejected, as today.
- **Nothing is refused** just because a player is on another active team: new signups, direct edits, change requests, approvals, [roster changes](roster-changes.md#rule-flags), and [taking back a rejection](application-review.md#setting-a-review).
- **Exception: two active teams can't have the same three players.** That's one team entered twice, not a player moving. If both also have the same name, it breaks the sheet backup, which can't tell the two rows apart. Core refuses anything that would cause it, and names the other team:
  - a new signup;
  - a direct edit, including one that sends a rejected team back to pending;
  - a change request or [roster change](roster-changes.md#hard-checks), both when it's sent and when it's approved;
  - [taking back a rejection](application-review.md#setting-a-review). One of the two teams has to be dropped or rejected, or change its players, first.
- **Who sees the flag:** admins on the change request or roster change they're deciding, and reviewers on the [review page](application-review.md#players-on-two-teams). It names the player and the other team, and shows both teams' review status, so it's clear when one of them is rejected. A rejected team is flagged too, for now, even though it isn't active.
- **The flag is always current.** It's worked out when it's shown, so it goes away once the player is off one of the teams.
- **The team is warned** when it saves or sends a change with a player on another active team, and can go ahead.
- **The player doesn't have to agree.** A team can add a player who's on another team without them knowing. Admins handle problems case by case for now; notifying the player comes with the later [notifications feature](../features/signup-change-requests.md#non-goals).
- **Being on two teams is meant to be short.** Core doesn't take the player off either team. The teams fix it with a signup change or a roster change. League admins can't edit a signup, but once the season has started they can send a roster change for a team. As long as the player is on both teams, they can act for either one.

What it touches: core's checks in `src/db/db.ts` (`insertLeagueSignup`, `refusePlayersOnOtherTeams`), `LeagueService.editSignup`, and `LeagueApplicationService`'s `editTeamApplication` and `reviewApplication`, plus the warning and flags on the website. No migration. The signup and edit part ships together with [application review](application-review.md). If it shipped earlier, nobody would see the flag on new signups and direct edits. If it shipped later, taking back a rejection could leave two teams sharing a player, and today's check would refuse every edit that keeps that player. The roster change part ships with [roster changes](roster-changes.md), which must not ship before the signup part: approving a roster change can put a player on two teams, and today's check would then refuse every signup change that keeps that player. League scrim prio needs a change too, below.

### League scrim prio

_Approved (2026-12-26), not built yet._

League scrims rank a team by how many of its players share a league team ([business rules](../business-rules.md#prio-and-bans)). The lookup keeps one team per player, so for a player on two teams it uses whichever was read last. Three teammates could drop from tier 5 to tier 4 because one of them is also joining another team.

There are two versions of the lookup, and both have the problem:

- **The roster sheet** (`LeagueSheetRepository.getRosterDiscordIds`), which the bot uses today. It only goes wrong if admins list the player under both teams.
- **Nhost** (`getLeagueRosterMap` in `src/db/db.ts`). It also counts dropped and rejected teams, so a player who left one of those for a new team can already be counted for the old one. It would go wrong as soon as the bot reads rosters from Nhost.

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

It changes `getRosterDiscordIds` in both repositories and `LeagueService`, and `getLeagueTierInfo` in `src/services/prio.ts`. It needs a bot release, no migration. It should ship before or with the signup part. Tests: each row of the table with a player on two teams, two teams with the same name, and a player whose other team is dropped or rejected.

**Known limitation:** the review page only lists applications, so in a season without an application form nobody sees the flag on a new signup. Roster changes in those seasons still show it. Fix it later if VESA runs seasons that way.

## Future work

- **Check whether a waitlisted team has played.** Once core can tell which teams have played a match day, a waitlisted team saves directly only if it hasn't played. After that its changes are requests, like a placed pending team's.
- **Proposed: block an identical roster from signing up again after a rejection.** A rejected team should edit its signup, not sign up again. The signup check (`activeLeagueTeams` in `src/db/db.ts`) ignores rejected teams, and still will once only [duplicate teams](#approved-change-players-on-two-teams) are refused, so the same three players can sign up again, even under the same name. That leaves two sheet rows that match on name and Discord IDs, so sheet backups for the new team fail with an alert. Proposal: refuse a signup whose three players match a rejected team's roster this season. Players from a rejected team can still join different teams, as #15 intended. This is a separate bugfix branch. Build it with or after the approved change above: until then, a rejected team can't edit its signup once the season starts, and the block would lock it out.
- **Proposed: read team ELO live.** ELO is copied onto the signup when it's saved, so it goes out of date. It would be better to query each player's current ELO when it's shown, rather than store it with the signup.
- **Proposed: keep a draft on the edit page.** When a save is refused with "reload and try again" (a teammate saved, or a reviewer decided), reloading refills the form from the saved signup, so the team loses what it typed. New signups already keep a draft in the browser tab; the edit page should too. After the reload, it should show what changed on the saved signup since the draft was started, so sending the draft doesn't quietly undo a teammate's edit. As with new signups, a draft only comes back for the player who wrote it, and signing out clears it.

## Open questions

None.
