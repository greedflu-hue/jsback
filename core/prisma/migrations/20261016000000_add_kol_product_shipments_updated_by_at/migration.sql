-- AlterTable
ALTER TABLE "kol_product_shipments" ADD COLUMN     "updated_at" TIMESTAMPTZ(6),
ADD COLUMN     "updated_by" UUID;

-- AddForeignKey
ALTER TABLE "kol_product_shipments" ADD CONSTRAINT "kol_product_shipments_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
