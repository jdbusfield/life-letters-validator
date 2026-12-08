# Live admin order tracker

The order tracker is served at `/admin`. Existing PDF, form creation/reopening, notifications, retention holds, and working-copy cleanup tools remain available at `/admin/tools`. Both use the existing admin session and password. Read and mutation endpoints under `/api/admin/tracker` require admin authentication; mutations also validate JSON content type and origin.

## Stages

Purchased → Personalization started → Submitted → PDF ready for review → Transferred to Canva → Print ordered → Printed / ready to pack → Shipped.

There is no Ready for Canva stage. The first four stages are computed from saved source records; Canva, printing, and shipping are recorded by the team. This release does not register Shopify fulfillment webhooks or place Canva print orders. Use the Shopify order link for labels and fulfillment, then mark the corresponding set shipped in this dashboard.

Each purchased set is its own row. Shopify orders are shown by default; test and manual/earlier-system records have a separate source view. Paid-order provisioning issues without a linked form are flagged separately. Reads paginate through all source rows instead of silently stopping at a PostgREST default page limit. The tracker combines `surveys`, `orders`, current-revision `pdf_jobs`, `shopify_survey_emails`, and `survey_retention` without changing their customer state during a read.

## Durable team records

Operational notes, Canva URLs, production milestone timestamps, tracking information, and the first meaningful-save timestamp are stored in private JSONB ledger rows in the existing RLS-protected `shopify_survey_emails` table. Their domain is `admin-tracker.internal`, their first-webhook key is `admin-tracker:<set UUID>`, and their status is `sent` with `test_order=true` and `customer_email=null`. They are never pending email jobs and are excluded from the email automation admin list and reminder eligibility. The paid-order email and reminder messages are not modified by tracker edits. No new SQL migration or subscription is needed. These rows can be migrated to a dedicated operations table later without changing the API.

Writes compare-and-swap the JSONB record and check a version number. Concurrent notes/links reject stale edits. Production updates require a current submitted PDF and only move forward one stage. Import confirmation is required before Transferred to Canva. Status writes compare the current order revision, status, PDF pointer, privacy flag, and PDF generation lease, protecting against concurrent reopening, resubmission, and regeneration. The shipped status invokes the existing SQL shipment-date and 90-day retention triggers. Tracking is required for a new shipment and can be corrected separately on already shipped orders without resetting the shipment date or deletion schedule.

The database status write and metadata write are not one SQL transaction. If recording metadata fails after a production status update, the source status is retained. The UI flags an unknown earlier production step for confirmation rather than assuming Canva/printing. Already shipped sets offer Save shipment details to recover missing tracking metadata. Do not silently reverse shipment dates. Retention holds and external-copy cleanup remain in More tools.

## Historical records and privacy

Historical imports/print orders are not backfilled by assumption. Printed/shipped source statuses remain authoritative. Unknown dates display Not recorded. The first meaningful-save time is recorded for newly started forms; earlier in-progress forms do not get invented start times. The tracker never returns private access-token hashes, storage paths, provider email IDs, or actual photo data. Personalization is hidden after purge/deletion; managed Canva/downloaded copies still need the existing external cleanup process. Internal operational notes are admin-only records, not a customer photo archive.

Startup reads the source tables and verifies JSONB storage against a dedicated internal health record with no buyer, child, email, or order association. Logs contain counts and readiness, never customer payloads or credentials. Existing sessions may need a fresh login after deployment because the existing service uses its original in-memory session configuration.

## Verification

The full predeployment test suite passed: 122 tests. Dedicated tracker coverage includes stage derivation, current PDF revisions, reopening, pagination shape, multi-set grouping, private-field minimization, separate reminder ledgers, persistent notes/links, version conflicts, forward-only stages, tracking and retention scheduling, revision-race rejection, URL validation, first-save timing, authentication, and cross-origin rejection. Browser checks against an isolated database verified note saving and production updates surviving refresh. A fresh startup storage readiness log and public/authentication checks are required after deployment.
