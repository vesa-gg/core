# VESA Backend Extraction — Migration Plan

*Written after reviewing `scrim-bot` and `VESAWeb` on disk (CLAUDE.md, `src/db`, `src/services/auth.ts`, `nhost/`, `DEPLOYMENT.md`, `worker/index.js`, `wrangler.jsonc`, `.github/workflows`, and `git ls-files` in both repos).*

## Current status

*Updated as decisions get made and work lands — see the status note at the top of each numbered section below for the reasoning behind each entry.*

| Phase | Status |
|---|---|
| 1. Reconcile production Nhost schema | In progress — production pulled into `core/nhost/` with `nhost init --remote` on `feature/nhost` (`nhost config pull` matches it); local replica check against production next. Findings in §3 |
| 2. Create `core` repo, move framework-agnostic code out of scrim-bot | Done — `src/db`, `src/services`, `src/models`, `src/repositories` moved, tests moved and passing. The `nhost/` project wasn't moved — it was pulled fresh from production instead (see §3) |
| 3. Decouple `AuthService`, introduce `Actor` | Done — `roleIds: string[]` plumbing and `Actor` (identity + roleIds) built. The admin/trusted-caller kind is deliberately deferred until a real caller needs it, see §2 |
| 4. Add user-actor support (JWT verification, Discord role lookup) | In progress — see [`auth-design.md`](auth-design.md). Redesigned by the "VESA Auth & Authorization Proposal": Discord roles map to permissions in `role_permissions`, one `can(actor, permission)` in core, Worker looks roles up live. Rollout steps 1–2 (Discord login, `permissions`/`role_permissions` migration) shipped in core 0.3.0; step 3 (`can()`/`permissionsFor()`, admin-role commands on `role_permissions`) is on `feature/permissions` for 0.4.0. The earlier admin allowlist was dropped before it shipped |
| 5. Wire scrim-bot to consume the package | Done — core released as `v0.1.0`; scrim-bot 2.0.0 (#194) pins `github:vesa-gg/core#v0.1.0`, duplicated source and tests deleted, deployed to production. scrim-bot's `nhost/` stays until §3 |
| 6. Wire VESAWeb's Worker | In progress — core side: `@vesa-gg/core/web` entry point and a fetch-based Sheets client (`feature/worker-compatible-sheets`); VESAWeb's league signup moves onto `LeagueService` next |
| 7. Turn on Nhost's Git integration | Connected — production deploys from `main` (no `release` branch), see §3 for the trade-offs accepted |
| 8. Cleanup | Not started |

Other decisions locked in along the way: the package ships as `@vesa-gg/core` via git-tag dependency (§1, §4); `DB` stays abstract-class-plus-mock rather than becoming provider-agnostic (§5); the domain-scoped repository split beyond League is deferred (§5); the GraphQL-injection issue in `db.ts` is fixed (§5). See "Divergences and concerns since implementation started" at the end of this document for gaps that surfaced during the move that this plan didn't anticipate.

## What the current codebases actually tell us

A few facts from the repos should drive the design, so they're worth stating up front:

- **scrim-bot** already has the seam you want: an abstract `DB` class with one concrete `NhostDb` implementation (ADR-0007), talking to Hasura over GraphQL using the **admin secret** — every query bypasses Hasura's row-level permission system entirely. Authorization is 100% custom app code: `AuthService.memberIsAdmin(member: GuildMember)` checks a Discord member's role IDs against an `admin_roles` table. This is your "admin key, server enforces authorization" model.
- **VESAWeb** does not have an equivalent server-side authorization layer today. The Angular app calls Nhost directly from the browser with the user's own JWT (Discord OAuth via Nhost Auth), and the one place VESAWeb *does* run server-side code — its Cloudflare Worker (`worker/index.js`) — already proxies Discord and Google Sheets calls and holds real secrets (`DISCORD_BOT_TOKEN`, `GOOGLE_SERVICE_ACCOUNT_KEY`). Notably, the Worker's own comment explains why it hand-rolls a Google JWT signer with Web Crypto instead of using `googleapis`: that package is Node-only and doesn't run in the Workers runtime. That constraint applies to anything you put in this Worker, including the new backend.
- **The Nhost project is currently split and inconsistent**, exactly as you described. `scrim-bot` tracks a real (if oddly double-nested — `nhost/nhost/config.yaml`, `nhost/nhost/migrations/…`) Nhost CLI project in git: 22 migrations, Hasura metadata, seeds, email templates. `VESAWeb` has its own local `nhost/`, `.nhost/`, `functions/`, `.secrets` — but `git ls-files` shows **none of it is tracked**; it's a stray local `nhost init` scaffold. Neither repo's CI runs `nhost`/`hasura migrate` against production anywhere — confirmed by reading both `.github/workflows/*`. So "production was always handled manually" is literally true of the tooling, not just a description.

Everything below is designed around those facts rather than a hypothetical clean-slate.

---

## 1. How the two apps should consume the new backend

**Decided — implemented.** Ships as `@vesa-gg/core`, an installable TypeScript package rather than a third always-on service, distributed via git-tag dependency. `package.json`'s `prepare` script runs the build on `npm install` (git-tag installs don't ship a pre-built `dist/`), and the tag/release GitHub Actions mirror scrim-bot's existing `bump-version.sh` machinery. Both consumers pin to an exact tag, not a range, and bump deliberately — this is shared code two production surfaces depend on, so silent floating upgrades are the wrong default.

**Constraint this puts on the package — not yet fully met:** since it needs to run inside VESAWeb's Cloudflare Worker as well as Node, it must be written against **web-standard APIs only** — `fetch`, Web Crypto, `URL`, no `fs`, no Node-only SDKs (`@googleapis/sheets`, `@huggingface/hub` stay in the apps that use them, not in the shared package). This isn't a hypothetical restriction — VESAWeb already hit it once and worked around it by hand-rolling a Web Crypto JWT signer instead of using `googleapis`. See "Divergences and concerns since implementation started" at the end of this document for the specific files that currently violate it.

---

## 2. Handling the two authorization modes

> **Auth and permissions now have their own doc: [`auth-design.md`](auth-design.md).** It covers the Discord-roles → `role_permissions` model, `can()`, how the Worker looks up roles, the Nhost config as built, and known gaps. The section below is the original reasoning for the Actor split and is kept for history.

**Decided — partially implemented.** The design below — every backend action takes an `Actor` argument, with an admin case and a user case — is the settled model, not an open proposal. Built so far: `AuthService.memberIsAdmin` takes a plain `roleIds: string[]` instead of a `GuildMember`, and an `Actor` type (identity + `roleIds`) threads through `RosterService`/`SignupService` in place of separately-passed `(user, roleIds)` pairs — that's the `user` case below, built early because scrim-bot's own commands needed it too. Deliberately deferred: the `{kind: "admin"}` case. It's for a caller with no real Discord identity behind it (a scheduled job, a maintenance script, a webhook), and no such caller exists today — every real caller is a person, via Discord or via an Nhost login. Adding it early would mean an unused, permanent auth-bypass path plus a breaking `Actor` change for scrim-bot, so it gets added alongside the first caller that needs it. Not yet built: JWT verification against Nhost's JWKS, and the Discord REST role-lookup path for VESAWeb's Worker.

Every backend action (the equivalent of today's service methods — `closeScrim`, `addPrio`, `insertLeagueSignup`, etc.) takes an actor argument that's one of:

```ts
type Actor =
  | { kind: "admin" }                                              // trusted server-to-server caller
  | { kind: "user"; nhostUserId: string; discordId: string; roleIds: string[] };
```

*(What's built today: `interface Actor extends DiscordUserRef { roleIds: string[] }` — the shape of the `user` case above, minus `kind` and `nhostUserId` — used so far only for scrim-bot's own Discord-originated callers in `RosterService`/`SignupService`. The `kind: "admin"` case and `nhostUserId` field still need to be added when the user-actor and Worker work below starts.)*

- **Admin actor** — used by scrim-bot, exactly like today's `AdminCommand`/`MemberCommand` split, just generalized past Discord commands. Nothing new to invent here; scrim-bot already holds the Nhost admin secret and already gates admin-only operations at the command layer.
- **User actor** — used by VESAWeb's Worker. This is the part that needs new work, because two things scrim-bot gets "for free" from being a live Discord bot don't exist on the website side:

  1. **Identity.** scrim-bot gets a `GuildMember` object straight from the Discord gateway. VESAWeb only has whatever Nhost's Discord OAuth flow put in the user's JWT. The package needs to verify that JWT itself (Nhost publishes a JWKS endpoint — verify with something like `jose`, no network call to Nhost needed per request) and pull the Discord user id out of it.
  2. **Role membership.** `AuthService.memberIsAdmin()` today takes `member.roles.cache` — a live list of Discord role IDs, only obtainable from an active gateway connection, i.e. only inside the bot process. The website has no such thing. **This is a real gap to close, not just an abstraction to add:** change `memberIsAdmin` to take a plain `roleIds: string[]` instead of a `GuildMember`, so scrim-bot can keep passing what it already has, and give VESAWeb's Worker a way to fetch the same information — a call to Discord's REST API (`GET /guilds/{guildId}/members/{discordId}`) using the bot token the Worker already holds (it's already proxying authenticated Discord calls today via `/discord-api`, so the token is already in place; you're reusing an existing secret, not adding one).

Once both call sites can produce a `roleIds: string[]`, every existing admin check (`admin_roles` table lookup) works unmodified for both actor kinds — you're not building a second authorization system, you're feeding the existing one from a second source of role data. Non-admin, "do this on your own behalf" actions (e.g. a user changing their own team's roster) get their own predicate — check `discordId`/`nhostUserId` against ownership of the row being modified, same shape as scrim-bot's existing `*NoAuth`-suffixed vs. auth-checked DB methods (`replaceTeammate` vs `replaceTeammateNoAuth`) — that pattern already models "caller-scoped" vs "pre-authorized" access; it just needs to live at the actor layer instead of being two separate DB methods per action.

Practically: the Worker validates the incoming JWT + fetches roles, builds a `user` Actor, and calls the shared package. It never receives or forwards the admin secret, and the browser never sees anything but its own Nhost session token — the trust boundary is exactly where it is today (server-side only), just extended to cover VESAWeb's Worker in addition to scrim-bot.

---

## 3. Getting the Nhost connection clean

**Decided — in progress.** Planned to happen after step 5 (scrim-bot wired to consume `core`), not before it — reversing the original de-risk-first sequencing this section used to recommend. The approach has also changed from what this plan originally proposed: rather than moving scrim-bot's tracked `nhost/nhost/` project into this repo and reconciling it by hand against production, the decision is to initialize a fresh Nhost CLI project inside `core`, connect it to the production project, and let the CLI pull the live schema down directly.

That doesn't remove the underlying risk: production has never actually been driven by what's in git, and the tracked migrations in scrim-bot are a *reconstruction*, not a true history — there's no guarantee they'd produce an identical schema if replayed from scratch (manual tweaks made directly in the Hasura console wouldn't be captured). Confirming the freshly-pulled schema actually matches what's live is still a necessary step before turning on automatic deploys, whichever way it's pulled down.

**Done so far (on `feature/nhost`):**

- `nhost login`, then `nhost init --remote` from the `core` repo root, picking the production **VESA-apex** project (subdomain `bsgzgiiagytbnyqsvebl`, us-east-1). This pulled the config, a single `nhost/migrations/default/<ts>_init/up.sql` schema dump, Hasura metadata, and email templates. A follow-up `nhost config pull` produced a byte-identical `nhost.toml`, so the pulled config is the real cloud config, not CLI defaults.
- Layout: the Nhost project root is the `core` repo root — `nhost/` (config, migrations, metadata, seeds, emails) and `functions/` (empty stub) are tracked; `.nhost/` and `.secrets` are gitignored. `.secrets` holds the CLI's local-dev default values, not production secrets. `npm run nhost` runs `nhost up --apply-seeds` from the root (scrim-bot's double-nested `nhost/nhost/` layout is not carried over).
- **`nhost init` overwrites `.gitignore`** (down to `.nhost` and `.secrets`). It was restored by hand; watch for this if init is ever re-run.
- Seeds: scrim-bot's three non-empty seed files (static values, admin roles, Google Sheets ids, a league season) copied into `nhost/seeds/default/`. Seeds are local-dev only — Git-integration deploys apply migrations and metadata, not seeds; only `nhost up cloud --apply-seeds` would push them to a cloud project.

**Findings from the pull:**

- **Discord OAuth is off in production** (`[auth.method.oauth.discord] enabled = false`), along with `auth.redirections.clientUrl = 'http://localhost:3000'` and `hasura.settings.devMode = true`. VESAWeb's Discord login (its `docs/auth-setup.md`, "Epic 4") was never applied. Its Discord login and redirect settings are ported to core's `feature/discord-auth`; its admin allowlist (`admin_users`/`admin_discord_ids`, the `user_providers` trigger, the `is-admin` claim) was deliberately not ported and is replaced by `permissions`/`role_permissions` (see the auth proposal). `clientUrl` and `devMode` should be reviewed before prod deploys are driven from git.
- **Schema vs scrim-bot's tracked copy:** production tracks 30 tables; scrim-bot's metadata has 32 files. `admin_key_value` is a stale metadata file (the table was renamed to `static_key_value`). `scrim_player_stats` doesn't exist in production but is still listed in core's `DbTable` enum — unused, safe to remove.
- **Hand-made production changes confirmed:** `league_seasons.roster_sheet_id` is `NOT NULL` in production but nullable in scrim-bot's tracked migration (`1778263220374`), and the `google_sheet_id`/`google_sheet_name`/`google_sheet_range_start` columns added in `1775931292313` are gone. scrim-bot's league seed still used the old shape; the copy in `core/nhost/seeds/` was updated to match production (old columns removed, a `roster` sheet row + `roster_sheet_id` added).
- Versions pinned by the pulled config: Hasura `v2.38.0-ce`, Auth `0.33.0`, Postgres `14.13-20240909-1`, Storage `0.6.1`.

**Still to do:** run the local replica (`npm run nhost`) and compare it against production in the Hasura console — tables, relationships, permissions, auth settings — before step 7. Do **not** run `nhost up cloud` against production: it re-applies the full local project state to the cloud project.

**Automatic deploys, once the schema is pulled down:**

- **Decided:** use Nhost's built-in Git integration (connect the Nhost project to `core` + branch in the Nhost dashboard), not a hand-rolled GitHub Action — it's built for exactly this, and the base directory is configurable — here it's the repo root, which contains the `nhost/` folder next to the package source.
- ~~Mirror VESAWeb's promotion ritual: dev Nhost environment on `main`, prod on a `release` branch promoted via `git merge --ff-only main`.~~ **Revised — decided:** there's one Nhost project (production **VESA-apex**), and it's connected directly to `core`'s **`main`** branch, base directory = repo root. Chosen for simplicity on a one-maintainer project. **Accepted trade-offs:**
  - **Merging to `main` is deploying to production.** There's no promotion step between a merged migration and the live database.
  - **Every push to `main` triggers a deployment**, including code-only changes that don't touch `nhost/` (Nhost's docs describe no path filter). These are effectively no-ops — already-applied migrations are skipped and metadata/config match what's live — but they show up in the Deployments list.
  - **Consumers lag the schema.** scrim-bot (and later VESAWeb's Worker) run a *pinned* core tag, so a schema change goes live before the code that depends on it is bumped. A rename or drop of something a pinned consumer still uses breaks production immediately.
- **Rules that follow from this:**
  - **Schema changes must be backward-compatible (expand → migrate → contract):** add the new column/table first, ship and bump consumers onto code that uses it, and only drop the old thing in a later PR once no pinned consumer references it. A change that can't be made additive is the trigger to revisit a `release` branch or a separate dev project.
  - **No schema, permission, or settings edits in the production dashboard/console.** Make them in the local console (`npm run nhost`) so they land as migration/metadata files. Each deploy re-applies metadata and `nhost.toml` from git ("overwriting any changes currently in there"), so dashboard edits get reverted and console-only schema changes reintroduce the drift this section exists to remove.
  - **Protect `main`**: changes go through a PR with the build/test check passing.
  - Seeds never deploy; secret *values* live in the cloud (dashboard or `nhost secrets …`), and every `{{ secrets.X }}` in `nhost.toml` must exist there.
- **Pre-flight done:** production's Hasura migration state (`hdb_catalog.hdb_version.cli_state`) already records the pulled init migration `1795993309450` as applied (`false` = not dirty), so the first deploy skips it rather than re-running `up.sql` against existing tables. The state also lists three untracked historical versions (`1735797225230`, `1735797404493` — scrim-bot's old init — and `1776039420684`); server-only versions are ignored by `migrate apply`. Local replica (`npm run nhost` with seeds) runs.
- Add a PR check that validates migrations before merge (dry-run apply against a staging project) — the same "catch it in CI, not in prod" principle scrim-bot's `pr-check.yml` already applies to app code.

---

## 4. Repo name

**Decided — implemented.** `core`, published as `@vesa-gg/core` — signals "shared domain library" rather than a hosted, independently-running backend, matching §1.

---

## 5. Should the backend be DB-provider agnostic?

**Decided — implemented.** Kept the `DB` abstract-class-plus-mock pattern (`DB`/`NhostDb`/`DbMock`, moved into `core` as-is) rather than pursuing full multi-provider portability. Nhost's Auth, Storage, and migration/metadata tooling are already Postgres+Hasura-specific by construction, so a swappable `DB` interface would only ever abstract the query layer — "provider agnostic" would be more illusion than insurance. The existing abstraction earns its keep for a narrower, real reason instead: `DbMock` makes services unit-testable without a live database.

Two follow-on items from this decision:

- **Deferred, not a current priority.** Splitting the monolithic `DB` class into domain-scoped repositories (`ScrimRepository`, `PlayerRepository`, `LeagueRepository`, …), as ADR-0007 and CLAUDE.md suggest. Only `League` ended up with its own repository split so far, driven by the Sheets integration rather than this general pattern.
- **Fixed (`feature/worker-compatible-sheets`).** Every value interpolated into a query now goes through `gqlString()` (`src/db/graphql-string.ts`, a `JSON.stringify` string literal); `test/db/graphql-string.test.ts` parses the generated queries and checks injection payloads stay a single string. Original note: the GraphQL-injection issue ADR-0010/CLAUDE.md flag: `db.ts` still builds several queries via unescaped string interpolation (e.g. `insertPlayerIfNotExists` does `discord_id: "${discordId}"` directly) — low cost to fix now, much higher cost once two production surfaces depend on the shared query builder instead of one.

---

## Suggested phased sequence

1. **Reconcile production schema** (§3) — a fresh Nhost CLI project connected to production, pulling the live schema down directly. **Status: in progress** — pulled into `core/nhost/` on `feature/nhost`; local replica check against production next. See §3 for what was pulled and what it turned up.
2. **Create the new repo** (`core`, per §4); move the framework-agnostic pieces out of scrim-bot — `src/db`, `src/services`, `src/models`. Leave Discord-specific glue (`Client.ts`, commands, events, the `discord.js` dependency itself) in scrim-bot. **Status: done.** The `nhost/` project was not moved; step 1 pulls it fresh from production instead, see §3.
3. **Decouple `AuthService`** from `discord.js`'s `GuildMember` → plain `roleIds: string[]`; introduce the `Actor` type from §2. **Status: done** — the `roleIds: string[]` plumbing and `Actor` (identity + roleIds) are in; the admin/trusted-caller kind is deferred until a caller needs it, see §2.
4. **Add user-actor support**: JWT verification against Nhost's JWKS, plus the Discord role-lookup path VESAWeb's Worker will call over REST using its existing bot token. **Status: not started.**
5. **Wire scrim-bot** to consume the package (git-tag dependency), delete the now-duplicated source, run the existing Jest suite as a regression check (it's already fairly thorough per CLAUDE.md — good safety net for this step specifically). **Status: done** — `core` tagged `v0.1.0`; scrim-bot 2.0.0 (#194) depends on `github:vesa-gg/core#v0.1.0`, its duplicated `src/db`, `src/models`, `src/repositories`, services, and their tests are deleted, and commands build an `Actor` from the `GuildMember` via `toActor()`. Regression check: test count matches pre-migration main (314 = core 172 + scrim-bot 142), slash-command definitions are byte-identical, smoke-tested on the dev bot before deploying. scrim-bot's `nhost/` project was intentionally left in place for §3.
6. **Wire VESAWeb's Worker** to import the same package and expose the specific user-authorized actions the site needs. This is also the natural point to retire the transitional Google-Sheets league-signup path in `worker/index.js` (explicitly marked transitional in `DEPLOYMENT.md`, waiting on "the Nhost migration") — once the site can write to Nhost through properly authorized actions instead of a Sheets side-channel, that workaround goes away. **Status: not started.**
7. **Turn on Nhost's Git integration** against the new repo — production connected to `main`, base directory = repo root (see §3 for why not dev/`release`, and the rules that come with it). **Status: ready** — pre-flight migration-state check passed; connect once `feature/nhost` is merged.
8. **Cleanup**: remove `nhost/` from scrim-bot, remove the dead local scaffold from VESAWeb, update both repos' `CLAUDE.md`/`README.md`/`DEPLOYMENT.md` to point at the new repo as the source of truth for DB/domain logic. Drop `scrim_player_stats` from `DbTable`. **Status: not started** (scrim-bot's `CLAUDE.md` already points at core for domain/DB code).

Steps 2–6 can happen on a branch without touching production; nothing user-facing changes until step 6 actually lands new routes, and step 7 is the only step that changes how the database itself gets deployed. With step 1 now planned after step 5 instead of before it, that de-risking rationale no longer applies in the same way — worth keeping in mind when step 1 actually comes up.

---

## Divergences and concerns since implementation started

*Added after moving `src/services`, `src/models`, `src/db`, and `src/repositories` verbatim out of scrim-bot and getting `core` to build and pass its test suite. This is a working list — update it as new gaps between this plan and the actual implementation turn up, rather than letting them go unrecorded again.*

### Node-only dependencies currently living in this package

§1's constraint says this package must run on web-standard APIs only — no `fs`, no Node-only SDKs — so it can run inside VESAWeb's Cloudflare Worker as well as Node. As of the initial extraction, three files violate that and will need work before step 6 (wiring VESAWeb's Worker) can happen:

- **`src/services/mmr.ts`** — caches API responses to a local file via `node:fs`. Needs a Workers-compatible cache (KV, Cache API) instead of the filesystem.
- **`src/services/hugging-face.ts`** — uses `undici`'s `Agent` for a custom-timeout fetch dispatcher. `undici` is Node-only; the Worker's native `fetch` already supports comparable timeout options and should be used instead.
- **`src/repositories/league-sheet.repository.ts`** — authenticates with `google-auth-library` against a service-account key read from a local file path (`service-account-key.json`), which is both Node-only (`fs`) and Heroku-deployment-specific (scrim-bot's `scripts/create-config.sh` writes that file at build time). Needs the key material injected via config instead of a static file path — the same approach the Worker already uses to hand-sign its own Google JWTs with Web Crypto (see `worker/index.js`, referenced in §1 above).

  **Resolved (`feature/worker-compatible-sheets`):** `LeagueSheetRepository` now takes a `SheetsClient`; core's `GoogleSheetsClient` implements it with `fetch` + Web Crypto (ported from VESAWeb's Worker), and callers pass the parsed key JSON instead of a file path. `@googleapis/sheets`, `google-auth-library` and `googleapis-common` are no longer dependencies.

**Worker-safe entry point.** `@vesa-gg/core/web` exports everything except `MmrService` and `HuggingFaceService`, which stay Node-only and are exported from the root entry point only (scrim-bot's imports are unchanged). CI runs `npm run check:web`, which bundles `dist/web.js` for a non-Node target and fails on any Node built-in. `mmr.ts` and `hugging-face.ts` below can move behind the same pattern when a non-Node caller needs them.

### `@googleapis/sheets` and `@huggingface/hub` ended up in the package anyway

§1 explicitly says Node-only SDKs like these "stay in the apps that use them, not in the shared package." In practice, moving `LeagueSheetRepository` and `HuggingFaceService` out of scrim-bot verbatim (per step 2) brought both dependencies — plus `google-auth-library` — into `core` along with them. This hasn't been reconciled with the plan yet. Two ways to close the gap when the Worker work starts:

- Move these two classes back into scrim-bot, and have `core` depend on interfaces instead — the same pattern already used for `ScrimNotifier`/`AlertSink` to keep `discord.js` out of `core`.
- Or accept the divergence and fix the three Node-only spots above so the SDKs can stay, since nothing about `@googleapis/sheets` or `@huggingface/hub` themselves is Worker-incompatible beyond how they're currently being invoked.
