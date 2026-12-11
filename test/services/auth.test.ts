import { AuthService, UnauthorizedError } from "../../src/services/auth";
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

  describe("grantPermission / revokePermission", () => {
    const admin = { roleIds: ["admin role"] };
    const nonAdmin = { roleIds: ["host role"] };

    beforeEach(() => {
      getRolePermissionsSpy.mockResolvedValue([scrimAdminRole, lobbyHostRole]);
    });

    it("Should refuse to grant or revoke for a non-admin", async () => {
      const addSpy = jest.spyOn(dbMock, "addRolePermissions");
      const removeSpy = jest.spyOn(dbMock, "removeRolePermissions");
      await expect(
        service.grantPermission(
          nonAdmin,
          [{ discordRoleId: "host role", roleName: "Lobby Host" }],
          "scrim_admin",
        ),
      ).rejects.toThrow(UnauthorizedError);
      await expect(
        service.revokePermission(nonAdmin, ["admin role"], "scrim_admin"),
      ).rejects.toThrow(UnauthorizedError);
      expect(addSpy).not.toHaveBeenCalled();
      expect(removeSpy).not.toHaveBeenCalled();
    });

    it("Should write the roles to role_permissions with the permission", async () => {
      const addSpy = jest
        .spyOn(dbMock, "addRolePermissions")
        .mockResolvedValue(["db id"]);
      const ids = await service.grantPermission(
        admin,
        [{ discordRoleId: "host role", roleName: "Lobby Host", guildId: "g" }],
        "lobby_host",
      );
      expect(addSpy).toHaveBeenCalledWith([
        {
          discordRoleId: "host role",
          roleName: "Lobby Host",
          permission: "lobby_host",
          guildId: "g",
        },
      ]);
      expect(ids).toEqual(["db id"]);
    });

    it("Should store a null guild when none is given", async () => {
      const addSpy = jest
        .spyOn(dbMock, "addRolePermissions")
        .mockResolvedValue(["db id"]);
      await service.grantPermission(
        admin,
        [{ discordRoleId: "admin role", roleName: "VESA Admin" }],
        "scrim_admin",
      );
      expect(addSpy).toHaveBeenCalledWith([scrimAdminRole]);
    });

    it("Should revoke only the given permission", async () => {
      const removeSpy = jest
        .spyOn(dbMock, "removeRolePermissions")
        .mockResolvedValue(["db id"]);
      const ids = await service.revokePermission(
        admin,
        ["host role"],
        "moderator",
      );
      expect(removeSpy).toHaveBeenCalledWith(["host role"], "moderator");
      expect(ids).toEqual(["db id"]);
    });
  });
});
