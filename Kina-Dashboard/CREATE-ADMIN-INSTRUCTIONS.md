# Create Admin Account - Quick Guide

## Problem
Your admin account (`admin@kinaresort.com`) exists but has no password hash, so you cannot login.

## Solution: Use the Create Admin Script

I've created a script that will automatically create or update an admin account with a proper password hash.

### Method 1: Use the Script (Recommended - Easiest)

1. Make sure you're in the `Kina-Dashboard` directory:
   ```powershell
   cd Kina-Dashboard
   ```

2. Run the create-admin script:
   ```powershell
   node create-admin.js
   ```

   This will create/update `admin@kinaresort.com` with password `admin123`

3. Or specify your own credentials:
   ```powershell
   node create-admin.js your-email@example.com your-password "Your Full Name"
   ```

   Example:
   ```powershell
   node create-admin.js admin@kinaresort.com MySecurePassword123 "Admin User"
   ```

### Method 2: Update Existing Admin Password

If you want to update the existing `admin@kinaresort.com` account:

```powershell
cd Kina-Dashboard
node create-admin.js admin@kinaresort.com your-new-password
```

The script will:
- Check if the user exists
- Update the password hash
- Set role to 'admin'
- Ensure account is active

### Method 3: Via Supabase Dashboard (Manual)

1. Generate a password hash:
   ```powershell
   cd Kina-Dashboard
   node -e "const bcrypt = require('bcryptjs'); bcrypt.hash('your-password', 10).then(hash => console.log(hash));"
   ```

2. Copy the generated hash (starts with `$2a$10$...`)

3. Go to Supabase Dashboard → Table Editor → `users` table

4. Find `admin@kinaresort.com` (ID: `7730a41c-df0f-4fce-b7f2-7e3f2e89a658`)

5. Edit the row:
   - Set `password` field to the hash you copied
   - Set `role` to `admin`
   - Set `is_active` to `true`
   - Save

### Method 4: Via SQL (Quick)

1. Generate password hash (use the script or online tool):
   ```powershell
   cd Kina-Dashboard
   node -e "const bcrypt = require('bcryptjs'); bcrypt.hash('admin123', 10).then(hash => console.log(hash));"
   ```

2. Go to Supabase Dashboard → SQL Editor

3. Run this SQL (replace `YOUR_HASH_HERE` with the hash from step 1):
   ```sql
   UPDATE users 
   SET password = 'YOUR_HASH_HERE',
       role = 'admin',
       is_active = true
   WHERE email = 'admin@kinaresort.com';
   ```

## After Creating/Updating Admin

1. Restart the Dashboard server if it's running
2. Go to http://localhost:3000
3. Login with:
   - Email: `admin@kinaresort.com` (or the email you used)
   - Password: `admin123` (or the password you set)
   - User Type: `Admin`

## Default Credentials (if using script without arguments)

- **Email:** `admin@kinaresort.com`
- **Password:** `admin123`
- **Role:** `admin`

⚠️ **Security Note:** Change the default password immediately after first login!

## Troubleshooting

### "Cannot find module 'bcryptjs'"
Run: `npm install` in the Kina-Dashboard directory

### "SUPABASE_URL not set"
Make sure your `.env` file in `Kina-Dashboard` has valid Supabase credentials

### Still can't login after creating account
- Check the console logs for error messages
- Verify the password hash was saved in Supabase
- Try creating a new account with a different email
- Clear browser cookies and try again



