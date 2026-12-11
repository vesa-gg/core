// Permissions a Discord role can grant, mirroring the `permissions` enum table
// (migrations 1796005262385_add_role_permissions, 1796700000000_season_admin_permission). Adding one is a migration
// plus an entry here.
export const PERMISSIONS = [
  "scrim_admin",
  "lobby_host",
  "league_admin",
  "moderator",
  "season_admin",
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
