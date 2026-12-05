# Latent Dynamics Booking System — Design

Status: v1 implementation baseline  
Frontend host: GitHub Pages (existing `gh-pages` site)  
Backend host: existing AWS Lightsail instance (separate booking service; VPN remains on TCP 8443)  
Business timezone: `Asia/Shanghai`  
Display timezone: visitor's browser timezone

## 1. Scope

One instructor and one shared calendar. Three payment methods, all handled manually:

- Zelle: static recipient details; administrator manually confirms actual receipt.
- Venmo: personal-account payment instructions; administrator manually confirms actual receipt.
- Enterprise WeChat: QR payment instructions; administrator manually confirms actual receipt.

PayPal REST API, automatic checkout, Capture, and Webhook integration are out of scope. If a PayPal personal QR code is added later, it can be introduced as another manual payment method after the QR image and account instructions are supplied.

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
- A newly created booking has no selected payment method.
- The booking hold expires at the earlier of (a) two elapsed hours after creation and (b) the lead-time cutoff.
- The customer may select or replace the payment method while the booking is unpaid and its hold is valid. Re-selecting PayPal creates a fresh PayPal Order; each selection replaces the active payment attempt.
- - Manual payment methods do not require the customer to submit payment proof. The customer sees instructions and an awaiting-manual-confirmation state. The administrator checks the actual account and confirms payment.
- A booking is confirmed only after administrator confirmation of a manual payment.
- Expired or cancelled bookings release their slots.
- There is no customer cancellation flow in v1. The administrator can cancel a booking, including a confirmed booking. If money was already received, cancellation flags the booking for separate refund handling; no automatic refund is initiated in v1.

## 3. Customer pages

Exactly two customer-facing HTML pages:

1. `/booking/index.html`: calendar on the left, service/customer/topic form on the right. All booking inputs are on this page. On submit it calls `POST /api/v1/bookings` and navigates to the returned order-status URL.
2. `/booking/order.html`: unified order-status and payment-selection page. It handles all states:
   - no payment method selected: show all three methods;
   - manual method selected: show its payment instructions and awaiting-manual-confirmation state;
      - payment confirmed: show success.

The page calls `GET /api/v1/bookings/{id}` and polls while the booking is awaiting payment or processing. Payment-method buttons remain available while the booking is unpaid, so the customer can switch methods without creating another booking or resetting the hold.


## 4. Calendar and timezones

`GET /api/v1/calendar?start={unix_seconds}&end={unix_seconds}` returns:
- `open_intervals`: daily 09:00–19:00 Beijing intervals overlapping the requested range;
- `busy_intervals`: confirmed bookings and unexpired pending holds overlapping the requested range;
- `slot_interval_minutes`: 30;
- `business_timezone`: `Asia/Shanghai`.

All timestamps are Unix seconds. The backend applies opening hours and lead-time rules in Beijing time. The browser converts timestamps to the visitor's local timezone for display. No visitor timezone is sent to the backend.

The frontend requests the currently displayed calendar range (e.g. one month); changing month requests the new range. The backend may enforce a maximum query span (93 days) as a resource guard, not as a UI display rule.

## 5. Payment selection

### Payment selection

The booking is created before a payment method is chosen. The order-status page always displays all four payment methods. Selecting any method calls the same endpoint:

`POST /api/v1/bookings/{id}/payment`

- Zelle, Venmo, Enterprise WeChat: backend returns payment instructions inline (recipient/account hint, amount/currency, booking reference, and/or configured QR image URL).

The current payment attempt/method is replaced on each new selection while the booking remains unpaid and held. The hold deadline does not reset.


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

Admin API:
- `POST /admin/session`
- `DELETE /admin/session`
- `GET /admin/bookings`
- `POST /admin/bookings/{id}/confirm-payment`
- `POST /admin/bookings/{id}/cancel`

No services endpoint, payment-submission endpoint, PayPal cancel endpoint, PayPal return API endpoint, or frontend Capture endpoint is required.

The backend stores bookings, selected payment methods, and admin sessions. Static services, fixed daily opening hours, payment recipient details, QR image location, and the single-admin identity are server-side configuration/constants.

Recommended booking statuses:
- `awaiting_payment_method`
- `pending_payment`
- `confirmed`
- `expired`
- `cancelled`
- `payment_review_required`

Recommended payment statuses:
- `not_selected`
- `awaiting_manual_confirmation`
- `paid`
- `refund_review_required`

Database transactions/constraints must prevent overlapping active bookings. Expired holds must stop blocking availability even if a cleanup job has not yet updated their status; both calendar queries and booking-creation transactions must evaluate `hold_expires_at`.

## 8. Deployment

- Keep the existing public site and `gh-pages` deployment unchanged until the booking frontend is reviewed.
- Develop the four booking HTML pages under `booking/` on the `booking-dev` branch.
- Deploy the backend as an independent service/container on the existing Lightsail instance. Keep sing-box on TCP 8443 unchanged. Expose the booking API through HTTPS on a separate hostname (planned: `api.latentdynamics.co`) via reverse proxy on 443.
- PostgreSQL must not be publicly exposed. Admin password hash, Duo credentials, and payment recipient/QR configuration stay in server environment/secrets.
