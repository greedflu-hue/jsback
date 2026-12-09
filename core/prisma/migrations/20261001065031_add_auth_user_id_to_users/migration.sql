-- AlterTable
ALTER TABLE "users" ADD COLUMN "auth_user_id" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "users_auth_user_id_key" ON "users"("auth_user_id");
