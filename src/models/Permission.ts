// Permissions a Discord role can grant, mirroring the `permissions` enum table
// (migration 1796005262385_add_role_permissions). Adding one is a migration
// plus an entry here; the migration also grants it to Chief Executive Officer,
// Head of Tech and Head of Operations on both servers, which hold every
// permission (see auth-design.md, "Permission groups").
export const PERMISSIONS = [
  // Create scrims, scrim bans and prio.
  "scrim_admin",
  // Compute and close scrims.
  "scrim_staff",
  // See signups (with MMR), change any team's signup, and sign up a team with
  // a player missing Overstat.
  "manage_signups",
  // See and set other players' Overstat links.
  "manage_player_links",
  // League admin commands.
  "league_admin",
  // Grant and revoke permissions on roles.
  "manage_permissions",
  // Create and edit league seasons.
  "manage_seasons",
  // Approve or deny teams' league signup change requests.
  "manage_signups_league",
  // Not checked by any code yet.
  "lobby_host",
  "moderator",
  "league_application_reviewer",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export function isPermission(value: unknown): value is Permission {
  return (
    typeof value === "string" &&
    (PERMISSIONS as readonly string[]).includes(value)
  );
}

// One row of `role_permissions`: a Discord role granting one permission.
export interface RolePermission {
  discordRoleId: string;
  roleName: string;
  permission: Permission;
  // Server the role belongs to. Informational only; null for rows carried
  // over from scrim_admin_roles.
  guildId?: string | null;
}

// Narrows a check to one record, e.g. "host of this lobby". Accepted now so
// call sites don't change later; nothing reads it until per-record tables
// (lobby_hosts, league_staff) exist, so today every check is role-level.
export interface PermissionScope {
  lobbyId?: string;
  seasonId?: string;
}
