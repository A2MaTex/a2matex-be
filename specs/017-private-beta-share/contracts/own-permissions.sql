-- Permission scope OWN cho 9 route cua tinh nang private beta.
--
-- Seeder tu quet controller chi sinh row scope NULL (admin). Route nao mo cho Publisher hay
-- Customer la quyet dinh nghiep vu, khong scan ra duoc — nen khai tay, dung mau cua
-- prisma/seeds/0020_publisher_own_permissions.sql tren nhanh feat/seed-permissions.
--
-- Chi insert row vao Permission, KHONG gan cho role: admin tu gan qua
-- PUT /api/v1/roles/:roleId/permissions. Chay `npm run seed:clear-cache` sau cung —
-- cache role_permissions trong Redis khong co TTL.
--
-- Thieu file nay thi ca 9 route tra 403 cho nguoi dung that, build van xanh, log khong neu
-- nguyen nhan.

DO $$
DECLARE
    v_actor UUID;
    v_added INT;
BEGIN
    SELECT ur."userId" INTO v_actor
    FROM "UserRole" ur
             JOIN "Role" r ON r.id = ur."roleId"
             JOIN "User" u ON u.id = ur."userId"
    WHERE r.name = 'ADMIN'
      AND r."deletedAt" IS NULL
      AND ur."deletedAt" IS NULL
      AND u."deletedAt" IS NULL
    LIMIT 1;

    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Khong tim thay admin user, chay seed:roles truoc';
    END IF;

    CREATE TEMP TABLE seed_private_beta_own (method TEXT, path TEXT) ON COMMIT DROP;

    -- Publisher: dung ban beta cua chinh minh, moi va thu hoi quyen tren san pham cua minh.
    INSERT INTO seed_private_beta_own (method, path)
    VALUES ('POST',   '/api/v1/projects/:projectId/beta/build'),
           ('GET',    '/api/v1/projects/:projectId/beta'),
           ('POST',   '/api/v1/products/:productId/invitations'),
           ('DELETE', '/api/v1/invitations/:invitationId'),
           ('GET',    '/api/v1/products/:productId/private-entitlements'),
           ('DELETE', '/api/v1/products/:productId/private-entitlements/:entitlementId'),
           -- Customer: xem va chap nhan loi moi.
           ('GET',    '/api/v1/invitations/me'),
           ('POST',   '/api/v1/invitations/:invitationId/accept'),
           -- Ca hai: thu vien ban dung thu. Publisher vao bang quan he so huu (FR-049b),
           -- Customer vao bang quyen duoc cap.
           ('GET',    '/api/v1/launcher/beta-products'),
           -- Duong tai goi beta. Rieng khoi /products/:id/package-download: duong do la
           -- duong mua hang, chi kiem quyen PUBLIC.
           ('GET',    '/api/v1/products/:productId/beta/package-download');

    INSERT INTO "Permission" (name, module, description, path, method, scope,
                              "createdById", "updatedById")
    SELECT s.method || ' ' || s.path,
           'PRIVATE_BETA',
           s.method || ' ' || s.path,
           s.path,
           s.method::"HTTPMethod",
           'OWN'::"PermissionScope",
           v_actor,
           v_actor
    FROM seed_private_beta_own s
    ON CONFLICT ("method", path, scope) WHERE ((scope IS NOT NULL) AND ("deletedAt" IS NULL))
    DO NOTHING;

    GET DIAGNOSTICS v_added = ROW_COUNT;
    RAISE NOTICE 'Private beta OWN permissions them moi: %', v_added;

    -- Route tai goi da co san tu truoc; chi canh bao neu thieu, khong tu tao.
    IF NOT EXISTS (SELECT 1 FROM "Permission"
                   WHERE path = '/api/v1/statics/files/:staticId' AND method = 'GET'
                     AND scope = 'OWN' AND "deletedAt" IS NULL) THEN
        RAISE WARNING 'Thieu OWN cho GET /api/v1/statics/files/:staticId — tai goi beta se 403';
    END IF;
END $$;
