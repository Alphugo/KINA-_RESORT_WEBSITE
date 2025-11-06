# 💳 Payment Gateway Implementation Guide

## Current Status ✅

Your payment gateway is **partially implemented**. Here's what's already done:

### ✅ Already Implemented:
1. **PayMongo SDK** - Installed and configured
2. **Payment Page** (`/pay/:id`) - Guest-facing payment page
3. **Payment Routes** - API endpoints for payment processing
4. **Webhook Handler** - For async payment confirmations
5. **Payment Success Page** - Confirmation page after payment
6. **Environment Variables** - PayMongo keys already in `.env`

### ⚠️ Needs Completion:
1. **Database Migration** - Run SQL to add payment fields
2. **Webhook Setup** - Configure PayMongo webhook URL
3. **Testing** - Test the payment flow end-to-end

---

## Step 1: Run Database Migration

The database needs payment tracking fields. Run this SQL in your Supabase SQL Editor:

**File:** `migration-add-payment-fields.sql`

This adds:
- `payment_status` - unpaid, pending, paid, failed, refunded
- `payment_method` - gcash, card, bank, etc.
- `payment_transaction_id` - Gateway transaction ID
- `payment_gateway` - paymongo
- `payment_date` - When payment was completed
- `payment_amount` - Amount paid
- `payments` table - Transaction history

### How to Run:
1. Open **Supabase Dashboard** → **SQL Editor**
2. Copy contents of `migration-add-payment-fields.sql`
3. Paste and click **Run**
4. Verify success message

---

## Step 2: Verify PayMongo Configuration

Your `.env` file already has PayMongo keys:
```env
PAYMONGO_SECRET_KEY=sk_test_xxxxxxxxxxxxxxxxxxxxx
PAYMONGO_PUBLIC_KEY=pk_test_xxxxxxxxxxxxxxxxxxxxx
PAYMONGO_WEBHOOK_SECRET=whsk_xxxxxxxxxxxxxxxxxxxxx
```

**Note:** Replace the `x` values with your actual test keys from PayMongo dashboard.

✅ These are test keys - perfect for development!

### To Get Production Keys:
1. Sign up at https://paymongo.com
2. Complete business verification
3. Go to **Developers** → **API Keys**
4. Copy **Live** keys (starts with `sk_live_` and `pk_live_`)
5. Replace test keys in `.env`

---

## Step 3: Set Up Webhook (Important!)

Webhooks ensure payments are confirmed even if the user closes the browser.

### For Local Development (Using ngrok):

1. **Install ngrok:**
   - Download from https://ngrok.com
   - Extract to a folder (e.g., `C:\ngrok\`)
   - Get authtoken from dashboard

2. **Start ngrok tunnel:**
   ```powershell
   ngrok http 3000
   ```
   Copy the HTTPS URL (e.g., `https://abc123.ngrok-free.app`)

3. **Configure PayMongo Webhook:**
   - Go to https://dashboard.paymongo.com → **Developers** → **Webhooks**
   - Click **Add Webhook**
   - URL: `https://your-ngrok-url.ngrok-free.app/api/webhooks/paymongo`
   - Event: `payment_intent.succeeded`
   - Copy the webhook secret

4. **Update `.env`:**
   ```env
   PAYMONGO_WEBHOOK_SECRET=whsec_your_secret_here
   ```

### For Production:
- Use your real domain: `https://yourdomain.com/api/webhooks/paymongo`
- Update `PUBLIC_BASE_URL` in `.env` to your production domain

**See:** `WEBHOOK-SETUP-LOCAL.md` for detailed ngrok setup

---

## Step 4: Test the Payment Flow

### Test Flow:
1. **Create a test booking** in admin dashboard
2. **Check email** - You'll receive a receipt with "Pay Now" link
3. **Click "Pay Now"** - Opens payment page with:
   - GCash option
   - GrabPay option
   - Credit/Debit Card option
4. **Complete test payment** using PayMongo test mode
5. **Verify:**
   - Payment confirmation email received
   - Booking status updated to "confirmed"
   - Payment record in database

### Test Payment Methods:
- **GCash:** Use PayMongo's test flow
- **Cards:** Use test card numbers from PayMongo docs
- **GrabPay:** Use PayMongo's test flow

---

## How It Works

### Payment Flow Diagram:

```
1. Booking Created
   ↓
2. Email Receipt Sent (with "Pay Now" link)
   ↓
3. Guest Clicks "Pay Now" Link
   ↓
4. Payment Page Loads (/pay/:id)
   ↓
5. PayMongo Payment Intent Created
   ↓
6. Guest Selects Payment Method:
   - GCash
   - GrabPay  
   - Credit/Debit Card
   ↓
7. PayMongo Processes Payment
   ↓
8. Payment Success → Webhook Received
   ↓
9. Database Updated:
   - payment_status = 'paid'
   - booking status = 'confirmed'
   - Payment record created
   ↓
10. Confirmation Email Sent to Guest
```

---

## Payment Routes Available

### Guest-Facing:
- `GET /pay/:id` - Payment page with PayMongo checkout
- `POST /api/payments/paymongo/confirm` - Confirm payment
- `GET /payment-success` - Success page after payment

### Webhooks:
- `POST /api/webhooks/paymongo` - Receives payment confirmations from PayMongo

### Admin:
- `GET /api/payments/status` - Check if payment gateway is configured

---

## Payment Methods Supported

### PayMongo (Current):
- ✅ **GCash** - Most popular in Philippines
- ✅ **GrabPay** - Another popular e-wallet
- ✅ **Credit/Debit Cards** - Visa, Mastercard, etc.

---

## Troubleshooting

### "PayMongo not configured" message?
- ✅ Keys are already in `.env` - restart server
- Check keys are valid (test keys start with `sk_test_` and `pk_test_`)

### Payment page not loading?
- Check browser console for errors
- Verify PayMongo public key is correct
- Make sure `PUBLIC_BASE_URL` is set correctly

### Webhook not working?
- **Local:** Use ngrok (see `WEBHOOK-SETUP-LOCAL.md`)
- **Production:** Verify webhook URL is accessible
- Check webhook secret matches in `.env`
- Check PayMongo dashboard for webhook events

### Payment not confirming?
- Check server logs for errors
- Verify database migration was run
- Check webhook is receiving events in PayMongo dashboard
- Verify payment fields exist in bookings table

### Database errors?
- Run `migration-add-payment-fields.sql` in Supabase
- Check if columns exist: `payment_status`, `payment_method`, etc.

---

## Next Steps

1. ✅ **Run Database Migration** - `migration-add-payment-fields.sql`
2. ✅ **Set Up Webhook** - Use ngrok for local or real domain for production
3. ✅ **Test Payment Flow** - Create booking and complete test payment
4. ✅ **Go Live** - Switch to production PayMongo keys when ready

---

## Files Involved

- `server.js` - Payment routes and webhook handler
- `.env` - PayMongo API keys
- `migration-add-payment-fields.sql` - Database migration
- `WEBHOOK-SETUP-LOCAL.md` - Webhook setup guide
- `PAYMONGO-SETUP-COMPLETE.md` - Setup documentation

---

## Support

- **PayMongo Docs:** https://developers.paymongo.com
- **PayMongo Dashboard:** https://dashboard.paymongo.com
- **Test Cards:** Check PayMongo documentation for test card numbers

---

**You're almost there!** Just run the database migration and set up the webhook, and you'll have a fully functional payment gateway! 🎉

