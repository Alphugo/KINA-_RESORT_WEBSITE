/**
 * Create Admin Account Script
 * This script creates or updates an admin account with a hashed password
 * 
 * Usage:
 * node create-admin.js [email] [password] [fullName]
 * 
 * Example:
 * node create-admin.js admin@kinaresort.com admin123 "Admin User"
 */

const bcrypt = require('bcryptjs');
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  console.error('❌ Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env file');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  },
  db: {
    schema: 'kina_v2'
  }
});

async function createAdmin(email, password, fullName) {
  try {
    console.log(`\nCreating admin account: ${email}...`);
    
    // Hash password
    console.log('Hashing password...');
    const hashedPassword = await bcrypt.hash(password, 10);
    console.log('Password hashed successfully');
    
    // Check if user already exists
    console.log('Checking if user exists...');
    const { data: existingUser, error: checkError } = await supabase
      .from('users')
      .select('*')
      .eq('email', email)
      .single();
    
    if (existingUser) {
      console.log('User already exists. Updating password and role...');
      
      // Update existing user
      const { data: updatedUser, error: updateError } = await supabase
        .from('users')
        .update({
          password: hashedPassword,
          role: 'admin',
          is_active: true,
          full_name: fullName || existingUser.full_name || 'Admin User'
        })
        .eq('email', email)
        .select()
        .single();
      
      if (updateError) {
        console.error('❌ Error updating user:', updateError);
        return;
      }
      
      console.log('✅ Admin account updated successfully!');
      console.log(`   Email: ${updatedUser.email}`);
      console.log(`   Role: ${updatedUser.role}`);
      console.log(`   ID: ${updatedUser.id}`);
      
    } else {
      console.log('Creating new admin account...');
      
      // Create new user
      const { data: newUser, error: createError } = await supabase
        .from('users')
        .insert({
          email: email,
          password: hashedPassword,
          role: 'admin',
          full_name: fullName || 'Admin User',
          first_name: (fullName || 'Admin').split(' ')[0],
          last_name: (fullName || 'User').split(' ').slice(1).join(' ') || 'User',
          is_active: true,
          created_at: new Date().toISOString()
        })
        .select()
        .single();
      
      if (createError) {
        console.error('❌ Error creating user:', createError);
        return;
      }
      
      console.log('✅ Admin account created successfully!');
      console.log(`   Email: ${newUser.email}`);
      console.log(`   Role: ${newUser.role}`);
      console.log(`   ID: ${newUser.id}`);
    }
    
    console.log(`\n📝 Login credentials:`);
    console.log(`   Email: ${email}`);
    console.log(`   Password: ${password}`);
    console.log(`\n⚠️  Keep these credentials safe!`);
    console.log(`\nYou can now login at: http://localhost:3000`);
    
  } catch (error) {
    console.error('❌ Unexpected error:', error);
  }
}

// Get command line arguments
const email = process.argv[2] || 'admin@kinaresort.com';
const password = process.argv[3] || 'admin123';
const fullName = process.argv[4] || 'Admin User';

// Validate email
if (!email.includes('@')) {
  console.error('❌ Error: Invalid email address');
  process.exit(1);
}

// Validate password
if (password.length < 6) {
  console.error('❌ Error: Password must be at least 6 characters');
  process.exit(1);
}

console.log('================================================');
console.log('Kina Resort - Create Admin Account');
console.log('================================================');
console.log(`Email: ${email}`);
console.log(`Password: ${'*'.repeat(password.length)}`);
console.log(`Full Name: ${fullName}`);
console.log('================================================');

createAdmin(email, password, fullName)
  .then(() => {
    console.log('\n✅ Done!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\n❌ Failed:', error);
    process.exit(1);
  });



