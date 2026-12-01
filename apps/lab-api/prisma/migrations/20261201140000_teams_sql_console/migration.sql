-- FutureMart: team sandboxes + read-only SQL console.
--
-- Idempotent (IF NOT EXISTS / CREATE OR REPLACE / ON CONFLICT) and safe on production:
--  * needs only the privileges the app role already has as the owner of the database `futuremart`
--    (CREATE SCHEMA, CREATE TABLE/VIEW/FUNCTION, GRANT on its own objects);
--  * does NOT create roles, does NOT enable RLS on the app tables and does NOT touch the privileges
--    of the app role — the shop keeps working exactly as before;
--  * the read-only role `futuremart_sql` is created by a superuser (apps/lab-api/prisma/sql/sql-reader-role.sql,
--    docs/qa-lab/ARCHITECTURE.md §7.8). If it already exists, the grants below are applied here;
--    if not, the same grants are part of that script.

-- ---------------------------------------------------------------------------------------------
-- 1. Team sandboxes: tenants.kind = 'team', members = LMS user ids
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "lab_team_members" (
    "tenantId" TEXT NOT NULL,
    "lmsUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "lab_team_members_pkey" PRIMARY KEY ("tenantId", "lmsUserId")
);
CREATE INDEX IF NOT EXISTS "lab_team_members_lmsUserId_idx" ON "lab_team_members"("lmsUserId");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lab_team_members_tenantId_fkey') THEN
    ALTER TABLE "lab_team_members" ADD CONSTRAINT "lab_team_members_tenantId_fkey"
      FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------
-- 2. SQL console (lessons 2.12–2.15): per-tenant views in schema `sql_lab`
-- ---------------------------------------------------------------------------------------------
-- Tenant isolation: every view filters by sql_lab.current_tenant(). The tenant comes from
-- `SET LOCAL app.tenant_id` + `app.tenant_sig` (= sha256(secret:tenant:secret)), set by lab-api in the
-- read-only transaction of the request. A student who calls set_config('app.tenant_id', '<other>')
-- cannot produce the signature (the secret lives in sql_lab_private, no grants) → sees nothing.
-- Views are security_barrier (the tenant filter runs before any user predicate) and expose
-- snake_case columns without tenantId and without secrets (no passwordHash, no request logs).

CREATE SCHEMA IF NOT EXISTS sql_lab_private;
REVOKE ALL ON SCHEMA sql_lab_private FROM PUBLIC;
CREATE TABLE IF NOT EXISTS sql_lab_private.secret (
    id    INTEGER PRIMARY KEY CHECK (id = 1),
    value TEXT NOT NULL
);
REVOKE ALL ON sql_lab_private.secret FROM PUBLIC;
INSERT INTO sql_lab_private.secret (id, value)
VALUES (1, md5(random()::text || clock_timestamp()::text || pg_backend_pid()::text) || md5(random()::text || txid_current()::text))
ON CONFLICT (id) DO NOTHING;

CREATE SCHEMA IF NOT EXISTS sql_lab;
REVOKE ALL ON SCHEMA sql_lab FROM PUBLIC;

CREATE OR REPLACE FUNCTION sql_lab.current_tenant() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT c.t
  FROM (SELECT current_setting('app.tenant_id', true) AS t,
               current_setting('app.tenant_sig', true) AS s,
               (SELECT value FROM sql_lab_private.secret WHERE id = 1) AS k) c
  WHERE c.t IS NOT NULL AND c.t <> '' AND c.k IS NOT NULL
    AND c.s = encode(sha256(convert_to(c.k || ':' || c.t || ':' || c.k, 'UTF8')), 'hex')
$$;
REVOKE ALL ON FUNCTION sql_lab.current_tenant() FROM PUBLIC;

CREATE OR REPLACE VIEW sql_lab.users WITH (security_barrier = true) AS
SELECT id, email, phone, name, "firstName" AS first_name, "lastName" AS last_name, role::text AS role,
       "birthDate" AS birth_date, "failedLoginCount" AS failed_login_count, "lockedUntil" AS locked_until, "createdAt" AS created_at
FROM public.users WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.addresses WITH (security_barrier = true) AS
SELECT id, "userId" AS user_id, "districtId" AS district_id, street, apartment, comment, "isDefault" AS is_default, "createdAt" AS created_at
FROM public.addresses WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.districts WITH (security_barrier = true) AS
SELECT id, code, "nameAz" AS name_az, "nameRu" AS name_ru, "nameEn" AS name_en, zone, "distanceKm" AS distance_km
FROM public.districts WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.delivery_tariffs WITH (security_barrier = true) AS
SELECT id, zone, "baseFee" AS base_fee
FROM public.delivery_tariffs WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.slot_loads WITH (security_barrier = true) AS
SELECT id, zone, date AS slot_date, "window" AS slot_window, reserved, district
FROM public.slot_loads WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.sellers WITH (security_barrier = true) AS
SELECT id, slug, name, phone, rating, "districtId" AS district_id
FROM public.sellers WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.categories WITH (security_barrier = true) AS
SELECT id, slug, "nameAz" AS name_az, "nameRu" AS name_ru, "nameEn" AS name_en, icon, position
FROM public.categories WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.products WITH (security_barrier = true) AS
SELECT p.id, p.sku, p."sellerId" AS seller_id, p."categoryId" AS category_id, p."nameAz" AS name_az, p."nameRu" AS name_ru,
       p."nameEn" AS name_en, p.price, p."oldPrice" AS old_price, p."weightKg" AS weight_kg, p.rating, p."reviewsCount" AS reviews_count,
       p."isActive" AS is_active, s.quantity AS stock, s.reserved, p."createdAt" AS created_at, p."priceChangedAt" AS price_changed_at
FROM public.products p
LEFT JOIN public.stock s ON s."productId" = p.id AND s."tenantId" = p."tenantId"
WHERE p."tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.stock WITH (security_barrier = true) AS
SELECT id, "productId" AS product_id, quantity, reserved
FROM public.stock WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.carts WITH (security_barrier = true) AS
SELECT id, "userId" AS user_id, "updatedAt" AS updated_at
FROM public.carts WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.cart_items WITH (security_barrier = true) AS
SELECT id, "cartId" AS cart_id, "productId" AS product_id, quantity, "seenPrice" AS seen_price, "addedAt" AS added_at
FROM public.cart_items WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.cart_promos WITH (security_barrier = true) AS
SELECT id, "cartId" AS cart_id, "promoCodeId" AS promo_code_id, discount, "createdAt" AS created_at
FROM public.cart_promos WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.promo_codes WITH (security_barrier = true) AS
SELECT id, code, type::text AS type, value, "minOrder" AS min_order, "maxDiscount" AS max_discount, "categorySlug" AS category_slug,
       "excludeDiscounted" AS exclude_discounted, "firstOrderOnly" AS first_order_only, "usageLimit" AS usage_limit,
       "perUserLimit" AS per_user_limit, "usedCount" AS used_count, "validFrom" AS valid_from, "validTo" AS valid_to,
       "isActive" AS is_active, "descriptionRu" AS description_ru
FROM public.promo_codes WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.promo_redemptions WITH (security_barrier = true) AS
SELECT id, "promoCodeId" AS promo_code_id, "userId" AS user_id, "orderId" AS order_id, discount, "createdAt" AS created_at
FROM public.promo_redemptions WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.orders WITH (security_barrier = true) AS
SELECT id, number, "userId" AS user_id, status::text AS status, "deliveryMethod" AS delivery_method, "districtId" AS district_id, zone,
       street, apartment, comment, "slotDate" AS slot_date, "slotWindow" AS slot_window, "recipientName" AS recipient_name,
       "recipientPhone" AS recipient_phone, "promoCode" AS promo_code, subtotal, discount, "deliveryFee" AS delivery_fee, total,
       "weightKg" AS weight_kg, "deliveredAt" AS delivered_at, "createdAt" AS created_at, "updatedAt" AS updated_at
FROM public.orders WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.order_items WITH (security_barrier = true) AS
SELECT id, "orderId" AS order_id, "productId" AS product_id, sku, name, "unitPrice" AS unit_price, quantity, "lineTotal" AS line_total
FROM public.order_items WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.order_status_history WITH (security_barrier = true) AS
SELECT id, "orderId" AS order_id, "fromStatus"::text AS from_status, "toStatus"::text AS to_status, reason, "actorRole" AS actor_role,
       "actorId" AS actor_id, "createdAt" AS created_at
FROM public.order_status_history WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.payments WITH (security_barrier = true) AS
SELECT id, "orderId" AS order_id, method::text AS method, status::text AS status, amount, "cardLast4" AS card_last4,
       "createdAt" AS created_at, "updatedAt" AS updated_at
FROM public.payments WHERE "tenantId" = (SELECT sql_lab.current_tenant());

CREATE OR REPLACE VIEW sql_lab.refunds WITH (security_barrier = true) AS
SELECT id, "orderId" AS order_id, "paymentId" AS payment_id, amount, reason, "actorRole" AS actor_role, "createdAt" AS created_at
FROM public.refunds WHERE "tenantId" = (SELECT sql_lab.current_tenant());

-- Grants for the read-only role (only when a superuser has already created it).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'futuremart_sql') THEN
    GRANT USAGE ON SCHEMA sql_lab TO futuremart_sql;
    GRANT SELECT ON ALL TABLES IN SCHEMA sql_lab TO futuremart_sql;
    GRANT EXECUTE ON FUNCTION sql_lab.current_tenant() TO futuremart_sql;
  ELSE
    RAISE NOTICE 'role futuremart_sql does not exist yet: run apps/lab-api/prisma/sql/sql-reader-role.sql as a superuser (SQL console stays disabled until then)';
  END IF;
END $$;
