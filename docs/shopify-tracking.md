# Pirate Ship / Shopify tracking sync

The signed JSON endpoint `/webhooks/shopify/fulfillments` accepts merchant-admin `fulfillments/create` and `fulfillments/update` subscriptions using the existing `SHOPIFY_WEBHOOK_SECRET` and exact configured shop domain. The route is mounted before JSON parsing alongside the paid-order receiver. Acknowledge only after the metadata is saved; transient failures return 503 for Shopify retry.

Store a minimal fulfillment record in the existing paid-order email row's message.fulfillments, keyed by Shopify fulfillment ID. Compare-and-swap preserves reminders and email records under concurrent changes. Source timestamps reject late events. Voided/cancelled labels remain visible but do not prefill shipment fields. No customer address, phone, email, receipt, or full source payload is stored by this handler. Unknown eligible orders return retry rather than lose an update that arrived before paid provisioning.

The dashboard shows Shopify tracking for the matching Shopify line item. A unique active fulfillment that covers the whole purchased line can prefill carrier and tracking; partial quantities or multiple packages require manual set matching. Tracking links are restricted to USPS and UPS hosts or constructed from their carrier/tracking data. The sync never sends customer email, changes a production stage, marks shipped, or starts retention. **Mark shipped remains a team action after USPS handoff**, using prefilled tracking when unambiguous. This keeps label purchase separate from physical shipment.

## Activation

1. Deploy receiver; verify public requests without an HMAC return 401.
2. In Shopify Settings → Notifications → Webhooks, add Fulfillment creation and Fulfillment update, JSON, same endpoint, latest stable API version. These merchant subscriptions use the existing signing key; do not create connector/app-owned subscriptions with a different signing secret.
3. Connect the official Pirate Ship Shopify app to the existing Pirate Ship account after the merchant approves its requested data access.
4. Use Shopify shipping confirmations for imported orders; do not enable duplicate Pirate Ship emails. Purchase labels through **Import**, selecting the existing Shopify order. A separately typed Single Shipment has no Shopify order association and will not sync.
5. Send a Shopify sample webhook and check receiver response/log. Sample events for unrelated products are ignored without customer writes or emails.
6. On the next real shipment, buy only the intended label, verify Shopify's tracking and sent notification, and check the Life Letters set details. This release does not buy a label or resend historical shipping emails as a test.

After label purchase: print and attach the label, hand to USPS, then mark the matching set Shipped in Life Letters. No copying tracking or sending a separate customer message should be needed for an imported order with an email. Shopify's email is triggered on postage purchase; its tracking link may show USPS awaiting the package until acceptance.
