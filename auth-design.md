# Auth and permissions design

How the Discord bot (scrim-bot) and the website (VESAWeb) decide who someone is and what they may do. This is the design from the "VESA Auth & Authorization Proposal" (Claude Doc, 2026-11-29), plus what has actually been built and what we learned building it. It replaces the admin allowlist from VESAWeb's `docs/auth-setup.md` ("Epic 4"), which was never shipped.

## Status

| Rollout step                                                        | Status                                                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1. Discord login on Nhost, drop the admin allowlist                 | Built on `feature/discord-auth` (core 0.3.0)                                                      |
| 2. `permissions` and `role_permissions` tables                      | Built on `feature/discord-auth` (core 0.3.0)                                                      |
| 3. `can()` / `permissionsFor()` in core, bot uses them              | Core built on `feature/permissions` (core 0.4.0); bot switch on discord-bot `feature/permissions` |
| 4. Worker verifies the Nhost JWT and looks up roles                 | Not started                                                                                       |
| 5. Worker `/me`, admin dashboard on `/me`, lock down `/discord-api` | Not started                                                                                       |
| 6. `auth.users` → `players` relationship, display-name refresh      | Not started                                                                                       |
| 7. Retire `scrim_admin_roles`                                       | Code no longer reads it (core 0.4.0); dropping the table is still to do                           |

## The model in one paragraph

A person's **Discord user ID** is who they are. **Discord roles** decide server-wide staff permissions (scrim admin, league admin, moderator). **Our database** decides per-record roles (host of lobby X, admin of season Y). Every check, from any product, is one call into core: `can(actor, permission, scope?)`. The products differ only in where they get the user's role IDs. We never store who holds which Discord role.

## Sources of truth

| Question                                  | Answered by                                              | Why                                                                                                                                                     |
| ----------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who is this person?                       | Their Discord user ID                                    | Never changes; `players.discord_id` is what everything joins on. A website account is just a session that points at a Discord ID.                       |
| Which staff roles do they hold?           | Discord roles, read live                                 | Staff already manage roles in Discord (with an audit log). Leaving the server removes every permission automatically.                                   |
| What are they responsible for in the app? | Our database (`lobby_hosts`, `league_staff`, when built) | Facts about our own records; Discord roles can't say "host of _this_ lobby".                                                                            |
| What is their display name?               | `players.display_name`, refreshed by the bot             | One name everywhere. Nhost's `auth.users.display_name` is set once at sign-up and never refreshed (and on auth 0.33.0 it's in the old `name#0` format). |

The database would become the source of truth for staff roles only if we later need things Discord can't do: roles granted from the website, expiring roles, roles for people outside the servers, or approvals. The bot would then push roles out to Discord.

## Data model

Migration `1796005262385_add_role_permissions`:

- **`permissions(name, description)`**: the fixed list of permissions. Tracked by Hasura as an **enum table**, so `role_permissions.permission` is a GraphQL enum (`permissions_enum`) and an unknown name is rejected by a foreign key. Adding a permission is a migration. Seeded with `scrim_admin`, `lobby_host`, `league_admin` and `moderator`; `1797000000000_permission_groups` adds four more and rewords them (see Permission groups for the full list).
- **`role_permissions(id, discord_role_id, guild_id, role_name, permission, created_at)`**: maps a Discord role, from either the scrim or the league server, to a permission. Unique on `(discord_role_id, permission)`; one role can grant several permissions and several roles can grant one. `guild_id` is informational only (Discord role IDs are unique across servers) and is null for carried-over rows.
- **Carry-over:** the migration copies every `scrim_admin_roles` row into `role_permissions` as `scrim_admin`, because every one of those roles passes `memberIsAdmin` today. In production that is seven roles: Chief Executive Officer, Head of League, Head of Moderation, Head of Tech, League Admin, Lobby Host, The Void Admin. Nobody gains or loses access. `1797000000000_permission_groups` later replaced all of these rows (see Permission groups).
- **Local dev:** seeds run after migrations. Seed `1796005262386_role-permissions.sql` gives the dev "Scrim admin" role (`1324920593258250271`) every permission.
- **No Hasura permissions** on either table: only admin-secret callers (the bot, the Worker) read them.

### Permission groups

Migration `1797000000000_permission_groups` adds a permission per kind of staff work, and sets `role_permissions` to the confirmed "Discord roles by group" table (Claude Doc "VESA bot staff command access"). It deletes every earlier row first, so The Void Admin and the `scrim_admin_roles` carry-over go away.

| Permission                    | Group in the table | Commands / service checks                                                                                                                                                                             |
| ----------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scrim_admin`                 | Scrim Admin        | `/create-scrim`, bans, prio                                                                                                                                                                           |
| `scrim_staff`                 | Scrim Staff        | `/compute-scrim`, `/close-scrim`                                                                                                                                                                      |
| `manage_signups`              | Scrim Staff, Mods  | `/get-signups`, MMR, subbing / dropping / renaming another team, signing up with a missing Overstat link (only when that requirement is on)                                                           |
| `manage_player_links`         | All staff          | Overstat links for other players, `/get-user`                                                                                                                                                         |
| `league_admin`                | League Admin       | `/role-assign`                                                                                                                                                                                        |
| `manage_permissions`          | Department heads   | `/grant-permission`, `/revoke-permission`, `/list-permissions`                                                                                                                                        |
| `league_application_reviewer` | League Admin       | League applications: read every application, record reviews, edit forms (`LeagueApplicationService`). The `1797000000100_league_applications` migration gives it to every role holding `league_admin` |
| `manage_seasons`              | Head of League     | Create and edit league seasons (`LeagueSeasonService`). Migration `1797000000200_manage_seasons` gives it to Head of League and the all-permissions roles on both servers                             |
| `manage_signups_league`       | League Admin       | Approve or deny teams' league signup change requests (`LeagueService`). Migration `1797000000310_manage_signups_league` gives it to every role holding `league_admin`                                    |

**Chief Executive Officer, Head of Tech and Head of Operations hold every permission**, on both servers. A migration that adds a permission also grants it to those six roles, so they can always grant and revoke it.

`lobby_host` and `moderator` stay in the enum but nothing checks them yet. Roles hold them only so they can grant them: Head of Moderation holds `moderator`, Head Of Scrims and Head of League hold `lobby_host`, and Chief Executive Officer, Head of Tech and Head of Operations hold both.

Granting and revoking (`AuthService.grantPermission` / `revokePermission`) need `manage_permissions` **and** the permission being changed, so nobody can hand out more than they hold. Revoking `manage_permissions` from the last role that has it throws `LastPermissionHolderError`. A role with no rows simply grants nothing; granting to it inserts its first row.

Planned, not built: `lobby_hosts(lobby_id, player_id)`, `league_staff(season_id, player_id, permission)`, optional `audit_log(actor_discord_id, action, target, at)`.

### Transition: two tables for a while

Bots on core 0.3.0 or older read `scrim_admin_roles` through `AuthService.memberIsAdmin`, and their `/add-admin-role` / `/remove-admin-role` write to it. Core 0.4.0 removed `memberIsAdmin`, `addAdminRoles` / `removeAdminRoles` and the `scrim_admin_roles` DB queries outright (pre-release, so no deprecation period): use `can(actor, "scrim_admin")`, `grantPermission(actor, roles, "scrim_admin")` and `revokePermission(actor, roleIds, "scrim_admin")` (the leading `actor` arrived in core 0.6.0). No code reads `scrim_admin_roles` any more; only the table remains, for a later migration to drop.

No admin roles were changed with the old commands after `add_role_permissions` deployed, so its one-time copy is still accurate and no re-sync is needed. **Between core 0.4.0 merging and the bot running it, don't use `/add-admin-role` or `/remove-admin-role`**: the old bot would write only to `scrim_admin_roles`, and the new bot would not see it. If that happens anyway, copy the change into `role_permissions` with a migration.

## Enforcement

```ts
authService.can(actor, "scrim_admin"); // Promise<boolean>
authService.can(actor, "lobby_host", { lobbyId }); // scope accepted, not read yet
authService.permissionsFor(actor); // Promise<Set<Permission>>, for building UI
authService.requirePermission(actor, "scrim_admin"); // throws UnauthorizedError
authService.grantPermission(
  actor,
  [{ discordRoleId, roleName, guildId }],
  "lobby_host",
);
authService.revokePermission(actor, [discordRoleId], "lobby_host");
```

**Admin actions check inside core (core 0.6.0).** Every admin-only service method takes the `Actor` as its first argument and calls `requirePermission(actor, <permission>)` before touching any data, so neither the bot nor the Worker can skip the check. Today that is:

| Service               | Methods                                                  | Permission                                            |
| --------------------- | -------------------------------------------------------- | ----------------------------------------------------- |
| `SignupService`       | `banPlayers`, `removeSignupsWithBannedPlayers`           | `scrim_admin`                                         |
| `BanService`          | `addBans`, `expungeBans`, `findSignupsWithBannedPlayers` | `scrim_admin`                                         |
| `PrioService`         | `addPrio`, `setPlayerPrio`, `expungePlayerPrio`          | `scrim_admin`                                         |
| `ScrimService`        | `createScrim`                                            | `scrim_admin`                                         |
| `ScrimService`        | `computeScrim`, `closeScrim`                             | `scrim_staff`                                         |
| `MmrService`          | `getMmrMap`                                              | `manage_signups`                                      |
| `OverstatService`     | `getPlayerFromOverstatLink`                              | `manage_player_links`                                 |
| `AuthService`         | `grantPermission`, `revokePermission`                    | `manage_permissions` and the permission being changed |
| `AuthService`         | `listRolePermissions`                                    | `manage_permissions`                                  |
| `LeagueSeasonService` | `getSeasons`                                             | `league_admin` or `manage_seasons`                    |
| `LeagueSeasonService` | `createSeason`, `updateSeason`                           | `manage_seasons`                                      |
| `LeagueService`       | `listSignupEditRequests`, `approveSignupEditRequest`, `denySignupEditRequest` | `manage_signups_league`                      |
| `LobbyBoardService`   | `publish`, `reopen`, `setLobbyCount`, `startRound`       | `manage_seasons`                                      |
| `LobbyBoardService`   | every other method (sort teams, accept or waitlist them) | `league_admin`                                        |

A new admin method follows the same rule, with the permission for that kind of work (see Permission groups). Methods that members also call (`addTeam`, roster changes, `getPlayerOverstat`, league signups) are not on this list. **Signups are public:** `getSignups` (teams, rosters, order, and each team's prio amount and reasons) takes no actor, and players' `elo` is already public through Hasura's `public` role. **MMR is private:** `getMmrMap` requires `manage_signups`, so MMR seeding (`seedLobbiesByMmr`) only works on data staff fetched. Of the member-callable methods, the ones that need a self-or-staff rule check it inside the method with `can()`: `RosterService` lets a team's own players change it and needs `manage_signups` for anyone else; `SignupService.addTeam` lets `manage_signups` holders sign up players missing an Overstat link when that requirement is on; `OverstatService.linkOverstat` / `getOverstatLink` let a member act on themselves and require `manage_player_links` for anyone else. The only other way to set an overstat is `resolvePlayerOverstatLinks`, which `LeagueService` runs on every signup, sub and roster change: whoever names a player can set their first link, but never change one already stored. `addPlayerOverstatLink`, which overwrites, is private. Pure helpers that read no data, like `seedLobbiesByMmr`, take no actor. Callers can still call `can()` first to show a friendly message; core's check is the one that counts. The bot's `AdminCommand` checks the same permission the command's core method requires. `LeagueSeasonService` is only called from the website's league admin page: any `league_admin` sees the seasons, but creating or editing one needs `manage_seasons` (Head of League), because that changes which season and which spreadsheets the bot and website use.

As built (core 0.4.0):

- `actor` is anything with `roleIds`: the bot's full `Actor` (`id` + `displayName` + `roleIds`), or `{ roleIds }`. The design's `discordId` / `nhostUserId` fields aren't needed for role checks, so `Actor` keeps its current shape until per-record checks or the Worker need them.
- `Permission` is a string union exported from core (`PERMISSIONS`), mirroring the `permissions` enum table. Adding a permission is a migration plus an entry in `src/models/Permission.ts`. Rows with a permission core doesn't know yet are ignored, so a migration can ship ahead of the code.
- `scope` (`{ lobbyId?, seasonId? }`) is accepted but not read: `lobby_hosts` and `league_staff` don't exist yet, so every check is role-level.
- No cache: each check reads `role_permissions` (one small query), the same cost as the old `memberIsAdmin`, so a granted or revoked role applies on the next command.
- `permission` is a Hasura enum (`permissions_enum`), so the queries write it as a bare GraphQL literal, after checking it against `PERMISSIONS`.
- Granting is an upsert on `(discord_role_id, permission)`: re-granting refreshes `role_name` instead of failing on the unique constraint.

- **Discord bot:** builds the `Actor` from `interaction.member.roles` (roles from the server the command was run in only), calls `can()` before acting, and passes the `Actor` to every admin method, which checks again in core. Discord's command permission settings only hide commands; they are not the security check.
- **Website:** the browser sends its Nhost access token to the Worker. The Worker verifies it, resolves the Discord ID, fetches roles from both servers, and calls `can()`. `/me` returns `{ discordId, displayName, permissions[] }` so VESAWeb can decide which UI to show.
- **Inside Discord:** channel access follows Discord roles natively. If the database assigns a per-record role (lobby host), the bot may also give a matching Discord role for channel access. That copy only goes database → Discord; authorization never reads it back.

Staff roles should match across the two servers but in practice drift, so someone can have more access on the website (which combines both servers) than in one server's bot commands. Accepted.

## How the Worker gets roles

One HTTP call per server, with the bot token the Worker already holds for `/discord-api`:

```
GET https://discord.com/api/v10/guilds/{GUILD_ID}/members/{discordUserId}
Authorization: Bot <DISCORD_BOT_TOKEN>
```

Called for the scrim and the league server in parallel, role lists combined. A 404 ("Unknown Member") means not in that server, which is normal. Cached about 60 seconds. We chose this live lookup over having the bot copy roles into a `member_roles` table: fewer moving parts, and a removed moderator loses website access within the cache window even if the bot is down. The copy option stays easy to adopt later; it only changes where the Worker gets `roleIds`.

Finding the Discord ID from a session: `auth.user_providers` has `provider_id = 'discord'` and `provider_user_id = <Discord user ID>` for the user. Whether a custom JWT claim can expose it (so the Worker skips the lookup) is still open.

| Credential               | Acts as               | Used for                                                                                            |
| ------------------------ | --------------------- | --------------------------------------------------------------------------------------------------- |
| OAuth client ID + secret | Our app, during login | Nhost runs "Sign in with Discord" with them (`DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` secrets) |
| A user's OAuth token     | That user             | Held by Nhost; we don't use it                                                                      |
| Bot token                | The bot account       | Everything the bot does, including reading members and roles                                        |

## Freshness

| Surface          | Role changes apply                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| Bot commands     | Immediately (roles come with each interaction)                                                                 |
| Website          | Within the Worker's cache, about 60 seconds                                                                    |
| Website sessions | Unaffected: the access token (15 min) and refresh token (30 days) prove identity only and carry no permissions |

## Security rules

- Only the bot and the Worker hold secrets (bot token, Hasura admin secret). Neither reaches the browser.
- The bot token is full control of the bot. If it leaks, reset it in the Discord Developer Portal.
- `/discord-api` must allow only specific endpoints, and only for signed-in callers; otherwise anyone can use the bot through it.
- The browser never writes to Hasura directly. It may read with read-only `public`/`user` permissions; every write goes through the Worker and `can()`.
- **Read grants for staff-only data.** Hasura can't see Discord roles, so a `user`-role read of staff-only rows is gated by a grant the Worker writes after checking the permission. The lobby sorting board is the first: `LobbyBoardService.getBoard` (league_admin) upserts the caller's Nhost user into `league_lobby_board_viewers` for four hours (the open page renews it every 30 minutes with `keepViewing`, which checks league_admin again), and the board tables' `user` select permission requires a live row there. The browser then subscribes to the board with its own JWT. Losing the role stops writes at once and reads when the grant runs out.
- No `is-admin` (or any permission) claim in the JWT. Permissions come from `/me`.

## Nhost configuration (as built)

In `nhost/nhost.toml`, deployed from `main`:

- `[auth.method.oauth.discord]` enabled, client ID and secret from `{{ secrets.DISCORD_CLIENT_ID }}` / `{{ secrets.DISCORD_CLIENT_SECRET }}`.
- `[auth.redirections]` `clientUrl = 'https://vesa.gg'`, `allowedUrls` = `https://vesa.gg`, `https://dev.vesa.gg`, `http://localhost:4200`.
- No custom claims.

Outside the repo (manual, done once):

- Nhost dashboard → Settings → Secrets: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`. Locally, the same keys in `.secrets`.
- Discord Developer Portal → OAuth2 → Redirects: `https://bsgzgiiagytbnyqsvebl.auth.us-east-1.nhost.run/v1/signin/provider/discord/callback` (production) and `https://local.auth.local.nhost.run/v1/signin/provider/discord/callback` (local).

Don't toggle sign-in methods in the dashboard: every deploy overwrites dashboard settings with `nhost.toml`.

## Known gaps and findings

- **Scope is not configurable on auth 0.33.0.** Production and local run `nhost/auth:0.33.0` (the Node version), which hardcodes Discord scopes to `identify` + `email` and ignores `scope`. Newer (Go) auth versions honour `scope = ['identify']`. Upgrading auth is its own change: it upgrades production auth on merge, so test login and existing users locally first.
- **Discord-only sign-in can't be enforced in `nhost.toml`.** There is no per-method switch for email/password; `[auth.signUp] enabled = false` blocks Discord sign-ups too. Mitigation: an account without a Discord provider has no Discord ID, so `can()` grants it nothing. Email verification is also required.
- **Production had seven admin roles, not one.** The proposal assumed only "Scrim admin" (`1324920593258250271`), which exists only in the dev seed.

## Testing locally

1. `nhost up --apply-seeds` (after `nhost down --volumes` for a clean start).
2. `select * from permissions;` → 8 rows. `select * from role_permissions;` → the migration's rows for the real servers' roles, plus 8 rows for the seeded Scrim admin role (one per permission).
3. Sign in: open `https://local.auth.local.nhost.run/v1/signin/provider/discord?redirectTo=http://localhost:4200` and copy `refreshToken` from the address bar.
4. Exchange it: `curl -s https://local.auth.local.nhost.run/v1/token -H 'Content-Type: application/json' -d '{"refreshToken":"..."}'`. Refresh tokens are single-use.
5. Decode `accessToken` (jwt.io): `https://hasura.io/jwt/claims` has `x-hasura-user-id`, no `x-hasura-is-admin`.
6. `auth.user_providers` has a `discord` row with your Discord ID in `provider_user_id`.

## Open questions

- Which bot owns the Worker's `DISCORD_BOT_TOKEN`: scrim-bot or a separate app? If scrim-bot, they share Discord rate limits.
- Does `/discord-api` already restrict which endpoints it forwards?
- Can a Nhost custom claim expose the Discord ID from `auth.user_providers`, or does the Worker look it up and cache it?
- Does fetching a single member need the Server Members privileged intent? scrim-bot has it, so this only matters for a different bot.
- Is `audit_log` in the first release?
