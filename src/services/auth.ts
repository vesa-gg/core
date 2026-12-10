import { DB } from "../db/db";
import { DiscordRole } from "../models/Role";
import {
  Permission,
  PermissionScope,
  RolePermission,
} from "../models/Permission";
import { Actor } from "../types/discord-ref";

// What a permission check needs to know about the caller. The bot passes a
// full Actor; anything that only has role IDs can pass { roleIds }.
export type PermissionSubject = Pick<Actor, "roleIds">;

// Every check reads role_permissions fresh, so a role granted or revoked in
// the bot applies on the next command. See auth-design.md.
export class AuthService {
  constructor(private db: DB) {}

  // Whether any of the actor's roles grants `permission`. `scope` is accepted
  // for per-record checks ("host of this lobby"), but no per-record table
  // exists yet, so it doesn't change the answer today.
  async can(
    actor: PermissionSubject,
    permission: Permission,
    _scope?: PermissionScope,
  ): Promise<boolean> {
    if (actor.roleIds.length === 0) {
      return false;
    }
    const permissions = await this.permissionsFor(actor);
    return permissions.has(permission);
  }

  // Every permission the actor's roles grant, for building UI.
  async permissionsFor(actor: PermissionSubject): Promise<Set<Permission>> {
    const permissions = new Set<Permission>();
    if (actor.roleIds.length === 0) {
      return permissions;
    }
    const roleIds = new Set(actor.roleIds);
    const rows = await this.db.getRolePermissions();
    for (const row of rows) {
      if (roleIds.has(row.discordRoleId)) {
        permissions.add(row.permission);
      }
    }
    return permissions;
  }

  // Grants `permission` to each role. Re-granting is a no-op apart from
  // refreshing the stored role name.
  async grantPermission(
    roles: (DiscordRole & { guildId?: string | null })[],
    permission: Permission,
  ): Promise<string[]> {
    const rows: RolePermission[] = roles.map((role) => ({
      discordRoleId: role.discordRoleId,
      roleName: role.roleName,
      permission,
      guildId: role.guildId ?? null,
    }));
    return this.db.addRolePermissions(rows);
  }

  // Revokes `permission` from each role. Other permissions those roles hold
  // are left alone.
  async revokePermission(
    roleIds: string[],
    permission: Permission,
  ): Promise<string[]> {
    return this.db.removeRolePermissions(roleIds, permission);
  }
}
