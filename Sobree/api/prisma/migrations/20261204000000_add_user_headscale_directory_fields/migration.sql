-- AlterTable
ALTER TABLE "users" ADD COLUMN "external_id" TEXT,
ADD COLUMN "auth_source" TEXT NOT NULL DEFAULT 'local_prisma',
ADD COLUMN "headscale_user_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "users_external_id_key" ON "users"("external_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_headscale_user_id_key" ON "users"("headscale_user_id");
