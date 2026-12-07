# Personalization form reminders

Approved December 6, 2026. The existing Render web process polls every minute and sends the approved day 2/day 5 copy through the existing Resend sender. No extra service, table or migration is needed.

Enable with PERSONALIZATION_REMINDERS_ENABLED=true and an ISO PERSONALIZATION_REMINDERS_START_AT. Both the order row and purchase date must be on or after activation. Existing older purchases are excluded.

New orders carry the Shopify purchase timestamp in message.sets[].purchasedAt. Milestones are 48 and 120 hours after that time, with a 24-hour delivery window. Test orders are excluded. Initial link delivery must have succeeded.

Each order-email row contains a per-milestone message.reminders ledger. JSONB compare-and-swap claims plus a five-minute lock prevent concurrent workers claiming the same milestone. A stable Resend idempotency key is reused during retries; ambiguous retries stop within 20 hours and require review. Retries are spaced 15 minutes and limited to eight attempts.

After claiming, read each form’s current draft/submitted/revoked/expiry state and verify the original private token hash. Only draft, unexpired, non-revoked sets are linked. Submitted sets are omitted; if none remain, mark the reminder skipped. For multiple unfinished sets, include one labeled button per set. The existing link restores saved progress.

No customer data, private tokens or addresses are logged. The authenticated automation endpoint exposes enabled/start time and aggregate worker health; each existing order-email message contains delivery status and provider IDs. The worker emits a single readiness log after its first successful database poll. Graceful shutdown prevents accepting further jobs; unfinished claims can be retried using the same idempotency key.

Validation: mocked-provider integration tests cover 2/5-day windows, concurrent processors, submission suppression, partial completion, unchanged private links, disabled mode, activation cutoff and retry limits. No live customer email is used for testing.
