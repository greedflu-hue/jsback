-- A plain unique index on (brand_id, period_month) means a soft-deleted
-- row (is_deleted = true) still occupies that slot forever, so a
-- legitimate new entry for the same brand+month wrongly 409s even though
-- the deleted row shows up nowhere. Replace it with a partial index that
-- only enforces uniqueness among non-deleted rows.
DROP INDEX "monthly_targets_brand_id_period_month_key";

CREATE UNIQUE INDEX "monthly_targets_brand_id_period_month_key" ON "monthly_targets"("brand_id", "period_month") WHERE "is_deleted" = false;
