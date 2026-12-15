-- Align legacy REAL columns with Prisma's Float (double precision) mapping.
-- The numeric round-trip preserves the decimal values stored in REAL columns
-- instead of widening binary float4 artifacts (0.99 -> 0.9900000095367432).
ALTER TABLE "user_balances"
  ALTER COLUMN "balance" TYPE DOUBLE PRECISION USING ("balance"::numeric::double precision),
  ALTER COLUMN "coupon_balance" TYPE DOUBLE PRECISION USING ("coupon_balance"::numeric::double precision);

ALTER TABLE "packages"
  ALTER COLUMN "price" TYPE DOUBLE PRECISION USING ("price"::numeric::double precision);

ALTER TABLE "vip_packages"
  ALTER COLUMN "price" TYPE DOUBLE PRECISION USING ("price"::numeric::double precision);

ALTER TABLE "orders"
  ALTER COLUMN "price" TYPE DOUBLE PRECISION USING ("price"::numeric::double precision);
