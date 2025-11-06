# Quick Configuration Guide

## Required: Update .env File with Your Supabase Credentials

The server is failing because the `.env` file has placeholder values. You need to replace them with your actual Supabase credentials.

### Step 1: Get Your Supabase Credentials

1. Go to https://app.supabase.com
2. Select your project (or create a new one)
3. Go to **Settings** → **API**
4. Copy these values:

### Step 2: Update Kina-Dashboard/.env

Open `Kina-Dashboard/.env` and replace these lines:

```env
# Replace this line with your actual Supabase URL:
SUPABASE_URL=https://your-project-id.supabase.co

# Replace this line with your actual Service Role Key:
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xxxxx...

# Generate a random session secret:
SESSION_SECRET=any-random-string-here-at-least-32-characters
```

**Example of what it should look like:**
```env
SUPABASE_URL=https://abcdefghijklmnop.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFiY2RlZmdoaWprbG1ub3AiLCJyb2xlIjoic2VydmljZV9yb2xlIiwiaWF0IjoxNjE2MjM5MDIyLCJleHAiOjE5MzE4MTUwMjJ9.xxxxxxxxxxxxx
SESSION_SECRET=MySuperSecretSessionKey12345678901234567890
```

### Step 3: Generate a Session Secret

Use PowerShell to generate a random secret:
```powershell
-join ((48..57) + (65..90) + (97..122) | Get-Random -Count 32 | ForEach-Object {[char]$_})
```

Or just use any long random string (at least 32 characters).

### Step 4: Restart the Server

After updating `.env`, restart the server:
```powershell
.\restart-server.ps1
```

## Troubleshooting

### Error: "Invalid supabaseUrl: Must be a valid HTTP or HTTPS URL"

**Solution:** Make sure `SUPABASE_URL` in `.env` is a valid URL starting with `https://`

### Error: "Invalid API key"

**Solution:** Make sure `SUPABASE_SERVICE_ROLE_KEY` is the complete key from Supabase (starts with `eyJ...`)

### Still having issues?

1. Check that your `.env` file is in the `Kina-Dashboard` folder
2. Make sure there are no extra spaces around the `=` signs
3. Don't use quotes around the values (unless the value itself contains spaces)
4. Restart the server after making changes



