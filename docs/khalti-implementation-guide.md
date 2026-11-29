# Khalti Payment Integration Guide

This guide explains how calling applications (such as **AcmeStore**) integrate with **PaymentService** to initiate and verify **Khalti ePayment (v2)** transactions, including the structured request payload and the shared email template keyword system.

---

## 1. Architecture & End-to-End Flow

Consuming applications never talk to Khalti directly and never store Khalti secret keys. All communication goes through `PaymentService`.

```mermaid
sequenceDiagram
    participant User as Customer Browser
    participant App as Calling App (e.g., AcmeStore)
    participant PS as PaymentService
    participant Khalti as Khalti ePayment v2 API
    participant Email as EmailService (Resend)

    User->>App: Click "Pay with Khalti"
    App->>PS: POST /payment/initiate-payment (payment, customer, app)
    PS->>Khalti: POST /epayment/initiate/ (amount in paisa)
    Khalti-->>PS: { pidx, payment_url, expires_at }
    opt app.email_template_html_string & customer.email provided
        PS->>Email: Render {{keywords}} & send email
    end
    PS-->>App: { transactionId, provider, providerRef (pidx), paymentUrl, expiresAt }
    App-->>User: Redirect to paymentUrl
    User->>Khalti: Complete payment on Khalti checkout
    Khalti-->>User: Redirect to return_url?pidx=...&status=...
    User->>App: Hit return_url callback page
    App->>PS: POST /payment/verify-payment { paymentId: pidx, paymentMethod: "khalti" }
    PS->>Khalti: POST /epayment/lookup/ { pidx }
    Khalti-->>PS: { pidx, total_amount, status, transaction_id, fee, refunded }
    PS-->>App: Normalized VerifyPaymentResult (NPR)
    App-->>User: Show confirmation / activate subscription
```

---

## 2. Environment Configuration (`PaymentService`)

Configure the following variables in `PaymentService/.env`:

| Variable | Required | Description | Example |
| :--- | :---: | :--- | :--- |
| `IS_PRODUCTION` | Yes | `"true"` uses production Khalti URL; `"false"` uses sandbox | `false` |
| `KHALTI_PAYMENT_DEV_URL` | Yes | Khalti sandbox base URL | `https://dev.khalti.com/api/v2/` |
| `KHALTI_PAYMENT_PROD_URL` | Yes | Khalti production base URL | `https://khalti.com/api/v2/` |
| `KHALTI_LIVE_SECRET_KEY` | Yes | Khalti secret key (`Key <secret>`) | `your_khalti_secret_key` |
| `RESEND_API_KEY` | Yes | Resend API key for templated emails | `re_xxxxxxxxx` |
| `MAIL_FROM` | Yes | Verified sender email address | `payments@yourdomain.com` |
| `PORT` | No | HTTP server port (defaults to `7002`) | `7002` |

> **Swagger UI**: When running locally, interactive API docs are available at `http://localhost:7002/swagger`.

---

## 3. Initiate Payment (`POST /payment/initiate-payment`)

### Payload Structure

The request body contains `paymentMethod` and a structured `payload` divided into three sections:

1. **`payload.payment`** *(required)* — Payment amount, URLs, order identifiers, optional `amount_breakdown`, and optional `product_details`.
2. **`payload.customer`** *(optional)* — Customer contact information (`name`, `email`, `phone`).
3. **`payload.app`** *(optional)* — Calling application details (`app_name`, `email_subject`, `email_template_html_string`, `metadata`). This section is used internally by `PaymentService` (for email notifications and tracking) and is **never** forwarded to Khalti.

> **Currency Unit Rule**: Always send all amounts (`payment.amount`, `amount_breakdown[].amount`, `product_details[].total_price`, `product_details[].unit_price`) in **NPR (rupees)**. `PaymentService` automatically converts them to **paisa** (`amount * 100`) before calling Khalti.

### Request Body Example (from Calling App)

```json
{
  "paymentMethod": "khalti",
  "payload": {
    "payment": {
      "amount": 1000,
      "currency": "NPR",
      "purchase_order_id": "ORDER-2026-001",
      "purchase_order_name": "Pro Subscription (Monthly)",
      "return_url": "http://localhost:5173/payment/khalti/verify",
      "website_url": "http://localhost:5173/",
      "amount_breakdown": [
        { "label": "Subscription Fee", "amount": 885 },
        { "label": "VAT (13%)", "amount": 115 }
      ],
      "product_details": [
        {
          "identity": "PLAN-PRO-MONTHLY",
          "name": "Pro Plan",
          "total_price": 1000,
          "quantity": 1,
          "unit_price": 1000
        }
      ]
    },
    "customer": {
      "name": "John Doe",
      "email": "john.doe@example.com",
      "phone": "9800000001"
    },
    "app": {
      "app_name": "AcmeStore",
      "email_subject": "Complete Your Payment for {{purchase_order_name}} - {{app_name}}",
      "email_template_html_string": "<div style=\"font-family: Arial, sans-serif;\"><h2>Hello {{customer_name}},</h2><p>Your payment of <strong>{{currency}} {{amount}}</strong> for <strong>{{purchase_order_name}}</strong> (Order: {{purchase_order_id}}) has been initiated via {{payment_method}}.</p><p><a href=\"{{payment_url}}\">Click here to pay now</a></p><p>Link expires at: {{expires_at}}</p><p>&copy; {{year}} {{app_name}}</p></div>",
      "metadata": {
        "tenant_id": "tenant-001",
        "subscription_id": "sub-123"
      }
    }
  }
}
```

### Field Reference

#### `payload.payment`

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `amount` | `number` | Yes | Total payable amount in **NPR**. Khalti requires at least **Rs. 10** (`1000` paisa). |
| `currency` | `string` | No | ISO currency code. Defaults to `"NPR"`. |
| `purchase_order_id` | `string` | No | Unique order/invoice ID from your app. Defaults to generated `transactionId`. |
| `purchase_order_name` | `string` | No | Product or plan display name. Defaults to `"Payment"`. |
| `return_url` | `string` | No | URL where Khalti redirects the user after payment with query parameters (`pidx`, `status`, etc.). |
| `website_url` | `string` | No | Base URL of your application. |
| `success_url` | `string` | No | Used by other gateways (e.g., eSewa). Ignored by Khalti. |
| `failure_url` | `string` | No | Used by other gateways (e.g., eSewa). Ignored by Khalti. |
| `amount_breakdown` | `Array<{ label: string, amount: number }>` | No | Itemized breakdown in **NPR**. Sum of all `amount` items **must equal** `payment.amount` or a `400 Bad Request` is returned. |
| `product_details` | `Array<{ identity, name, total_price, quantity, unit_price }>` | No | Line-item product details (prices in **NPR**). |

#### `payload.customer`

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `name` | `string` | No | Customer full name (mapped to Khalti `customer_info.name`). |
| `email` | `string` | No | Customer email (mapped to Khalti `customer_info.email` and used as recipient for templated email). |
| `phone` | `string` | No | Customer phone number (mapped to Khalti `customer_info.phone`). |

#### `payload.app`

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `app_name` | `string` | Yes | Name of the calling application (e.g., `"AcmeStore"`). |
| `email_subject` | `string` | No | Email subject template (supports `{{keyword}}` placeholders). Defaults to `"Payment Link - {{purchase_order_name}}"`. |
| `email_template_html_string` | `string` | No | Custom HTML email template owned by the calling app. Sent to `customer.email` after replacing supported `{{keyword}}` placeholders. |
| `metadata` | `object` | No | Arbitrary app context (e.g., `tenant_id`, `subscription_id`). |

### Success Response (`201 Created`)

```json
{
  "transactionId": "550e8400-e29b-41d4-a716-446655440000",
  "provider": "khalti",
  "providerRef": "bZQLD9wRVWo4CdESSfuSsB",
  "paymentUrl": "https://test-pay.khalti.com/?pidx=bZQLD9wRVWo4CdESSfuSsB",
  "expiresAt": "2026-11-29T12:30:00.000000+05:45",
  "rawResponse": {
    "pidx": "bZQLD9wRVWo4CdESSfuSsB",
    "payment_url": "https://test-pay.khalti.com/?pidx=bZQLD9wRVWo4CdESSfuSsB",
    "expires_at": "2026-11-29T12:30:00.000000+05:45",
    "expires_in": 1800
  }
}
```

> **Next Step for Calling App**: Store `transactionId` and `providerRef` (`pidx`) against your order/subscription, then redirect the user's browser to `paymentUrl`.

---

## 4. Handling the Khalti Callback & Verifying Payment (`POST /payment/verify-payment`)

After the user completes or cancels payment on Khalti, Khalti redirects the browser to your `return_url` with query parameters:

```text
http://localhost:5173/payment/khalti/verify?pidx=bZQLD9wRVWo4CdESSfuSsB&transaction_id=GFq9PFS7b2iYvL8Lir9oXe&tidx=GFq9PFS7b2iYvL8Lir9oXe&amount=100000&total_amount=100000&mobile=98XXXXX001&status=Completed&purchase_order_id=ORDER-2026-001&purchase_order_name=Pro%20Subscription
```

> **Security Rule**: Never trust the `status` query parameter from the browser redirect alone. Always verify the `pidx` server-to-server by calling `POST /payment/verify-payment`.

### Request Body

```json
{
  "paymentId": "bZQLD9wRVWo4CdESSfuSsB",
  "paymentMethod": "khalti"
}
```

### Success Response (`201 Created`)

```json
{
  "provider": "khalti",
  "providerRef": "bZQLD9wRVWo4CdESSfuSsB",
  "transactionId": "GFq9PFS7b2iYvL8Lir9oXe",
  "status": "COMPLETED",
  "amount": 1000,
  "fee": 0,
  "refunded": false,
  "rawResponse": {
    "pidx": "bZQLD9wRVWo4CdESSfuSsB",
    "total_amount": 100000,
    "status": "Completed",
    "transaction_id": "GFq9PFS7b2iYvL8Lir9oXe",
    "fee": 0,
    "refunded": false
  }
}
```

> Note: `amount` and `fee` in the normalized response are already converted back to **NPR** (`total_amount / 100`).

### Khalti Status Mapping

| Khalti Lookup Status | Normalized `PaymentStatus` | Action in Calling App |
| :--- | :--- | :--- |
| `Completed` | `COMPLETED` | Mark order/subscription as paid and activate service |
| `Pending` / `Initiated` | `PENDING` | Keep order pending; retry verification later |
| `Expired` | `EXPIRED` | Mark payment link expired; allow user to re-initiate |
| `User canceled` | `CANCELED` | Mark payment canceled; allow user to retry |
| `Refunded` / `Partially refunded` | `REFUNDED` | Reflect refund status on the order |
| Any other status | `FAILED` | Mark payment failed |

---

## 5. Email Templates & Available Keywords

Each calling application manages its own branded HTML email template and passes it in `app.email_template_html_string` (with an optional `app.email_subject`). When both `app.email_template_html_string` and `customer.email` are present, `PaymentService` replaces all supported `{{keyword}}` placeholders and sends the email via Resend.

### Discovering Keywords Programmatically

Calling apps can fetch the live list of supported keywords from:

```http
GET /payment/email-keywords
```

### Supported Keywords Table

All applications integrating with `PaymentService` must use these exact `{{keyword}}` placeholders:

| Placeholder | Description | Example Value |
| :--- | :--- | :--- |
| `{{customer_name}}` | Full name of the customer | `John Doe` |
| `{{customer_email}}` | Email address of the customer | `john.doe@example.com` |
| `{{customer_phone}}` | Phone number of the customer | `9800000001` |
| `{{amount}}` | Payment amount in major currency units (NPR) | `1000` |
| `{{currency}}` | ISO currency code (defaults to `NPR`) | `NPR` |
| `{{purchase_order_id}}` | Unique order or invoice ID | `ORDER-2026-001` |
| `{{purchase_order_name}}` | Product or subscription plan name | `Pro Plan` |
| `{{payment_method}}` | Selected payment gateway | `khalti` |
| `{{payment_url}}` | Hosted Khalti checkout URL | `https://test-pay.khalti.com/?pidx=...` |
| `{{payment_status}}` | Normalized payment status (`PENDING`, `COMPLETED`, etc.) | `PENDING` |
| `{{transaction_id}}` | Internal PaymentService transaction UUID | `550e8400-e29b-41d4-a716-446655440000` |
| `{{provider_ref}}` | Gateway reference ID (Khalti `pidx`) | `bZQLD9wRVWo4CdESSfuSsB` |
| `{{expires_at}}` | ISO timestamp when the payment link expires | `2026-11-29T12:30:00+05:45` |
| `{{fee}}` | Gateway transaction fee in major currency units | `0` |
| `{{app_name}}` | Calling application name | `AcmeStore` |
| `{{website_url}}` | Calling application website URL | `https://acmestore.example.com/` |
| `{{year}}` | Current 4-digit year (auto-populated if omitted) | `2026` |

### Template Rendering Behavior

- Whitespace inside braces is tolerated (`{{ customer_name }}` works the same as `{{customer_name}}`).
- Values inserted into HTML templates are HTML-escaped to prevent injection (subjects are not HTML-escaped).
- Missing optional values are replaced with an empty string `""`.
- Unrecognized placeholders (typos like `{{unknown_key}}`) are left intact to make debugging templates easier.
- Email delivery failures are logged and **never** cause an already-initiated payment to fail.

---

## 6. Testing in Khalti Sandbox

When `IS_PRODUCTION=false`, `PaymentService` uses `https://dev.khalti.com/api/v2/`.

### Khalti Sandbox Test Credentials

- **Test Khalti IDs**: `9800000000`, `9800000001`, `9800000002`, `9800000003`, `9800000004`, `9800000005`
- **MPIN**: `1111`
- **OTP**: `987654`

### Quick `curl` Examples

**Initiate Payment:**

```bash
curl -X POST http://localhost:7002/payment/initiate-payment \
  -H "Content-Type: application/json" \
  -d '{
    "paymentMethod": "khalti",
    "payload": {
      "payment": {
        "amount": 1000,
        "purchase_order_id": "ORDER-1001",
        "purchase_order_name": "Pro Plan",
        "return_url": "http://localhost:5173/payment/khalti/verify",
        "website_url": "http://localhost:5173/",
        "amount_breakdown": [
          { "label": "Subscription", "amount": 885 },
          { "label": "VAT", "amount": 115 }
        ]
      },
      "customer": {
        "name": "Test User",
        "email": "test@example.com",
        "phone": "9800000001"
      },
      "app": {
        "app_name": "AcmeStore"
      }
    }
  }'
```

**Verify Payment:**

```bash
curl -X POST http://localhost:7002/payment/verify-payment \
  -H "Content-Type: application/json" \
  -d '{
    "paymentId": "<pidx_from_initiate_or_callback>",
    "paymentMethod": "khalti"
  }'
```

---

## 7. Common Errors & Troubleshooting

| HTTP Status | Error Cause | Resolution |
| :---: | :--- | :--- |
| `400 Bad Request` | `payload.payment section is required` | Ensure your JSON body nests payment fields under `payload.payment`. |
| `400 Bad Request` | `Khalti amount must be at least Rs. 10 (1000 paisa)` | Send `payment.amount >= 10` (in NPR, not paisa). |
| `400 Bad Request` | `Sum of amount_breakdown (...) must equal payment.amount (...)` | Ensure the sum of all `amount_breakdown[].amount` values equals `payment.amount`. |
| `400 Bad Request` | Khalti `validation_error` (e.g., invalid `return_url`) | Pass full valid URLs with scheme (`http://` or `https://`). |
| `404 Not Found` | `Khalti payment not found for pidx: ...` | Verify you are passing the exact `pidx` returned by initiate/callback and matching sandbox vs prod environment. |
| `502 Bad Gateway` | Invalid Khalti secret key (`401`) or Khalti upstream error | Check `KHALTI_LIVE_SECRET_KEY` and `IS_PRODUCTION` in `.env`. |
