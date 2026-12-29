# Dodo Payments Integration Guide

This guide explains how calling applications (such as **NepalHRMS**) integrate with **PaymentService** to initiate and verify **Dodo Payments** checkout sessions, including the structured request payload, product mapping rules, and email template keywords.

---

## 1. Architecture & End-to-End Flow

Consuming applications never talk to Dodo Payments directly and never store `DODO_PAYMENT_API_KEY`. All communication goes through `PaymentService`.

```mermaid
sequenceDiagram
    participant User as Customer Browser
    participant App as Calling App (e.g., NepalHRMS)
    participant PS as PaymentService
    participant Dodo as Dodo Payments API
    participant Email as EmailService (Resend)

    User->>App: Click "Pay with Dodo"
    App->>PS: POST /payment/initiate-payment (paymentMethod: "dodo")
    PS->>Dodo: POST /checkouts (product_cart, customer, return_url, metadata)
    Dodo-->>PS: { session_id, checkout_url }
    opt app.email_template_html_string & customer.email provided
        PS->>Email: Render {{keywords}} & send email
    end
    PS-->>App: { transactionId, provider, providerRef (cks_...), paymentUrl }
    App-->>User: Redirect to paymentUrl
    User->>Dodo: Complete payment on Dodo checkout
    Dodo-->>User: Redirect to return_url?payment_id=pay_...&status=succeeded
    User->>App: Hit return_url callback page
    App->>PS: POST /payment/verify-payment { paymentId: "pay_..." or "cks_...", paymentMethod: "dodo" }
    PS->>Dodo: GET /payments/{id} (or GET /checkouts/{id})
    Dodo-->>PS: { payment_id, status, total_amount, settlement_amount, refund_status }
    PS-->>App: Normalized VerifyPaymentResult
    App-->>User: Show confirmation / activate subscription
```

---

## 2. Environment Configuration (`PaymentService`)

Configure the following variables in `PaymentService/.env`:

| Variable | Required | Description | Example |
| :--- | :---: | :--- | :--- |
| `IS_PRODUCTION` | Yes | `"true"` uses live Dodo API; `"false"` uses test mode API | `false` |
| `DODO_PAYMENT_API_KEY` | Yes | Dodo API key (`dodo_test_...` for test mode, `dodo_live_...` for live) | `dodo_test_xxxxxxxxx` |
| `DODO_PAYMENT_DEV_URL` | No | Optional override for test base URL (defaults to `https://test.dodopayments.com`) | `https://test.dodopayments.com` |
| `DODO_PAYMENT_PROD_URL` | No | Optional override for live base URL (defaults to `https://live.dodopayments.com`) | `https://live.dodopayments.com` |
| `RESEND_API_KEY` | No | Resend API key for templated emails | `re_xxxxxxxxx` |
| `MAIL_FROM` | No | Verified sender email address | `payments@yourdomain.com` |

> **Database Migration**: Before accepting Dodo payments, run `npm run db:migrate` to apply `migrations/007_alter_payment_provider_add_dodo.sql`, which adds `'dodo'` to `payment.payment_provider`.

> **Swagger UI**: When running locally, interactive API docs are available at `http://localhost:3000/swagger` (or your configured `PORT`).

---

## 3. Initiate Payment (`POST /payment/initiate-payment`)

### Payload Structure

The request body contains `paymentMethod: "dodo"` and a structured `payload` divided into three sections:

1. **`payload.payment`** *(required)* — Amount, currency, order identifiers, optional `return_url` / `success_url`, and **required** `product_details`.
2. **`payload.customer`** *(optional)* — Customer contact information (`name`, `email`, `phone`).
3. **`payload.app`** *(required)* — Calling application details (`app_name`, optional `email_subject`, `email_template_html_string`, `metadata`).

> **Products-First Rule**: Dodo Payments requires a valid Dodo product ID (`pdt_...`) created in your Dodo dashboard (Test Mode vs Live Mode). Pass it in `payment.product_details[].identity`.

> **Custom Amount (Pay-What-You-Want) Rule**: By default, `PaymentService` does **not** send `amount` in Dodo's `product_cart` because Dodo rejects `amount` for fixed-price products. For **Pay-What-You-Want (PWYW)** products, set `app.metadata.use_custom_amount: true` and `PaymentService` will send `unit_price * 100` (in smallest currency unit) as `product_cart[].amount`.

### Request Body Example (Standard Fixed-Price Product)

```json
{
  "paymentMethod": "dodo",
  "payload": {
    "payment": {
      "amount": 10,
      "currency": "USD",
      "purchase_order_id": "ORDER-DODO-001",
      "purchase_order_name": "Pro Plan (Monthly)",
      "return_url": "http://localhost:5173/payment/dodo/verify",
      "product_details": [
        {
          "identity": "pdt_YOUR_PRODUCT_ID",
          "name": "Pro Plan",
          "total_price": 10,
          "quantity": 1,
          "unit_price": 10
        }
      ]
    },
    "customer": {
      "name": "John Doe",
      "email": "john.doe@example.com"
    },
    "app": {
      "app_name": "NepalHRMS",
      "email_subject": "Complete Your Payment for {{purchase_order_name}} - {{app_name}}",
      "email_template_html_string": "<div><h2>Hello {{customer_name}},</h2><p>Your payment of <strong>{{currency}} {{amount}}</strong> for <strong>{{purchase_order_name}}</strong> is ready.</p><p><a href=\"{{payment_url}}\">Click here to pay now</a></p><p>&copy; {{year}} {{app_name}}</p></div>",
      "metadata": {
        "tenant_id": "tenant-001",
        "subscription_id": "sub-123",
        "idempotency_key": "ORDER-DODO-001"
      }
    }
  }
}
```

### Request Body Example (Pay-What-You-Want Product)

```json
{
  "paymentMethod": "dodo",
  "payload": {
    "payment": {
      "amount": 12.5,
      "currency": "USD",
      "purchase_order_id": "ORDER-DODO-002",
      "purchase_order_name": "Custom Support",
      "return_url": "http://localhost:5173/payment/dodo/verify",
      "product_details": [
        {
          "identity": "pdt_YOUR_PWYW_PRODUCT_ID",
          "name": "Custom Support",
          "total_price": 12.5,
          "quantity": 1,
          "unit_price": 12.5
        }
      ]
    },
    "customer": {
      "name": "John Doe",
      "email": "john.doe@example.com"
    },
    "app": {
      "app_name": "NepalHRMS",
      "metadata": {
        "use_custom_amount": true
      }
    }
  }
}
```

### Field Reference

#### `payload.payment`

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `amount` | `number` | Yes | Positive total payable amount recorded in `PaymentService`. |
| `currency` | `string` | No | Three-letter ISO code (e.g., `"USD"`, `"EUR"`). Forwarded as Dodo `billing_currency` (uppercased) when supplied. |
| `purchase_order_id` | `string` | Yes | Unique order/invoice ID from your app (forwarded in Dodo `metadata`). |
| `purchase_order_name` | `string` | Yes | Product or plan display name (forwarded in Dodo `metadata`). |
| `return_url` | `string` | No | URL where Dodo redirects after checkout (falls back to `success_url` if omitted). |
| `success_url` | `string` | No | Used as fallback for Dodo `return_url` when `return_url` is not set. |
| `product_details` | `Array<{ identity, name, total_price, quantity, unit_price }>` | **Yes** | Required for Dodo. `identity` must be a valid Dodo `product_id` (`pdt_...`); `quantity` must be a positive integer. |

#### `payload.customer`

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `name` | `string` | No | Customer full name (mapped to Dodo `customer.name`). |
| `email` | `string` | No | Customer email (mapped to Dodo `customer.email` and used for templated email). |
| `phone` | `string` | No | Customer phone number (mapped to Dodo `customer.phone_number`). **Must be a valid E.164 number** — Dodo strictly rejects fictional/invalid numbers; omit if unsure. |

#### `payload.app`

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `app_name` | `string` | Yes | Name of the calling application (e.g., `"NepalHRMS"`). |
| `email_subject` | `string` | No | Email subject template (supports `{{keyword}}` placeholders). |
| `email_template_html_string` | `string` | No | Custom HTML email template owned by the calling app. |
| `metadata.idempotency_key` | `string` | No | Optional deduplication key stored in `payment.tbl_transactions`. |
| `metadata.use_custom_amount` | `boolean` | No | Set to `true` only for Dodo Pay-What-You-Want products to pass `unit_price * 100` as `product_cart[].amount`. |

### Success Response (`201 Created`)

```json
{
  "transactionId": "550e8400-e29b-41d4-a716-446655440000",
  "provider": "dodo",
  "providerRef": "cks_Gi6KGJ2zFJo9rq9Ukifwa",
  "paymentUrl": "https://test.checkout.dodopayments.com/session/cks_Gi6KGJ2zFJo9rq9Ukifwa",
  "rawResponse": {
    "session_id": "cks_Gi6KGJ2zFJo9rq9Ukifwa",
    "checkout_url": "https://test.checkout.dodopayments.com/session/cks_Gi6KGJ2zFJo9rq9Ukifwa"
  }
}
```

> **Next Step for Calling App**: Store `transactionId` and `providerRef` (`cks_...`) against your order/subscription, then redirect the user's browser to `paymentUrl`.

---

## 4. Handling the Dodo Callback & Verifying Payment (`POST /payment/verify-payment`)

After the user completes or cancels checkout, Dodo redirects to your `return_url` with query parameters such as:

```text
http://localhost:5173/payment/dodo/verify?payment_id=pay_abc123&status=succeeded
```

> **Security Rule**: Never trust the `status` query parameter from the browser redirect alone. Always verify server-to-server by calling `POST /payment/verify-payment`.

`DodoProvider.verifyPayment()` supports **both** Dodo ID types:
- **Checkout session ID (`cks_...`)**: Calls `GET /checkouts/{id}`. If a `payment_id` exists on the session, it automatically fetches `GET /payments/{payment_id}` to enrich the response with exact `amount`, `fee`, and `refunded` status.
- **Payment ID (`pay_...`)**: Calls `GET /payments/{id}` directly.

### Request Body

```json
{
  "paymentId": "cks_Gi6KGJ2zFJo9rq9Ukifwa",
  "paymentMethod": "dodo"
}
```

*(or pass `"paymentId": "pay_abc123"` directly)*

### Success Response (`201 Created`)

```json
{
  "provider": "dodo",
  "providerRef": "cks_Gi6KGJ2zFJo9rq9Ukifwa",
  "transactionId": "pay_abc123",
  "status": "COMPLETED",
  "amount": 10,
  "fee": 0.5,
  "refunded": false,
  "rawResponse": {
    "payment_id": "pay_abc123",
    "status": "succeeded",
    "total_amount": 1000,
    "settlement_amount": 950,
    "refund_status": null
  }
}
```

> Note: `amount` and `fee` are converted back to major currency units (`total_amount / 100`). `fee` is calculated as `(total_amount - settlement_amount) / 100` when both fields are present.

### Dodo Status Mapping

| Dodo Payment Status | Normalized `PaymentStatus` | Action in Calling App |
| :--- | :--- | :--- |
| `succeeded` | `COMPLETED` | Mark order/subscription as paid and activate service |
| `processing`, `requires_customer_action`, `requires_merchant_action`, `requires_payment_method`, `requires_confirmation`, `requires_capture`, `partially_captured`, `partially_captured_and_capturable` | `PENDING` | Keep order pending; retry verification later |
| `cancelled` | `CANCELED` | Mark payment canceled; allow user to retry |
| `refund_status: "full"` | `REFUNDED` | Reflect full refund status on the order |
| `failed` / any other status | `FAILED` | Mark payment failed |

> For `refund_status: "partial"`, `refunded` is `true` while `status` remains mapped from the payment's `status`.

---

## 5. Email Templates & Available Keywords

Email templating works identically to Khalti. Fetch the live list of supported keywords from:

```http
GET /payment/email-keywords
```

See [khalti-implementation-guide.md](./khalti-implementation-guide.md#5-email-templates--available-keywords) for the full keyword reference table and escaping rules.

---

## 6. Testing in Dodo Test Mode

When `IS_PRODUCTION=false`, `PaymentService` uses `https://test.dodopayments.com`.

### Quick `curl` Examples

**Initiate Payment:**

```bash
curl -X POST http://localhost:3000/payment/initiate-payment \
  -H "Content-Type: application/json" \
  -d '{
    "paymentMethod": "dodo",
    "payload": {
      "payment": {
        "amount": 10,
        "currency": "USD",
        "purchase_order_id": "ORDER-DODO-001",
        "purchase_order_name": "Pro Plan",
        "return_url": "http://localhost:5173/payment/dodo/verify",
        "product_details": [
          {
            "identity": "pdt_YOUR_PRODUCT_ID",
            "name": "Pro Plan",
            "total_price": 10,
            "quantity": 1,
            "unit_price": 10
          }
        ]
      },
      "customer": {
        "name": "John Doe",
        "email": "john.doe@example.com"
      },
      "app": {
        "app_name": "NepalHRMS"
      }
    }
  }'
```

**Verify Payment:**

```bash
curl -X POST http://localhost:3000/payment/verify-payment \
  -H "Content-Type: application/json" \
  -d '{
    "paymentId": "<session_id_or_pay_id>",
    "paymentMethod": "dodo"
  }'
```

---

## 7. Common Errors & Troubleshooting

| HTTP Status | Error Cause | Resolution |
| :---: | :--- | :--- |
| `400 Bad Request` | `payment.product_details with Dodo product_id in identity is required for Dodo Payments` | Pass at least one item in `payload.payment.product_details` with a valid Dodo `pdt_...` ID in `identity`. |
| `400 Bad Request` | `customer.phone_number: is invalid (Invalid Phone number)` | Omit `customer.phone` or pass a valid real-format E.164 phone number (e.g., `+97798XXXXXXXX`). Fictional `555` numbers are rejected. |
| `400 Bad Request` | `Product pdt_... does not exist` | Ensure the product ID exists in the **same mode** (Test vs Live) as your `DODO_PAYMENT_API_KEY` and `IS_PRODUCTION` flag. |
| `400 Bad Request` | Invalid `amount` on a fixed-price product | Remove `app.metadata.use_custom_amount: true` unless the Dodo product has Pay-What-You-Want enabled. |
| `400 Bad Request` | Unsupported `billing_currency` (e.g., `NPR`) | Use `"USD"` or omit `payment.currency` so Dodo uses the product's configured currency. |
| `404 Not Found` | `Dodo checkout session/payment not found for id: ...` | Confirm the exact `cks_...` or `pay_...` ID and matching test/live environment. |
| `502 Bad Gateway` | Invalid `DODO_PAYMENT_API_KEY` (`401`) or Dodo upstream error | Check `DODO_PAYMENT_API_KEY` and `IS_PRODUCTION` in `.env`. |

---

## 8. Not Implemented Yet (Future Enhancements)

- **Webhooks**: There is currently no Dodo webhook receiver/signature verification endpoint for async payment updates when a user closes the browser before returning to `return_url`.
- **Refunds**: `DodoProvider.refundPayment()` is currently a stub (same as Khalti).
