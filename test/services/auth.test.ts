import {
  AuthService,
  LastPermissionHolderError,
  UnauthorizedError,
} from "../../src/services/auth";
import { DbMock } from "../mocks/db.mock";
import { RolePermission } from "../../src/models/Permission";
import SpyInstance = jest.SpyInstance;

describe("Auth", () => {
  let service: AuthService;
  let dbMock: DbMock;
  let getRolePermissionsSpy: SpyInstance<Promise<RolePermission[]>, []>;

  const scrimAdminRole: RolePermission = {
    discordRoleId: "admin role",
    roleName: "VESA Admin",
    permission: "scrim_admin",
    guildId: null,
  };
  const lobbyHostRole: RolePermission = {
    discordRoleId: "host role",
    roleName: "Lobby Host",
    permission: "lobby_host",
    guildId: "scrim guild",
  };
  const moderatorOnHostRole: RolePermission = {
    discordRoleId: "host role",
    roleName: "Lobby Host",
    permission: "moderator",
    guildId: "scrim guild",
  };

  beforeEach(() => {
    dbMock = new DbMock();
    service = new AuthService(dbMock);
    getRolePermissionsSpy = jest
      .spyOn(dbMock, "getRolePermissions")
      .mockResolvedValue([]);
  });

  describe("can()", () => {
    it("Should return false when no roles grant anything", async () => {
      expect(
        await service.can({ roleIds: ["admin role"] }, "scrim_admin"),
      ).toBe(false);
    });

    it("Should return false without a db call when actor has no roles", async () => {
      getRolePermissionsSpy.mockResolvedValue([scrimAdminRole]);
      expect(await service.can({ roleIds: [] }, "scrim_admin")).toBe(false);
      expect(getRolePermissionsSpy).not.toHaveBeenCalled();
    });

    it("Should return true when one of the actor's roles grants the permission", async () => {
      getRolePermissionsSpy.mockResolvedValue([scrimAdminRole, lobbyHostRole]);
      expect(
        await service.can(
          { roleIds: ["some role", "admin role"] },
          "scrim_admin",
        ),
      ).toBe(true);
    });

    it("Should return false when the actor's role grants a different permission", async () => {
      getRolePermissionsSpy.mockResolvedValue([scrimAdminRole, lobbyHostRole]);
      expect(await service.can({ roleIds: ["host role"] }, "scrim_admin")).toBe(
        false,
      );
    });

    it("Should accept a full Actor", async () => {
      getRolePermissionsSpy.mockResolvedValue([lobbyHostRole]);
      const actor = {
        id: "discord id",
        displayName: "zboy",
        roleIds: ["host role"],
      };
      expect(await service.can(actor, "lobby_host")).toBe(true);
    });

    it("Should give the same answer with a scope, since no per-record tables exist yet", async () => {
      getRolePermissionsSpy.mockResolvedValue([lobbyHostRole]);
      expect(
        await service.can({ roleIds: ["host role"] }, "lobby_host", {
          lobbyId: "lobby",
        }),
      ).toBe(true);
      expect(
        await service.can({ roleIds: ["admin role"] }, "lobby_host", {
          lobbyId: "lobby",
        }),
      ).toBe(false);
    });

    it("Should read role_permissions on every call so changes apply immediately", async () => {
      getRolePermissionsSpy.mockResolvedValueOnce([scrimAdminRole]);
      getRolePermissionsSpy.mockResolvedValueOnce([]);
      expect(
        await service.can({ roleIds: ["admin role"] }, "scrim_admin"),
      ).toBe(true);
      expect(
        await service.can({ roleIds: ["admin role"] }, "scrim_admin"),
      ).toBe(false);
    });
  });

  describe("permissionsFor()", () => {
    it("Should return an empty set when actor has no roles", async () => {
      getRolePermissionsSpy.mockResolvedValue([scrimAdminRole]);
      expect(await service.permissionsFor({ roleIds: [] })).toEqual(new Set());
      expect(getRolePermissionsSpy).not.toHaveBeenCalled();
    });

    it("Should combine permissions across roles and dedupe", async () => {
      getRolePermissionsSpy.mockResolvedValue([
        scrimAdminRole,
        lobbyHostRole,
        moderatorOnHostRole,
        { ...scrimAdminRole, discordRoleId: "second admin role" },
      ]);
      const permissions = await service.permissionsFor({
        roleIds: ["admin role", "host role", "second admin role"],
      });
      expect(permissions).toEqual(
        new Set(["scrim_admin", "lobby_host", "moderator"]),
      );
    });

    it("Should ignore roles the actor doesn't hold", async () => {
      getRolePermissionsSpy.mockResolvedValue([scrimAdminRole, lobbyHostRole]);
      expect(await service.permissionsFor({ roleIds: ["host role"] })).toEqual(
        new Set(["lobby_host"]),
      );
    });
  });

  describe("requirePermission()", () => {
    it("Should resolve when the actor holds the permission", async () => {
      getRolePermissionsSpy.mockResolvedValue([scrimAdminRole]);
      await expect(
        service.requirePermission({ roleIds: ["admin role"] }, "scrim_admin"),
      ).resolves.toBeUndefined();
    });

    it("Should throw UnauthorizedError when the actor lacks the permission", async () => {
      getRolePermissionsSpy.mockResolvedValue([lobbyHostRole]);
      await expect(
        service.requirePermission({ roleIds: ["host role"] }, "scrim_admin"),
      ).rejects.toThrow(UnauthorizedError);
    });
  });

  describe("grantPermission / revokePermission / listRolePermissions", () => {
    // "head role" manages permissions and holds scrim_admin + lobby_host;
    // "mod role" only manages permissions; "host role" only hosts lobbies.
    const row = (
      discordRoleId: string,
      permission: RolePermission["permission"],
    ): RolePermission => ({
      discordRoleId,
      roleName: discordRoleId,
      permission,
      guildId: null,
    });
    const head = { roleIds: ["head role"] };
    const modHead = { roleIds: ["mod role"] };
    const host = { roleIds: ["host role"] };
    let rows: RolePermission[];
    let addSpy: SpyInstance;
    let removeSpy: SpyInstance;

    beforeEach(() => {
      rows = [
        row("head role", "manage_permissions"),
        row("head role", "scrim_admin"),
        row("head role", "lobby_host"),
        row("mod role", "manage_permissions"),
        row("host role", "lobby_host"),
      ];
      getRolePermissionsSpy.mockImplementation(() => Promise.resolve(rows));
      addSpy = jest
        .spyOn(dbMock, "addRolePermissions")
        .mockResolvedValue(["db id"]);
      removeSpy = jest
        .spyOn(dbMock, "removeRolePermissions")
        .mockResolvedValue(["db id"]);
    });

    it("Should refuse to grant, revoke or list without manage_permissions", async () => {
      await expect(
        service.grantPermission(
          host,
          [{ discordRoleId: "x", roleName: "X" }],
          "lobby_host",
        ),
      ).rejects.toThrow(new UnauthorizedError("manage_permissions"));
      await expect(
        service.revokePermission(host, ["x"], "lobby_host"),
      ).rejects.toThrow(new UnauthorizedError("manage_permissions"));
      await expect(service.listRolePermissions(host)).rejects.toThrow(
        UnauthorizedError,
      );
      expect(addSpy).not.toHaveBeenCalled();
      expect(removeSpy).not.toHaveBeenCalled();
    });

    it("Should refuse to grant or revoke a permission the actor doesn't hold", async () => {
      await expect(
        service.grantPermission(
          modHead,
          [{ discordRoleId: "mod role", roleName: "Mod" }],
          "scrim_admin",
        ),
      ).rejects.toThrow(new UnauthorizedError("scrim_admin"));
      await expect(
        service.revokePermission(modHead, ["head role"], "scrim_admin"),
      ).rejects.toThrow(new UnauthorizedError("scrim_admin"));
      expect(addSpy).not.toHaveBeenCalled();
      expect(removeSpy).not.toHaveBeenCalled();
    });

    it("Should write the roles to role_permissions with the permission", async () => {
      const ids = await service.grantPermission(
        head,
        [{ discordRoleId: "host role", roleName: "Lobby Host", guildId: "g" }],
        "scrim_admin",
      );
      expect(addSpy).toHaveBeenCalledWith([
        {
          discordRoleId: "host role",
          roleName: "Lobby Host",
          permission: "scrim_admin",
          guildId: "g",
        },
      ]);
      expect(ids).toEqual(["db id"]);
    });

    it("Should store a null guild when none is given", async () => {
      await service.grantPermission(
        head,
        [{ discordRoleId: "admin role", roleName: "VESA Admin" }],
        "scrim_admin",
      );
      expect(addSpy).toHaveBeenCalledWith([scrimAdminRole]);
    });

    it("Should revoke only the given permission and return what was removed", async () => {
      removeSpy.mockResolvedValue([]);
      const ids = await service.revokePermission(
        head,
        ["host role"],
        "scrim_admin",
      );
      expect(removeSpy).toHaveBeenCalledWith(["host role"], "scrim_admin");
      expect(ids).toEqual([]);
    });

    it("Should let manage_permissions be revoked while another role keeps it", async () => {
      await service.revokePermission(head, ["mod role"], "manage_permissions");
      expect(removeSpy).toHaveBeenCalledWith(
        ["mod role"],
        "manage_permissions",
      );
    });

    it("Should refuse to revoke manage_permissions from the last roles holding it", async () => {
      await expect(
        service.revokePermission(
          head,
          ["head role", "mod role"],
          "manage_permissions",
        ),
      ).rejects.toThrow(LastPermissionHolderError);
      expect(removeSpy).not.toHaveBeenCalled();
    });

    it("Should list every role permission for a manager", async () => {
      expect(await service.listRolePermissions(modHead)).toEqual(rows);
    });
  });
});
