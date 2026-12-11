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

// Thrown by AuthService.requirePermission when the actor lacks a permission.
// Callers can catch it to show "not authorized" instead of a generic error.
export class UnauthorizedError extends Error {
  constructor(public readonly permission: Permission) {
    super(`Not authorized: requires ${permission}`);
    this.name = "UnauthorizedError";
  }
}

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

  // Throws UnauthorizedError unless the actor holds `permission`. Every admin
  // action in core calls this first, so no caller (bot, Worker) can skip it.
  async requirePermission(
    actor: PermissionSubject,
    permission: Permission,
    scope?: PermissionScope,
  ): Promise<void> {
    if (!(await this.can(actor, permission, scope))) {
      throw new UnauthorizedError(permission);
    }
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
    actor: PermissionSubject,
    roles: (DiscordRole & { guildId?: string | null })[],
    permission: Permission,
  ): Promise<string[]> {
    await this.requirePermission(actor, "scrim_admin");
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
    actor: PermissionSubject,
    roleIds: string[],
    permission: Permission,
  ): Promise<string[]> {
    await this.requirePermission(actor, "scrim_admin");
    return this.db.removeRolePermissions(roleIds, permission);
  }
}
