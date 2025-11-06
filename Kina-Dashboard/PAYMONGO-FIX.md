# PayMongo Payment Intent Fix

## Issue Fixed
The error `"attributes cannot be blank"` was caused by incorrect PayMongo API payload format.

## Changes Made

### 1. Payment Intent Creation
**Before (incorrect):**
```javascript
paymongo.paymentIntents.create({
  amount: amountInCents,
  currency: 'PHP',
  description: '...',
  metadata: {...}
});
```

**After (correct):**
```javascript
paymongo.paymentIntents.create({
  data: {
    attributes: {
      amount: amountInCents,
      currency: 'PHP',
      payment_method_allowed: ['gcash', 'grab_pay', 'card'],
      metadata: {...}
    }
  }
});
```

### 2. Payment Intent Attachment
**Before (incorrect):**
```javascript
paymongo.paymentIntents.attach(payment_intent_id, {
  payment_method: payment_method_id
});
```

**After (correct):**
```javascript
paymongo.paymentIntents.attach(payment_intent_id, {
  data: {
    attributes: {
      payment_method: payment_method_id
    }
  }
});
```

### 3. Response Handling
PayMongo responses are wrapped in a `data` property, so we now handle:
- `paymentIntent.data.id` or `paymentIntent.id`
- `paymentIntent.data.attributes.status` or `paymentIntent.status`

## Next Steps

1. **Restart your server:**
   ```powershell
   .\Kina-Dashboard\restart-server.bat
   ```

2. **Test payment flow:**
   - Create a booking
   - Click "Pay Now" link from email
   - Payment intent should now create successfully
   - Select payment method (GCash/GrabPay/Card)
   - Complete test payment

## What Was Wrong

The PayMongo npm package expects the API format to match PayMongo's REST API structure:
- All payloads must be wrapped in `data.attributes`
- This is different from some SDKs that unwrap automatically

The fix ensures all PayMongo API calls use the correct nested format.



