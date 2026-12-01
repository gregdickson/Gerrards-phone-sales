-- "How did they find Gerrards?" on every phone lead (Greg, 1 Dec 2026).
ALTER TABLE "submissions" ADD COLUMN "found_via" TEXT;
ALTER TABLE "submissions" ADD COLUMN "found_via_detail" TEXT;
ALTER TYPE "SubmissionStep" ADD VALUE IF NOT EXISTS 'FOUND_VIA';
