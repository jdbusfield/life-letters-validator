# Live admin order tracker

The order tracker is served at `/admin`. Existing PDF, form creation/reopening, notifications, retention holds, and working-copy cleanup tools remain available at `/admin/tools`. Both use the existing admin session and password. Read and mutation endpoints under `/api/admin/tracker` require admin authentication; mutations also validate JSON content type and origin.

## Stages

Purchased → Personalization started → Submitted → PDF ready for review → Canva & printing → Printed / ready to pack → Shipped.

There is no Ready for Canva stage. The first four stages are computed from saved source records; Canva, printing, and shipping are recorded by the team. Shopify fulfillment webhooks synchronize tracking into set details. Label purchase does not advance the set or start retention; mark the matching set shipped after carrier handoff. This dashboard does not place Canva print orders or buy postage.

Each purchased set is its own row. Shopify orders are shown by default; test and manual/earlier-system records have a separate source view. Paid-order provisioning issues without a linked form are flagged separately. Reads paginate through all source rows instead of silently stopping at a PostgREST default page limit. The tracker combines `surveys`, `orders`, current-revision `pdf_jobs`, `shopify_survey_emails`, and `survey_retention` without changing their customer state during a read.

## Durable team records

Operational notes, Canva URLs, production milestone timestamps, tracking information, and the first meaningful-save timestamp are stored in private JSONB ledger rows in the existing RLS-protected `shopify_survey_emails` table. Their domain is `admin-tracker.internal`, their first-webhook key is `admin-tracker:<set UUID>`, and their status is `sent` with `test_order=true` and `customer_email=null`. They are never pending email jobs and are excluded from the email automation admin list and reminder eligibility. The paid-order email and reminder messages are not modified by tracker edits. No new SQL migration or subscription is needed. These rows can be migrated to a dedicated operations table later without changing the API.

Writes compare-and-swap the JSONB record and check a version number. Concurrent notes/links reject stale edits. Production updates require a current submitted PDF and move forward through the visible stages with one button. The Canva transfer and print order are recorded together without a confirmation checkbox. Status writes compare the current order revision, status, PDF pointer, privacy flag, and PDF generation lease, protecting against concurrent reopening, resubmission, and regeneration. The shipped status invokes the existing SQL shipment-date and 90-day retention triggers. Tracking is required for a new shipment and can be corrected separately on already shipped orders without resetting the shipment date or deletion schedule.

The database status write and metadata write are not one SQL transaction. If recording metadata fails after a production status update, the source status is retained. The UI flags an unknown earlier production step for confirmation rather than assuming Canva/printing. Already shipped sets offer Save shipment details to recover missing tracking metadata. Do not silently reverse shipment dates. Retention holds and external-copy cleanup remain in More tools.

## Historical records and privacy

Historical imports/print orders are not backfilled by assumption. Printed/shipped source statuses remain authoritative. Unknown dates display Not recorded. The first meaningful-save time is recorded for newly started forms; earlier in-progress forms do not get invented start times. The tracker never returns private access-token hashes, storage paths, provider email IDs, or actual photo data. Personalization is hidden after purge/deletion; managed Canva/downloaded copies still need the existing external cleanup process. Internal operational notes are admin-only records, not a customer photo archive.

Startup reads the source tables and verifies JSONB storage against a dedicated internal health record with no buyer, child, email, or order association. Logs contain counts and readiness, never customer payloads or credentials. Admin sessions now use the durable private ledger and a rolling 30-day cookie; deployments and server restarts preserve them. The initial upgrade requires one fresh login. Signing out or changing ADMIN_PASSWORD or SESSION_SECRET invalidates access.

## Verification

The December 14 predeployment suite passed: 128 tests. Dedicated tracker coverage includes stage derivation, current PDF revisions, reopening, pagination shape, multi-set grouping, private-field minimization, separate reminder ledgers, persistent notes/links, version conflicts, forward-only stages, tracking and retention scheduling, revision-race rejection, URL validation, first-save timing, authentication, and cross-origin rejection. Browser checks against an isolated database verified note saving and production updates surviving refresh. A fresh startup storage readiness log and public/authentication checks are required after deployment.

## December 14 update

Canva transfer and print ordering share one visible stage, **Canva & printing**. A PDF-ready set advances there with one button, then to Printed / ready to pack and Shipped. No review checkbox is required. Existing `canva` and `print_ordered` ledger values both derive as stage 5; original historical milestones and timestamps remain intact. Internal stage 4 stays reserved for compatibility, and the visible workflow omits it. Shipment still requires carrier/tracking and invokes the existing retention triggers only when marked shipped.

The dashboard includes a shared unread inbox and Unread filter. Submitted sets awaiting production create a revision-scoped notification; PDF readiness or a PDF issue updates its notification key. Mark read persists the exact key in the private tracker ledger, across devices and reloads. A new PDF-ready event or resubmission becomes unread again. Moving into production removes the submission notification from the active inbox. Draft, removed, and cancelled sets are excluded. Existing submitted sets awaiting review appear unread on first use; historical printing/shipped sets do not. Mark read does not alter customer forms, production state, email/reminder ledgers, or retention.
