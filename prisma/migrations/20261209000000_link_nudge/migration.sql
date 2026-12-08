-- Follow-up email when a broker logs a lead without picking the tracked ad call they answered (Greg, 9 Dec 2026).
ALTER TABLE "submissions" ADD COLUMN "link_nudge_sent_at" TIMESTAMP(3);
