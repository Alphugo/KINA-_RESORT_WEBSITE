/**
 * Payment Gateway Setup Verification Script
 * Run: node verify-payment-setup.js
 * 
 * This script checks if your payment gateway is properly configured
 */

require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY;

console.log('🔍 Verifying Payment Gateway Setup...\n');

// Check 1: PayMongo Keys
console.log('1️⃣ PayMongo Configuration:');
const hasSecretKey = Boolean(process.env.PAYMONGO_SECRET_KEY);
const hasPublicKey = Boolean(process.env.PAYMONGO_PUBLIC_KEY);
const hasWebhookSecret = Boolean(process.env.PAYMONGO_WEBHOOK_SECRET);

console.log(`   Secret Key: ${hasSecretKey ? '✅ Configured' : '❌ Missing'}`);
console.log(`   Public Key: ${hasPublicKey ? '✅ Configured' : '❌ Missing'}`);
console.log(`   Webhook Secret: ${hasWebhookSecret ? '✅ Configured' : '⚠️  Not set (needed for webhooks)'}`);

if (hasSecretKey && hasPublicKey) {
  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  const publicKey = process.env.PAYMONGO_PUBLIC_KEY;
  const isTest = secretKey.startsWith('sk_test_') && publicKey.startsWith('pk_test_');
  const isLive = secretKey.startsWith('sk_live_') && publicKey.startsWith('pk_live_');
  
  if (isTest) {
    console.log('   Mode: ✅ Test Mode (safe for development)');
  } else if (isLive) {
    console.log('   Mode: ⚠️  LIVE Mode (production - real payments!)');
  } else {
    console.log('   Mode: ⚠️  Unknown key format');
  }
}

console.log('');

// Check 2: Database Payment Fields
console.log('2️⃣ Database Payment Fields:');
if (supabaseUrl && supabaseServiceRoleKey) {
  const supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    },
    db: {
      schema: 'kina_v2'
    }
  });

  (async () => {
    try {
      // Try to query bookings with payment fields
      const { data: sampleBooking, error } = await supabase
        .from('bookings')
        .select('payment_status, payment_method, payment_transaction_id')
        .limit(1);
      
      if (error) {
        if (error.message?.includes('column') || error.message?.includes('payment_status')) {
          console.log('   Payment fields: ❌ Missing - Run migration-add-payment-fields.sql');
        } else {
          console.log(`   Database check: ⚠️  Error - ${error.message}`);
        }
      } else {
        console.log('   Payment fields: ✅ Present in database');
      }

      // Check payments table
      const { data: payments, error: paymentsError } = await supabase
        .from('payments')
        .select('id')
        .limit(1);
      
      if (paymentsError) {
        if (paymentsError.message?.includes('relation') || paymentsError.message?.includes('does not exist')) {
          console.log('   Payments table: ❌ Missing - Run migration-add-payment-fields.sql');
        } else {
          console.log(`   Payments table: ⚠️  Error - ${paymentsError.message}`);
        }
      } else {
        console.log('   Payments table: ✅ Exists');
      }
    } catch (error) {
      console.log(`   Database check: ⚠️  ${error.message}`);
    }

    console.log('');
    console.log('3️⃣ Public Base URL:');
    const publicUrl = process.env.PUBLIC_BASE_URL || 'Not set';
    console.log(`   ${publicUrl}`);
    if (publicUrl === 'http://localhost:3000') {
      console.log('   Status: ✅ Local development');
    } else if (publicUrl.startsWith('https://')) {
      console.log('   Status: ✅ Production URL');
    } else {
      console.log('   Status: ⚠️  Should be your production domain for webhooks');
    }

    console.log('');
    console.log('📊 Summary:');
    const allGood = hasSecretKey && hasPublicKey;
    if (allGood) {
      console.log('   ✅ PayMongo is configured!');
      console.log('   ⚠️  Next steps:');
      console.log('      1. Run migration-add-payment-fields.sql in Supabase');
      console.log('      2. Set up webhook (use ngrok for local testing)');
      console.log('      3. Test payment flow');
    } else {
      console.log('   ❌ PayMongo needs configuration');
      console.log('      Add PAYMONGO_SECRET_KEY and PAYMONGO_PUBLIC_KEY to .env');
    }
    
    console.log('');
    console.log('📚 See PAYMENT-IMPLEMENTATION-CHECKLIST.md for detailed steps');
  })().catch(err => {
    console.error('Verification error:', err);
  });
} else {
  console.log('   ⚠️  Cannot check database - Supabase credentials missing');
}

