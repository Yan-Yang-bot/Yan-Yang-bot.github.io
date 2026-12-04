# Latent Dynamics Booking System — Design

Status: v1 implementation baseline  
Frontend host: GitHub Pages (existing `gh-pages` site)  
Backend host: existing AWS Lightsail instance (separate booking service; VPN remains on TCP 8443)  
Business timezone: `Asia/Shanghai`  
Display timezone: visitor's browser timezone

## 1. Scope

One instructor and one shared calendar. Four payment methods:

- PayPal: a new PayPal Orders API order is created whenever PayPal is selected. PayPal webhooks drive server-side capture and final payment confirmation.
- Zelle: static recipient details; administrator manually confirms actual receipt.
- Venmo: personal-account payment instructions; administrator manually confirms actual receipt.
- Enterprise WeChat: existing personal/enterprise-WeChat QR payment instructions; administrator manually confirms actual receipt.

Wise and Stripe are out of scope. There is no customer payment-submission form.

Three fixed services are configured in frontend code and mirrored as backend constants for authoritative validation. There is no services API.

| ID | Service | Duration | USD | CNY | Lead time |
|---|---|---:|---:|---:|---:|
| technical_qa | Technical Q&A | 30 min | 15 | 100 | 4 effective hours |
| focused_tutorial | Focused technical tutorial | 40 min | 40 | 250 | 6 effective hours |
| paper_review | Latest research paper review | 60 min | 100 | 650 | 18 effective hours |

The paper-review duration is 60 minutes as the current working assumption.

## 2. Business rules

- Every day is open 09:00–19:00 in `Asia/Shanghai`.
- Candidate start times are on a 30-minute grid aligned to Beijing local time.
- A session must fit completely inside one daily opening interval.
- No overlapping active bookings are allowed, regardless of service type.
- Lead time is measured in effective time, excluding 19:00–07:00 Beijing time.
- A newly created booking has no selected payment method and no PayPal order.
- The booking hold expires at the earlier of (a) two elapsed hours after creation and (b) the lead-time cutoff.
- The customer may select or replace the payment method while the booking is unpaid and its hold is valid. Re-selecting PayPal creates a fresh PayPal Order; each selection replaces the active payment attempt.
- An approved but superseded PayPal order must not be captured. A capture already completed is real money received and must be recorded even if a payment-method change raced with it; if the booking can no longer be honored, flag it for refund review.
- Manual payment methods do not require the customer to submit payment proof. The customer sees instructions and an awaiting-manual-confirmation state. The administrator checks the actual account and confirms payment.
- A booking is confirmed only after verified PayPal capture completion or administrator confirmation of a manual payment.
- Expired or cancelled bookings release their slots.
- There is no customer cancellation flow in v1. The administrator can cancel a booking, including a confirmed booking. If money was already received, cancellation flags the booking for separate refund handling; no automatic refund is initiated in v1.

## 3. Customer pages

Exactly two customer-facing HTML pages:

1. `/booking/index.html`: calendar on the left, service/customer/topic form on the right. All booking inputs are on this page. On submit it calls `POST /api/v1/bookings` and navigates to the returned order-status URL.
2. `/booking/order.html`: unified order-status and payment-selection page. It handles all states:
   - no payment method selected: show all four methods;
   - manual method selected: show its payment instructions and awaiting-manual-confirmation state;
   - PayPal selected: update this page to pending and open PayPal in a new popup/window;
   - PayPal cancelled/failed: show a failure notice and keep all four methods visible for retry or switching;
   - payment confirmed: show success.

The page calls `GET /api/v1/bookings/{id}` and polls while the booking is awaiting payment or processing. Payment-method buttons remain available while the booking is unpaid, so the customer can switch methods without creating another booking or resetting the hold.

When PayPal is selected, open a blank popup synchronously in the click handler to avoid popup blocking, update the original order page to pending, then call `POST /api/v1/bookings/{id}/payment`. On success navigate the popup to the returned PayPal approval URL. For manual methods, do not open another window; update the same order page with the returned instructions.

PayPal `return_url` and `cancel_url` both point to the same `/booking/order.html` page with a UI query marker (e.g. `paypal=return` or `paypal=cancelled`). These are browser navigation URLs, not backend API endpoints. The popup page sends a same-origin `postMessage` to the opener and closes when possible. The original page continues polling the booking GET endpoint. Query markers are UI hints only, never proof of payment.

## 4. Calendar and timezones

`GET /api/v1/calendar?start={unix_seconds}&end={unix_seconds}` returns:
- `open_intervals`: daily 09:00–19:00 Beijing intervals overlapping the requested range;
- `busy_intervals`: confirmed bookings and unexpired pending holds overlapping the requested range;
- `slot_interval_minutes`: 30;
- `business_timezone`: `Asia/Shanghai`.

All timestamps are Unix seconds. The backend applies opening hours and lead-time rules in Beijing time. The browser converts timestamps to the visitor's local timezone for display. No visitor timezone is sent to the backend.

The frontend requests the currently displayed calendar range (e.g. one month); changing month requests the new range. The backend may enforce a maximum query span (93 days) as a resource guard, not as a UI display rule.

## 5. Payment selection and PayPal

### Payment selection

The booking is created before a payment method is chosen. The order-status page always displays all four payment methods. Selecting any method calls the same endpoint:

`POST /api/v1/bookings/{id}/payment`

- PayPal: backend creates a fresh PayPal Order, associates it with the booking and a unique payment-attempt ID, and returns `paypal_approval_url`.
- Zelle, Venmo, Enterprise WeChat: backend returns static payment instructions inline (recipient/account hint, amount/currency, booking reference, and/or configured QR image URL).

The current payment attempt/method is replaced on each new selection while the booking remains unpaid and held. The hold deadline does not reset.

### PayPal webhook and capture

There is exactly one PayPal webhook endpoint. Event types are distinguished by the JSON `event_type` field.

1. Customer approves the PayPal order in the popup.
2. PayPal sends `CHECKOUT.ORDER.APPROVED` to the webhook.
3. Backend verifies the webhook signature and maps the PayPal order to its booking/payment attempt. It only captures an order if that attempt is still active and valid.
4. Backend calls PayPal Capture API server-to-server. The browser never calls Capture and no separate Capture API is exposed to the frontend.
5. PayPal sends `PAYMENT.CAPTURE.COMPLETED` to the same webhook endpoint.
6. Backend verifies and records the completed capture, validates amount/currency/booking mapping, and confirms the booking. Duplicate webhook events are idempotent.
7. The original order-status page polls the existing booking GET endpoint and updates its current page to success or failure.

If PayPal is cancelled, PayPal returns the popup to the same order-status page with a cancellation marker. No Capture is initiated. The popup notifies the opener and closes when possible; the original page shows the failure/cancellation notice and keeps all payment choices visible.

An approved event for a superseded payment attempt is not captured. A completed capture must never be discarded; if it arrives after expiry/cancellation or cannot be honored, mark it for administrator refund review.

## 6. Administrator pages and authentication

Exactly two administrator-facing HTML pages:

1. `/booking/admin-login.html`: password and Duo passcode fields; no username field. The server maps the single configured administrator identity. Password hash and Duo API credentials are never stored in frontend code.
2. `/booking/admin.html`: the only post-login admin page. It lists bookings. Each row has “Confirm payment received” and “Cancel booking” actions; the confirm action is enabled only for eligible manual-payment bookings.

Admin authentication uses a server-side session in a Secure, HttpOnly, SameSite cookie. Login verifies the configured password hash and Duo passcode server-side. Admin list/action endpoints require the session.

## 7. API and storage

The authoritative API contract is `docs/booking-api.yaml`.

Public API:
- `GET /calendar`
- `POST /bookings`
- `GET /bookings/{id}`
- `POST /bookings/{id}/payment`
- `POST /webhooks/paypal`

Admin API:
- `POST /admin/session`
- `DELETE /admin/session`
- `GET /admin/bookings`
- `POST /admin/bookings/{id}/confirm-payment`
- `POST /admin/bookings/{id}/cancel`

No services endpoint, payment-submission endpoint, PayPal cancel endpoint, PayPal return API endpoint, or frontend Capture endpoint is required.

The backend stores bookings, payment attempts, processed PayPal event IDs, and admin sessions. Static services, fixed daily opening hours, payment recipient details, QR image location, and the single-admin identity are server-side configuration/constants.

Recommended booking statuses:
- `awaiting_payment_method`
- `pending_payment`
- `payment_processing`
- `confirmed`
- `expired`
- `cancelled`
- `payment_review_required`

Recommended payment statuses:
- `not_selected`
- `pending`
- `processing`
- `awaiting_manual_confirmation`
- `paid`
- `failed`
- `superseded`
- `refund_review_required`

Database transactions/constraints must prevent overlapping active bookings. Expired holds must stop blocking availability even if a cleanup job has not yet updated their status; both calendar queries and booking-creation transactions must evaluate `hold_expires_at`.

## 8. Deployment

- Keep the existing public site and `gh-pages` deployment unchanged until the booking frontend is reviewed.
- Develop the four booking HTML pages under `booking/` on the `booking-dev` branch.
- Deploy the backend as an independent service/container on the existing Lightsail instance. Keep sing-box on TCP 8443 unchanged. Expose the booking API through HTTPS on a separate hostname (planned: `api.latentdynamics.co`) via reverse proxy on 443.
- PostgreSQL must not be publicly exposed. PayPal credentials, admin password hash, Duo credentials, and payment recipient/QR configuration stay in server environment/secrets.
