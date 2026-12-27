# Spec: roster changes

_Status: approved (2026-12-25), not built yet. Brief: [roster changes](../features/roster-changes.md). ADRs: [0008](../adr/0008-league-rule-limits-are-flags-not-refusals.md), [0009](../adr/0009-sub-and-roster-change-requests-are-checked-in-core-and-saved-to-nhost-first.md)._

Roster changes are sent, checked and decided the same way as sub requests. The shared rules are in the sub requests spec: [sending](sub-requests.md#sending-a-request-shared), [hard checks](sub-requests.md#hard-checks), [rule flags](sub-requests.md#rule-flags) and [deciding](sub-requests.md#deciding-requests-shared). This spec covers what's different.

## The league's rules on rosters

From the Discord rules (they can change each season, so limits are per-season settings, not code):

- **Rosters:** exactly 3 players. A player is on one team's roster in a league at a time, unless admins approve otherwise.
- **Roster changes:** up to 2 in the regular season. One change can swap several players. Any number of changes during placements count as 1 of the 2 together. Every change needs admin approval; changes that raise a team's skill a lot are usually denied (admin judgment).
- **Double replacements:** when a roster change replaces two players at once, the captain can start it, and the team can overrule it by majority vote.

## Asking for a roster change

- **Before the season starts, teams use signup change requests, not roster changes.** From the priority deadline until the season starts, a team changes players through a [signup change request](signup-change-requests.md); `/roster-change` and the website's roster change form are for after the season starts. The season start is day one of placements, so accepted teams use roster changes for the rest of placements.
- Once the season has started, any team in it that isn't dropped can send roster changes until the season's end date, placed or not.
- A roster change can swap one, two or three players. The limit counts requests, not players.
- **The bot can only swap one player at a time.** `/roster-change` links to the website's roster change form for swapping two or three at once, and says that, once the regular season has begun, separate requests each [count toward the limit](#counting-roster-changes).

## Hard checks

These refuse the request, on top of the [shared ones](sub-requests.md#hard-checks).

- The season has started. Before that, the refusal links to the signup edit page, or for a team without an application says to ask a League admin.
- No incoming player is already on the team, or listed twice.
- The swap wouldn't give the team the same three players as another active team this season (see [players on two teams](players-on-two-teams.md)). A rejected team isn't active, so this doesn't apply to it.

## Rule flags

These are shown to admins and don't refuse the request, on top of the [shared ones](sub-requests.md#rule-flags).

- The roster change limit is reached (see [counting roster changes](#counting-roster-changes)).
- Late: sent after the season's [review cutoff](season-schedule-and-settings.md#rule-settings) on a day the team's division plays, so admins notice it before that night's games. For a team that isn't placed, it uses the division the requester picked, and the flag says so.
- An incoming player is on another active team this season. It names the player and the other team, and shows both teams' review status. This is a flag so a player can move between teams in quick succession without the order of approvals mattering (see [players on two teams](players-on-two-teams.md)).
- It replaces two or more players (admins confirm the team agrees, since the team can overrule it by majority). The bot sends one swap at a time, so core counts the different players going out across this request, the team's other pending roster changes, and its approved ones sent within 14 days of this one. That way the flag stays on the second swap after the first is approved. A player who only joined the team through one of those changes doesn't count, since replacing them again isn't a second player lost.
- Approving it would remove a player who is the player out on approved subs for future weeks (listed). Those subs stay approved either way.

## Counting roster changes

**Counting starts once a team is accepted** (decided 2026-12-26). This is a stand-in: the limit should count from when a team first plays, but core can't tell that accurately until league game data is tracked (see [future work](#future-work)). Until then, a team that plays placements before it's accepted can change players without using its limit. Admins still approve a placed pending team's changes, and can take that into account. A waitlisted team that fills in for a no-show saves its changes directly, so nobody approves those.

For an accepted team, what a player change counts as depends on when it was sent:

| When | How the team changes players | Counts as |
|---|---|---|
| Until the priority deadline | Edits its signup directly | Nothing |
| From the deadline until the regular season begins | Signup change request, or a roster change once the season has started | 1 for all of them together |
| Once the regular season has begun | Roster change, or an edit to a signup change request that's still open | 1 each |

- The league's "placement changes count as 1" rule is applied by counting approved requests that changed the team's players, both signup change requests and roster changes. The [season schedule](season-schedule-and-settings.md#when-the-regular-season-begins) says when the regular season begins.
- **A player change means a different player on the team,** compared by Discord ID. Changing a player's details (rank, platform, Overstat link, last season's team or division) or the order of the players doesn't count. The signup history marks a player as changed for those too, so its changed fields can't be used to count.
- Only requests sent while the team was accepted count, even if its status changes before they're approved.
- Editing a signup change request sends it again, so an edit after the team is accepted or the regular season begins counts by the new date and status.
- Each request (signup or roster change) therefore stores the team's review status when it was sent, since history only has the status and time at approval. For requests of either kind sent before that's stored, the status at approval is used.
- A team without an application has no status, so its roster changes count as if it were accepted.
- Renames, answer fixes, player detail fixes and direct saves don't count. That includes every change made before the priority deadline, however many there are.

## Approving a roster change

- It swaps the players on the team in Nhost and adds an entry to `league_team_signup_history` (source: roster change). A team without an application gets a history entry with no review status or application version.
- It also moves the application's `updated_at`, so a signup edit loaded before the swap is refused as stale rather than undoing it (as in [ADR 0003](../adr/0003-requests-are-guarded-by-the-version-they-were-made-against.md)).
- It doesn't change the application's review status, and doesn't flag the application as changed since its last review: an admin has already approved the swap. It's still in the history. Today core raises the flag for any history entry since the review, so it must stop raising it when roster changes are the only ones. If something else raises it, what changed includes the roster changes too, so reviewers see the players as they are now. For example, if an approved signup request swaps Alex for Blake and a roster change then swaps Blake for Casey, the flag shows Alex → Casey.
- The roster sheet stays hand-maintained for now.
- Approval re-checks that the team wouldn't end up with the same three players as another active team. It doesn't refuse one player being on another active team; the admin sees the flag. It doesn't re-check the League Discord either (as in [ADR 0006](../adr/0006-only-new-players-must-be-in-the-league-discord.md)); the admin sees new players who aren't in it.
- **It can't be approved before the season starts** (decided 2026-12-26). This only affects [requests from before go-live](sub-requests.md#requests-from-before-go-live-shared), since new ones can't be sent that early. Until then the request stays in the queue, where an admin can deny it, and the team can send a signup change request instead.
- **It can't be approved while the team has an open signup change request,** because the swap would make that request out of date and the team would have to send it again. The admin sees why, and decides the signup request first (or the team withdraws it). Deciding it needs `manage_signups_league`, while roster changes need `league_admin`. The split is intentional (decided 2026-12-26), and every role with `league_admin` was given both. An admin with only `league_admin` asks one who has the other, or the team withdraws the request.

## What changes for sub requests

- An approved sub for a future week whose player out is later removed by a roster change stays approved. The admin sees it as a flag on the roster change before approving it (see [rule flags](#rule-flags)).
- An approved roster change can take the player out off the team while a sub request is pending. Approving that sub is then refused.

## Edge cases

- A player removed by an approved roster change loses the right to send requests for that team right away.
- The public teams list shows a roster change once it's approved, not while pending.
- Two pending roster changes for the same team: the second one approved is refused if the first changed the players it swaps.
- Known limitation, once [edits after the season starts](signup-change-requests.md#approved-change-edits-after-the-season-starts) are built: if a season's signups close before it starts, teams can't change players in between. Signup changes are closed and roster changes haven't opened. Subs can still be requested.

## Rollout and testing

- The migration adds:
  - To roster changes: the decision fields (including the flags at the time), `checked_by_core` (see [requests from before go-live](sub-requests.md#requests-from-before-go-live-shared)), the Discord channel and message IDs of the [bot's message](sub-requests.md#sending-a-request-shared), and a child table with one row per swap. Existing swaps are moved into it, and the old player columns (`player_out_id`, `player_in_id`) are dropped.
  - To signup change requests and roster changes: the team's review status when the request was sent.
  - To `league_team_signup_history`: a roster change source. The review status and `application_updated_at` columns become optional, for teams without an application.
- Ships together: the migration, core, the bot (requester checks, team division still asked for but only used when the team isn't placed, core's new errors, the link to the website for swapping more than one player), and the website (the send and withdraw form, roster changes in the admin queue, and on the [application review](application-review.md) page, the live list update and the "A roster change was approved" message).
- **Roster changes the old bot sends after the migration are refused,** so none is saved without its swap. The migration goes live when core is merged, before the bot is updated, and the old bot still writes the dropped columns, so Nhost refuses the write. The [bot release that saves to Nhost first](sub-requests.md#bot-release-nhost-first-shared) must be live before the migration. With it, the team is told "Roster change not made" and nothing reaches the sheet, so they send it again once the new bot is out. Without it, the team would be told it went through.
- Must not ship before the signup part of [players on two teams](players-on-two-teams.md), which ships with [application review](application-review.md).
- The new [sheet columns](sub-requests.md#deciding-requests-shared) are added by hand to the "Roster Change Requests" tab, in the template and in Season 16's sheet, before go-live. As with subs, rows from before then aren't updated.
- Goes live before Season 16 starts, for the reasons in [sub requests](sub-requests.md#rollout-and-testing). Requests from earlier seasons aren't imported, and any already in Nhost stay out of the queue.
- Season 16's old `pending` roster changes show up in the queue at go-live. Admins can deny them right away, and approve them once the season has started (see [requests from before go-live](sub-requests.md#requests-from-before-go-live-shared)).
- Testing: unit tests in core, including the "changed since review" flag with only a roster change (not flagged) and with a roster change before or after another change (flagged, showing the current players), the limit (a player's details changing doesn't count), the double replacement flag (two pending swaps, one pending and one approved within 14 days or longer ago, and the same spot swapped twice), and roster changes from before go-live (approved with the usual checks, refused before the season starts, and with no team ID until the admin picks the team), plus a run on local Nhost with a season whose weeks are around the current time.

## Future work

- **Discord reactions,** shared with [sub requests](sub-requests.md#future-work): the bot reacts to a request's message when it's decided, and admins can decide one by reacting.
- **Count from a team's first game.** Once league game data is in Nhost, player changes count toward the limit from the first match a team plays, whatever its review status. This replaces counting from when it's accepted.

## Open questions

None.
