# Durable admin sign-in

The admin uses express-session with a rolling 30-day HttpOnly, SameSite=Lax cookie (Secure in production). Activity renews the cookie; the private server record is renewed at most every 15 minutes. A long-idle record can expire up to 15 minutes before the cookie, so inactive devices must sign in again after approximately 30 days. An open dashboard polls every 30 seconds and keeps its session active.

Sessions are stored through the existing service-role-only, RLS-protected shopify_survey_emails internal ledger, using shopify_shop_domain=admin-tracker.internal, shopify_order_id=session:<SHA-256 session ID>, and message.kind=admin_session. Rows are status=sent, test_order=true, customer_email=null. They are excluded from customer emails, reminders, order issues, and tracker records. No database migration, extra subscription, customer data, plaintext password, or raw session token is stored in the ledger. Only the minimal cookie/authentication fields are retained.

A new server process reads the same session record. SESSION_SECRET must be present and stay stable across deploys; there is no public fallback secret. A keyed password fingerprint invalidates old sessions after ADMIN_PASSWORD changes. Password comparison uses constant-time digests. Successful sign-in regenerates the session identifier and awaits storage before returning success. Sign-out writes a revocation tombstone and clears the cookie; compare-and-swap prevents delayed saves/touches from reviving it. Storage errors fail closed and return a temporary error rather than silently switching to MemoryStore.

The cookie name changed from connect.sid to ll_admin_session. One fresh login is necessary when this upgrade is first deployed because old in-memory records cannot be recovered. Customer form access uses its separate private-link cookie and is unaffected.

Logging out, clearing browser cookies, using a different browser/private window, rotating credentials, or approximately 30 days without activity still requires sign-in. This change prevents routine server restarts/deploys and the former fixed 24-hour limit from signing the team out.

Tests cover real HTTP login/cookie handling, restarting the app against the same storage, renewed activity, idle expiry, credential changes, tampering, sign-out replay, delayed writes, exclusion from customer tracking, and storage failures.
