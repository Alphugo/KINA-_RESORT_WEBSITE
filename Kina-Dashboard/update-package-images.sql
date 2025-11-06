-- SQL Script to update package images
-- Run this in your Supabase SQL Editor or database client
-- Make sure the images are in the public/assets/ folder

-- Update Standard Room
UPDATE packages
SET image_url = '/assets/Room EDITED1.png',
    updated_at = NOW()
WHERE title = 'Standard Room';

-- Update Open Cottage
UPDATE packages
SET image_url = '/assets/YellowStoneEDITED3.png',
    updated_at = NOW()
WHERE title = 'Open Cottage';

-- Update Standard Cottage
UPDATE packages
SET image_url = '/assets/cottage_1.JPG',
    updated_at = NOW()
WHERE title = 'Standard Cottage';

-- Update Family Cottage
UPDATE packages
SET image_url = '/assets/CottageEdited4.png',
    updated_at = NOW()
WHERE title = 'Family Cottage';

-- Update Function Halls (both Grand and Intimate)
UPDATE packages
SET image_url = '/assets/FUNCTION HALLWAY EDITED2.png',
    updated_at = NOW()
WHERE title IN ('Function Hall', 'Grand Function Hall', 'Intimate Function Hall');

-- Verify updates
SELECT id, title, category, image_url, updated_at
FROM packages
WHERE title IN ('Standard Room', 'Open Cottage', 'Standard Cottage', 'Family Cottage', 'Function Hall', 'Grand Function Hall', 'Intimate Function Hall')
ORDER BY category, title;

