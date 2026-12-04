# Latent Dynamics Booking System — Design

Status: v1 implementation baseline  
Frontend host: GitHub Pages (existing `gh-pages` site)  
Backend host: existing AWS Lightsail instance (separate booking service; VPN remains on 8443)  
Business timezone: `Asia/Shanghai`  
Display timezone: visitor's browser timezone

## 1. Scope

A single instructor and one shared calendar. The first release supports four payment methods:

- PayPal: per-booking PayPal Orders API order; automatic capture through PayPal webhooks.
- Zelle: static recipient details; manually confirmed by the administrator.
- Venmo: personal-account payment instructions; manually confirmed.
- Enterprise WeChat: existing QR code; manually confirmed.

Wise and Stripe are out of scope. No customer payment-submission form is provided.

Three fixed services are defined in frontend configuration and mirrored as server-side constants for validation (not exposed through a services API):

| ID | Service | Duration | USD | CNY | Lead time |
|---|---|---:|---:|---:|---:|
| technical_qa | Technical Q&A | 30 min | 15 | 100 | 4 effective hours |
| focused_tutorial | Focused technical tutorial | 40 min | 40 | 250 | 6 effective hours |
| paper_review | Latest research paper review | 60 min | 100 | 650 | 18 effective hours |

The paper-review duration is 60 minutes, as the current working assumption.

## 2. Business rules

- Every day is open from 09:00 through 19:00 in `Asia/Shanghai`.
- Candidate start times are on a 30-minute grid aligned to Beijing local time.
- A booking must fit completely inside one daily opening interval.
- No overlapping bookings are allowed, regardless of service type.
- Lead time is measured in effective time, excluding 19:00–07:00 Beijing time.
- A pending booking is held for up to two elapsed hours from creation, but never beyond the lead-time cutoff. The earlier deadline wins.
- Booking creation does not select a payment method and does not create a PayPal order.
- The customer may choose or replace the payment method while the booking is still unpaid and held. Every payment selection replaces the currently active payment attempt.
- Every PayPal selection creates a fresh PayPal Order. An earlier attempt is marked superseded; an approval webhook for a superseded order must not trigger capture.
- A completed capture is real money received. It must be recorded even if it arrives after a payment-method change; if the booking can no longer be honored, flag it for manual refund handling rather than discarding the payment event.
- Manual payment methods do not collect payment proof from the customer. The customer sees instructions and an “Awaiting manual confirmation” state. The administrator checks the actual account and confirms payment.
- A booking is confirmed only after verified PayPal capture completion or administrator confirmation of manual payment.
- An expired or cancelled booking releases its slot.
- No cancellation/refund policy is exposed to customers in v1; administrator cancellation is available.

## 3. Customer pages

Exactly two customer-facing HTML pages:

1. `/booking/index.html`: calendar on the left, service/customer/topic form on the right. All inputs are on this page. On submit it calls `POST /api/v1/bookings`, then navigates to the order-status page.
2. `/booking/order.html`: unified order status and payment-selection page. It handles all states:
   - no payment method selected: show all four methods;
   - manual method selected: show its payment instructions and pending manual confirmation;
   - PayPal selected: show pending state while opening PayPal in a new window;
   - PayPal cancelled or failed: show a failure notice and all methods so the customer can retry or switch;
   - payment confirmed: show success.

The order page polls `GET /api/v1/bookings/{id}` while payment is pending. PayPal's return and cancel URLs both point back to this same order-status page with a small query marker. The popup notifies the opener using `postMessage` and closes where browser policy permits; the original order page continues polling the backend. Query markers are UI hints only and never proof of payment.

For PayPal popup behavior, open a blank window synchronously in the user's click handler before awaiting the payment-selection API, to avoid popup blockers. Then navigate that window to the PayPal approval URL returned by the API. If the API fails, close the blank window.

## 4. Calendar and timezones

`GET /api/v1/calendar?start={unix_seconds}&end={unix_seconds}` returns:
- `open_intervals`: daily 09:00–19:00 Beijing intervals clipped to the requested range;
- `busy_intervals`: confirmed bookings and unexpired pending holds clipped to the requested range;
- `slot_interval_minutes`: 30;
- `business_timezone`: `Asia/Shanghai`.

All timestamps are Unix seconds. The backend applies business rules in Beijing time. The browser converts timestamps to the visitor's local timezone for display. No visitor timezone is sent to the backend.

The frontend requests only the currently displayed calendar range (e.g. one month); changing month requests the new range. The backend may enforce a maximum query span (93 days) as a resource guard, not as a UI display rule.

## 5. PayPal flow

1. Customer selects PayPal on the order-status page.
2. The page opens a blank popup synchronously, sets the current page to pending, and calls `POST /api/v1/bookings/{id}/payment` with `method=paypal`.
3. Backend creates a new PayPal Order with the booking ID and payment-attempt ID in `custom_id`/metadata, and returns the PayPal approval URL.
4. The popup navigates to the approval URL. Both PayPal `return_url` and `cancel_url` point to the same order-status page with different UI query markers. They are browser navigation destinations, not backend API routes.
5. On `CHECKOUT.ORDER.APPROVED`, the single PayPal webhook endpoint validates the webhook signature, checks that the order belongs to the booking and is the current active attempt, then calls PayPal Capture API server-to-server.
6. On `PAYMENT.CAPTURE.COMPLETED`, the same webhook endpoint validates and records the completed capture, verifies amount/currency/order mapping, and confirms the booking if it is still valid.
7. The original order-status page polls the existing booking GET endpoint and updates its current page state to success or failure. It does not call Capture.
8. If the customer switches payment methods, the new POST replaces the active payment attempt. A stale, not-yet-captured PayPal approval is not captured. A capture already completed must still be recorded and reconciled.

There is one webhook URL. PayPal event types are distinguished by the JSON `event_type` field. Capture is a server-to-server action initiated by handling the order-approved webhook; it is not a separate frontend API.

## 6. Manual payment flow

For Zelle, Venmo, and Enterprise WeChat, the same payment-selection endpoint returns the relevant static instructions (recipient/account details or configured QR image URL), amount, currency, and booking reference. The order-status page displays them in place. No new page or customer payment-submission endpoint is required.

The administrator checks actual receipt and clicks “Confirm payment received”. The admin UI calls the confirm-payment endpoint.

## 7. Administrator pages and authentication

Exactly two administrator-facing HTML pages:

1. `/booking/admin-login.html`: password and Duo passcode fields; no username field. The server maps the single configured administrator identity. Credentials and Duo secret/API credentials are never stored in frontend code.
2. `/booking/admin.html`: the only post-login admin page. It lists bookings and gives each booking two actions: “Confirm payment received” and “Cancel booking”.

Admin API uses a server-side authenticated session in a Secure, HttpOnly, SameSite cookie. Login verifies the configured password hash and Duo passcode server-side. Admin list and action endpoints require this session. Logout can be handled by expiring the session cookie.

## 8. API and storage

The authoritative API contract is `docs/booking-api.yaml`.

The backend stores bookings, payment attempts, payment events, and admin session records. Static services, fixed daily opening hours, and the single-admin configuration are server-side constants/environment configuration, not CRUD-managed resources.

Recommended booking statuses:
- `awaiting_payment_method`
- `pending_payment`
- `payment_processing`
- `confirmed`
- `expired`
- `cancelled`
- `payment_review_required` (unexpected/late completed capture needing administrator review)

Recommended payment statuses:
- `not_selected`
- `pending`
- `processing`
- `paid`
- `failed`
- `superseded`
- `refund_review_required`

Database constraints/transactions must prevent overlapping active bookings. Expired holds must stop blocking availability even if a cleanup job has not yet updated their status; queries and booking transactions must evaluate `hold_expires_at`.

## 9. Deployment

- Keep the existing public site and `gh-pages` deployment unchanged until the booking frontend is reviewed.
- Develop booking pages under `booking/` on the `booking-dev` branch.
- Deploy the backend as an independent service/container on the existing Lightsail instance. Keep sing-box on TCP 8443 unchanged. Expose the booking API through HTTPS on a separate hostname (planned: `api.latentdynamics.co`) via reverse proxy on 443.
- PostgreSQL must not be publicly exposed. Store PayPal credentials, admin password hash, Duo credentials, and QR/payment configuration only in server environment/secrets.
- Do not put secrets in GitHub Pages or repository files.
