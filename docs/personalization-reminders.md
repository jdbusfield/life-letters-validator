# Personalization form reminders

Approved December 6, 2026. The existing Render web process polls every minute and sends the approved day 2/day 5 copy through the existing Resend sender. No extra service, table or migration is needed.

Enable with PERSONALIZATION_REMINDERS_ENABLED=true and an ISO PERSONALIZATION_REMINDERS_START_AT. Both the order row and purchase date must be on or after activation. Existing older purchases are excluded.

New orders carry the Shopify purchase timestamp in message.sets[].purchasedAt. Milestones are 48 and 120 hours after that time, with a 24-hour delivery window. Test orders are excluded. Initial link delivery must have succeeded.

Each order-email row contains a per-milestone message.reminders ledger. JSONB compare-and-swap claims plus a five-minute lock prevent concurrent workers claiming the same milestone. A stable Resend idempotency key is reused during retries; ambiguous retries stop within 20 hours and require review. Retries are spaced 15 minutes and limited to eight attempts.

After claiming, read each form’s current draft/submitted/revoked/expiry state and verify the original private token hash. Only draft, unexpired, non-revoked sets are linked. Submitted sets are omitted; if none remain, mark the reminder skipped. For multiple unfinished sets, include one labeled button per set. The existing link restores saved progress.

No customer data, private tokens or addresses are logged. The authenticated automation endpoint exposes enabled/start time and aggregate worker health; each existing order-email message contains delivery status and provider IDs. The worker emits a single readiness log after its first successful database poll. Graceful shutdown prevents accepting further jobs; unfinished claims can be retried using the same idempotency key.

Validation: mocked-provider integration tests cover 2/5-day windows, concurrent processors, submission suppression, partial completion, unchanged private links, disabled mode, activation cutoff and retry limits. No live customer email is used for testing.

## Approved older-order first reminder (December 7)

The owner explicitly authorized sending the first reminder to older orders. A one-time `SEND_OLDER_FIRST_REMINDERS=20261207` switch runs a bounded batch against eight Shopify orders rechecked as paid, not cancelled, and not tests (#1007–1014). The batch reads current form status twice, omits submitted/revoked/expired forms, reconstructs and verifies the existing private links, and uses the same day-2 delivery ledger and Resend idempotency key as automatic reminders. Already-sent first reminders are skipped. This does not enroll old orders into day-5 reminders. Switch off after the batch has completed. New-order scheduling remains unchanged.

The form lookup selects `status` as the submission authority; the surveys table has no `submitted_at` column. Tests enforce valid survey-column selections and cover duplicate batch runs, partially completed orders and fully submitted orders.

## Approved older-order second reminders (December 7)

After the first-reminder batch, the owner explicitly approved the second reminder three days later, only for unfinished forms. Set `PERSONALIZATION_OLDER_SECOND_REMINDERS_ENABLED=true`. This supersedes the earlier first-only scope for the six successfully sent reminders in batch 20261207.

The existing minute worker reads the durable batch-20261207 first-reminder receipts. Its second reminder is due exactly 72 hours after each receipt's sentAt, rather than five days after the original purchase. It uses the approved second-reminder copy and the existing day-5 idempotency key and ledger, with the same fresh submission, expiry, revocation, duplicate-claim, and retry protections. Orders without a successful first-reminder receipt in this batch are not enrolled. New purchases retain their original purchase-based day 2/day 5 schedule.
