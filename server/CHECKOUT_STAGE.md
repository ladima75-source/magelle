# MaGelle checkout — stage 1

This draft does not activate live payments or create shipments. Existing bank transfer and pickup stay unchanged; no production deployment.

## Verified boundaries
- Current V2 catalogue calculates the immutable order price, sale discount, and shipping-on-receipt server-side.
- Nova Poshta public Address API: city search and working-branch selection, exact CityRef and Ref verification. Live read-only calls worked without a key. Manual branch/address and pickup remain available. Parcel lockers excluded; package fit still needs packed dimensions/weight.
- Additive nullable delivery reference fields preserved in orders. Directory feature flag `MAGELLE_NP_DIRECTORY=1` is off by default.
- LiqPay Checkout API version 7 uses SHA3-256 signature; form and callback verified with synthetic fixtures. Sandbox key prefix and explicit staging environment required. Test attempts never set paid, create fiscal receipts, send Telegram notifications or trigger GA4 purchase. The public website remains on current IBAN flow.
- Checkbox receipt builder verifies sum and exact captured status, needs actual approved tax mapping; does not transmit anything. Deterministic receipt ID guards repeat processing.

## Before deploying and activating
1. Prepare separate staging frontend and API (proposed staging.magelle.com.ua and api-staging.magelle.com.ua, not yet provisioned), isolated DB, no real customers/bank/Telegram/GA4. Keep production unchanged. Supply LiqPay sandbox merchant keys via protected service configuration, never chat/GitHub/JS.
2. Verify actual sandbox checkout and signed callback plus polling, variations/price/stock, mobile, cancellation, timeouts, duplicate submissions and callbacks. Implement persistent checkout idempotency for real orders before production.
3. Provision correct FOP merchant settlement account with LiqPay. Confirm tax mapping and Checkbox cash register/shift, choose one fiscalization path to avoid duplicate receipts. Implement durable receipt outbox and verification of existing ID before retry; distinguish provider capture and bank settlement. Test fiscalization and refund with approved test settings. No real receipts or refund automatically without validated workflow.
4. Integrate payment evidence, sales and delivery Ref mapping into existing CRM import; no duplicate order or revenue when bank settlement arrives. Add shipment packaging dimensions and explicit operator authorization before creating any waybill. Historical records remain untouched. Confirm GA4 purchase only once after real payment and eligible confirmed order.
5. Review customer-facing payment/delivery/privacy pages, full desktop/mobile checkout, test timeout/rollback. Only enable real card payment following owner review of merchant connection, fiscal receipt, inventory, CRM and bank settlement. Separately enable directory after its production preflight. Existing checkout remains safe fallback.

Official reference: https://www.liqpay.ua/doc/api/internet_acquiring/checkout?tab=0 ; https://www.liqpay.ua/doc/api/callback ; https://www.liqpay.ua/en/information/instructions/how_to_start ; https://novaposhta.ua/for-business/cooperation/integration/ ; https://wiki.checkbox.ua/api/receipts .
