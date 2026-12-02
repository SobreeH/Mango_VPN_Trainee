-- DropIndex
DROP INDEX "devices_fingerprint_key";

-- CreateIndex
CREATE UNIQUE INDEX "devices_user_id_fingerprint_key" ON "devices"("user_id", "fingerprint");
