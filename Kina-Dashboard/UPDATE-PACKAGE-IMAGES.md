# Update Package Images

This guide explains how to update the package images in your database.

## Images to Update

The following images have been copied to `public/assets/`:

1. **Standard Room**: `Room EDITED1.png`
2. **Open Cottage**: `YellowStoneEDITED3.png`
3. **Standard Cottage**: `cottage_1.JPG`
4. **Family Cottage**: `CottageEdited4.png`
5. **Function Hall**: `FUNCTION HALLWAY EDITED2.png`

## Method 1: Using SQL Script (Recommended)

1. Open your Supabase SQL Editor or database client
2. Run the SQL script: `update-package-images.sql`
3. This will update all package images at once

## Method 2: Using Node.js Script

1. Make sure you have Node.js installed
2. Ensure your `.env` file has `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set
3. Run:
   ```bash
   node update-package-images.js
   ```

## Method 3: Using the API Endpoint

You can also use the bulk update API endpoint from your admin dashboard or via a tool like Postman:

**Endpoint:** `POST /api/packages/update-images`

**Headers:**
- `Content-Type: application/json`
- Include your session cookie (if calling from browser)

**Body:**
```json
{
  "updates": [
    {
      "title": "Standard Room",
      "image_url": "/assets/Room EDITED1.png"
    },
    {
      "title": "Open Cottage",
      "image_url": "/assets/YellowStoneEDITED3.png"
    },
    {
      "title": "Standard Cottage",
      "image_url": "/assets/cottage_1.JPG"
    },
    {
      "title": "Family Cottage",
      "image_url": "/assets/CottageEdited4.png"
    },
    {
      "title": "Grand Function Hall",
      "image_url": "/assets/FUNCTION HALLWAY EDITED2.png"
    },
    {
      "title": "Intimate Function Hall",
      "image_url": "/assets/FUNCTION HALLWAY EDITED2.png"
    }
  ]
}
```

## Method 4: Individual Package Updates

You can update individual packages using:

**Endpoint:** `PUT /api/packages/:id`

**Body:**
```json
{
  "image_url": "/assets/Room EDITED1.png"
}
```

## Verification

After updating, refresh your room management page to see the new images. The images should appear in the grid view.

## Notes

- Images are stored in `public/assets/` folder
- Image paths in the database should start with `/assets/`
- The card display will automatically handle image path conversion
- Make sure the server is running and can serve static files from `public/` folder

