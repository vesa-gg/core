# 0004. Signup permissions are split into scrims and league

_Status: accepted (proposed 2026-12-16, accepted 2026-12-24). `manage_signups_league` has shipped; the rename to `manage_signups_scrims` hasn't yet. Feature: [signup change requests](../features/signup-change-requests.md)._

## Context

Signup change requests need a permission for the admins who approve or deny them. The obvious one, `manage_signups`, was built for scrims: it covers scrim signups (`/get-signups`, signing up a player missing Overstat), changing another team's scrim roster, and MMR. Scrim staff and mods hold it (Scrim Admin, Lobby Host, Head of Scrims, Moderator, Deputy Moderator, Head of Moderation, plus the roles that hold every permission). League Admin and Head of League don't. Using it for league requests would let lobby hosts and mods decide them, and lock out the league admins who place teams.

The name also reads as if it covered league signups, which invites the same mistake next time.

## Decision

- **`manage_signups_league`:** a new permission for league signup work. It approves and denies signup change requests (`LeagueService.listSignupEditRequests`, `approveSignupEditRequest`, `denySignupEditRequest`). Migration `1797000000310_manage_signups_league` gives it to every role holding `league_admin`: League Admin, Head of League, and CEO, Head of Tech and Head of Operations, on both servers.
- **`manage_signups` becomes `manage_signups_scrims` (ongoing work, in its own PR):** same roles, same checks, a name that says it's scrim work. A migration moves every role's grant to the new name and removes the old one, and core's `PERMISSIONS`, its services and the bot's `/get-signups` switch to the new name.
- **Separate PRs:** the league permission ships with signup change requests. The rename ships on its own, with the bot release that uses it.
- **Deploy together:** the rename migration, the core release and the bot release go out at the same time. Until all three are out, code still checking `manage_signups` refuses scrim staff.

## Alternatives considered

- **Reuse `manage_signups` and grant it to league roles:** league admins would also get scrim powers (MMR, editing other teams' scrim rosters), and lobby hosts and mods would still decide league requests.
- **Check `league_admin`:** it works today, but it's the catch-all for league admin commands. A separate permission can be granted on its own later, for example to a league helper role.
- **Add `manage_signups_league` but keep the old name:** smaller change, but `manage_signups` stays ambiguous next to its league counterpart.

## Consequences

- League admins decide signup change requests. Scrim staff and mods don't, unless a role is granted `manage_signups_league`.
- Anyone granting permissions (`/grant-permission`, `/list-permissions`) sees `manage_signups_scrims` instead of `manage_signups` once the rename is out.
- The rename needs a coordinated deploy, and the bot needs a core version bump before it builds.
