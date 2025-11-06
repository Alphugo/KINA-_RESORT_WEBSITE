/**
 * Quick test script to check if packages API is working
 * Run: node test-packages-api.js
 */

require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env file');
  process.exit(1);
}

// Test kina_v2 schema
const supabaseKina = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  },
  db: {
    schema: 'kina_v2'
  }
});

// Test public schema
const supabasePublic = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
});

async function testPackages() {
  console.log('Testing packages API...\n');
  
  // Test kina_v2 schema
  console.log('1. Testing kina_v2.packages...');
  const { data: kinaPackages, error: kinaError } = await supabaseKina
    .from('packages')
    .select('*')
    .order('created_at', { ascending: true });
  
  if (kinaError) {
    console.log('   ❌ Error:', kinaError.message);
  } else {
    console.log(`   ✅ Found ${kinaPackages?.length || 0} packages in kina_v2 schema`);
    if (kinaPackages && kinaPackages.length > 0) {
      console.log('   Sample package:', {
        id: kinaPackages[0].id,
        title: kinaPackages[0].title,
        category: kinaPackages[0].category,
        image_url: kinaPackages[0].image_url
      });
    }
  }
  
  // Test public schema
  console.log('\n2. Testing public.packages...');
  const { data: publicPackages, error: publicError } = await supabasePublic
    .from('packages')
    .select('*')
    .order('created_at', { ascending: true });
  
  if (publicError) {
    console.log('   ❌ Error:', publicError.message);
  } else {
    console.log(`   ✅ Found ${publicPackages?.length || 0} packages in public schema`);
    if (publicPackages && publicPackages.length > 0) {
      console.log('   Sample package:', {
        id: publicPackages[0].id,
        title: publicPackages[0].title,
        category: publicPackages[0].category,
        image_url: publicPackages[0].image_url
      });
    }
  }
  
  console.log('\n📊 Summary:');
  const totalKina = kinaPackages?.length || 0;
  const totalPublic = publicPackages?.length || 0;
  console.log(`   kina_v2 schema: ${totalKina} packages`);
  console.log(`   public schema: ${totalPublic} packages`);
  
  if (totalKina === 0 && totalPublic === 0) {
    console.log('\n⚠️  WARNING: No packages found in either schema!');
    console.log('   You may need to insert packages into the database.');
  } else {
    const schema = totalKina > 0 ? 'kina_v2' : 'public';
    console.log(`\n✅ Packages are in the ${schema} schema`);
  }
}

testPackages()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });

