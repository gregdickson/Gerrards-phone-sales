-- CALL_LINK was written by the call-tracking pipeline step (0b48517) but never added to the enum, so its audit row threw
-- and aborted the rest of the submission. FOLIO was added outside migrations (db push); IF NOT EXISTS keeps this safe.
ALTER TYPE "SubmissionStep" ADD VALUE IF NOT EXISTS 'FOLIO';
ALTER TYPE "SubmissionStep" ADD VALUE IF NOT EXISTS 'CALL_LINK';
