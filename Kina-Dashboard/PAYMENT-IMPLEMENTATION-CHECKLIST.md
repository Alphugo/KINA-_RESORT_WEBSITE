
# 💳 Payment Gateway Implementation Checklist

## ✅ Current Status

**Good News:** Your payment gateway is **90% complete**! Here's what's already done:

- ✅ PayMongo SDK installed
- ✅ Payment routes implemented in `server.js`
- ✅ Payment page (`/pay/:id`) ready
- ✅ Webhook handler implemented
- ✅ PayMongo API keys in `.env`
- ✅ Payment success page created

## 📋 What You Need to Do

### Step 1: Run Database Migration (Required)

**Why:** Add payment tracking columns to your bookings table.

**How:**
1. Open **Supabase Dashboard** → **SQL Editor**
2. Copy entire contents of `migration-add-payment-fields.sql`
3. Paste and click **Run**
4. Verify success message

**What it adds:**
- Payment status, method, transaction ID
- Payment gateway, date, amount fields
- `payments` table for transaction history

---

### Step 2: Set Up Webhook (Required for Payment Confirmations)

**Why:** Webhooks confirm payments even if user closes browser.

**For Local Testing (Using ngrok):**

1. **Download ngrok:**
   - Go to https://ngrok.com
   - Sign up (free account)
   - Download for Windows
   - Extract `ngrok.exe` to a folder

2. **Get authtoken:**
   - Dashboard → https://dashboard.ngrok.com/get-started/your-authtoken
   - Run: `ngrok config add-authtoken YOUR_TOKEN`

3. **Start ngrok:**
   ```powershell
   ngrok http 3000
   ```
   Copy the HTTPS URL (e.g., `https://abc123.ngrok-free.app`)

4. **Configure PayMongo Webhook:**
   - Go to https://dashboard.paymongo.com → **Developers** → **Webhooks**
   - Click **Add Webhook**
   - URL: `https://your-ngrok-url.ngrok-free.app/api/webhooks/paymongo`
   - Event: `payment_intent.succeeded` or `payment.paid`
   - Copy webhook secret (starts with `whsec_`)

5. **Update `.env`:**
   ```env
   PAYMONGO_WEBHOOK_SECRET=whsec_your_secret_here
   ```

**For Production:**
- Use your real domain: `https://yourdomain.com/api/webhooks/paymongo`
- Update `PUBLIC_BASE_URL` in `.env`

**See:** `WEBHOOK-SETUP-LOCAL.md` for detailed instructions

---

### Step 3: Test Payment Flow

1. **Start your server:**
   ```powershell
   cd Kina-Dashboard
   node server.js
   ```

2. **Create a test booking** in admin dashboard

3. **Check email** - You'll receive receipt with "Pay Now" link

4. **Click "Pay Now"** - Should show:
   - GCash option
   - GrabPay option
   - Credit/Debit Card option

5. **Complete test payment** using PayMongo test mode

6. **Verify:**
   - ✅ Payment confirmation email received
   - ✅ Booking status = "confirmed"
   - ✅ Payment record in database

---

## 🎯 Quick Start Commands

```powershell
# 1. Run database migration (in Supabase SQL Editor)
# Copy: migration-add-payment-fields.sql

# 2. Start server
cd Kina-Dashboard
node server.js

# 3. In another terminal, start ngrok (for webhooks)
ngrok http 3000

# 4. Copy ngrok URL and add to PayMongo webhook settings
```

---

## 📊 Payment Flow Overview

```
Booking Created
    ↓
Email with "Pay Now" Link
    ↓
User Clicks Link → /pay/:id
    ↓
PayMongo Payment Page
    ↓
User Selects: GCash / GrabPay / Card
    ↓
PayMongo Processes Payment
    ↓
Webhook Confirms Payment
    ↓
Database Updated:
  - payment_status = 'paid'
  - booking status = 'confirmed'
    ↓
Confirmation Email Sent
```

---

## 🔧 Configuration Files

**Already Configured:**
- ✅ `.env` - PayMongo keys present
- ✅ `server.js` - Payment routes implemented
- ✅ Migration SQL ready

**Need to Configure:**
- ⚠️ Database migration (run SQL)
- ⚠️ Webhook URL (PayMongo dashboard)

---

## 🧪 Testing

### Test Mode:
- Use PayMongo **test keys** (already in `.env`)
- No real money charged
- Test all payment methods

### Test Cards:
Check PayMongo documentation for test card numbers

---

## 🚀 Go Live (Production)

1. **Verify business** with PayMongo
2. **Get live keys** (starts with `sk_live_` and `pk_live_`)
3. **Update `.env`** with live keys
4. **Update `PUBLIC_BASE_URL`** to production domain
5. **Set production webhook** URL in PayMongo

---

## 📚 Documentation Files

- `PAYMENT-GATEWAY-IMPLEMENTATION-GUIDE.md` - Full guide
- `WEBHOOK-SETUP-LOCAL.md` - Webhook setup with ngrok
- `migration-add-payment-fields.sql` - Database migration
- `PAYMONGO-SETUP-COMPLETE.md` - Setup documentation

---

## ✅ Checklist

- [ ] Run database migration (`migration-add-payment-fields.sql`)
- [ ] Set up ngrok (for local webhook testing)
- [ ] Configure PayMongo webhook URL
- [ ] Add webhook secret to `.env`
- [ ] Test payment flow end-to-end
- [ ] Verify payment confirmation emails
- [ ] Check database for payment records

---

**Ready to implement?** Start with Step 1 (Database Migration)! 🎉

