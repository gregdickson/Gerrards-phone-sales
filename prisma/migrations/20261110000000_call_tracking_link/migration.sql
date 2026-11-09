-- Call tracking link (brain clients/gerrards-insurance/projects/call-tracking, Greg 10 Nov 2026).
ALTER TABLE "users" ADD COLUMN "threecx_ext" TEXT;
ALTER TABLE "submissions" ADD COLUMN "tracked_call_id" TEXT;
ALTER TABLE "submissions" ADD COLUMN "sl_lead_id" TEXT;
