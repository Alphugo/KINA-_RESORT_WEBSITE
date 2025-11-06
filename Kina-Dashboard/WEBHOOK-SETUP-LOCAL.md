# Setting Up PayMongo Webhook for Local Testing (Without Domain)

Since you don't have a domain yet, you'll use **ngrok** to create a temporary public URL that forwards to your local server.

## Step 1: Download and Install ngrok

1. Go to https://ngrok.com
2. Sign up for a free account
3. Download ngrok for Windows
4. Extract the `ngrok.exe` file to a folder (e.g., `C:\ngrok\`)

## Step 2: Get Your ngrok Authtoken

1. After signing up, go to https://dashboard.ngrok.com/get-started/your-authtoken
2. Copy your authtoken
3. Open Command Prompt or PowerShell
4. Run:
   ```powershell
   ngrok config add-authtoken YOUR_TOKEN_HERE
   ```

## Step 3: Start Your Dashboard Server

Make sure your Kina Dashboard server is running:
```powershell
.\Kina-Dashboard\restart-server.bat
```

It should be running on: `http://localhost:3000`

## Step 4: Start ngrok Tunnel

Open a **new** PowerShell/Command Prompt window and run:
```powershell
ngrok http 3000
```

You'll see output like:
```
Forwarding    https://abc123xyz.ngrok-free.app -> http://localhost:3000
```

**Copy the HTTPS URL** (e.g., `https://abc123xyz.ngrok-free.app`)

⚠️ **Important:** Keep this window open! Closing it will stop the tunnel.

## Step 5: Configure PayMongo Webhook

1. Go to https://dashboard.paymongo.com → **Developers** → **Webhooks**
2. Click **Add Webhook**
3. Enter webhook URL:
   ```
   https://abc123xyz.ngrok-free.app/api/webhooks/paymongo
   ```
   (Replace `abc123xyz.ngrok-free.app` with your actual ngrok URL)
4. **Select event:** `payment_intent.succeeded`
5. Click **Create Webhook**
6. Copy the **Webhook Secret** (starts with `whsec_...`)

## Step 6: Add Webhook Secret to .env

Edit `Kina-Dashboard/.env` and add:
```env
PAYMONGO_WEBHOOK_SECRET=whsec_your_secret_here
```

## Step 7: Restart Your Server

```powershell
.\Kina-Dashboard\restart-server.bat
```

## Step 8: Test the Webhook

1. Create a test booking in your dashboard
2. Use the "Pay Now" link from the email
3. Complete a test payment
4. Check PayMongo Dashboard → **Webhooks** → Your webhook → **Events**
   - You should see webhook requests being received
   - Status should be "200 OK" if successful

## ⚠️ Important Notes

### ngrok Limitations (Free Plan):
- **Temporary URLs** - Your ngrok URL changes every time you restart ngrok (unless you pay for a static domain)
- **Keep ngrok running** - Must keep the ngrok window open while testing
- **Rate limits** - Free plan has rate limits, but fine for testing

### For Production Later:
When you're ready for production, you'll need:
1. A real domain name (e.g., `kinaresort.com`)
2. Deploy your server to a hosting service (Render, Railway, Heroku, etc.)
3. Update webhook URL to: `https://yourdomain.com/api/webhooks/paymongo`
4. Update `PUBLIC_BASE_URL` in `.env` to your production domain

## Alternative: Use ngrok Static Domain (Paid)

If you want a permanent ngrok URL:
1. Upgrade to ngrok paid plan
2. Reserve a static domain in ngrok dashboard
3. Use: `ngrok http 3000 --domain=your-reserved-domain.ngrok.app`
4. This URL won't change, so you can set it once in PayMongo

## Troubleshooting

### Webhook not receiving events?
- Make sure ngrok is still running
- Verify webhook URL in PayMongo matches your current ngrok URL
- Check server logs for errors
- Verify `PAYMONGO_WEBHOOK_SECRET` is set correctly

### ngrok URL changed?
- If you restart ngrok, the URL changes
- You'll need to update the webhook URL in PayMongo dashboard
- Or use a paid ngrok plan with static domain

### Webhook shows 404?
- Make sure your server is running on port 3000
- Verify the webhook endpoint is: `/api/webhooks/paymongo`
- Check ngrok is forwarding to correct port

## Quick Start Script

You can create a batch file to start both server and ngrok:

**`start-with-webhook.bat`**:
```batch
@echo off
echo Starting Kina Dashboard with ngrok tunnel...
echo.

REM Start server in background
start "Kina Dashboard Server" cmd /k "cd /d %~dp0 && .\restart-server.bat"

REM Wait for server to start
timeout /t 5 /nobreak >nul

REM Start ngrok (replace with your ngrok path)
start "ngrok Tunnel" cmd /k "C:\ngrok\ngrok.exe http 3000"

echo.
echo Server and ngrok started!
echo Copy the ngrok HTTPS URL and add it to PayMongo webhook settings.
pause
```

---

**That's it!** Your local server is now accessible for PayMongo webhooks via ngrok! 🚀

