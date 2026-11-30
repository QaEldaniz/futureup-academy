-- LMS SSO: group-level release, tenant ↔ LMS group, nonce store for HMAC-signed LMS requests.

CREATE TABLE "lab_groups" (
    "id" TEXT NOT NULL,
    "release" TEXT NOT NULL DEFAULT '1.0',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "lab_groups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "lab_nonces" (
    "nonce" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "lab_nonces_pkey" PRIMARY KEY ("nonce")
);
CREATE INDEX "lab_nonces_createdAt_idx" ON "lab_nonces"("createdAt");

ALTER TABLE "tenants" ADD COLUMN "groupId" TEXT, ADD COLUMN "lmsRole" TEXT;
CREATE INDEX "tenants_groupId_idx" ON "tenants"("groupId");
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "lab_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
