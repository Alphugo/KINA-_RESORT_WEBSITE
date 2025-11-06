-- Fix duplicate foreign key constraints and make user_id nullable
-- Run this in Supabase SQL Editor to fix "more than one relationship found" error

-- Step 1: Make user_id nullable (if not already)
ALTER TABLE kina_v2.bookings 
  ALTER COLUMN user_id DROP NOT NULL;

-- Step 2: Drop BOTH duplicate foreign key constraints
ALTER TABLE kina_v2.bookings 
  DROP CONSTRAINT IF EXISTS bookings_user_id_fkey;

ALTER TABLE kina_v2.bookings 
  DROP CONSTRAINT IF EXISTS fk_bookings_user_id;

-- Step 3: Create a single foreign key constraint
ALTER TABLE kina_v2.bookings
  ADD CONSTRAINT bookings_user_id_fkey 
  FOREIGN KEY (user_id) 
  REFERENCES kina_v2.users(id) 
  ON DELETE SET NULL;

-- Step 4: Verify the change
SELECT 
  column_name, 
  is_nullable, 
  column_default,
  data_type
FROM information_schema.columns
WHERE table_schema = 'kina_v2' 
  AND table_name = 'bookings' 
  AND column_name = 'user_id';

-- Step 5: Verify only one foreign key constraint exists
SELECT 
  constraint_name,
  constraint_type
FROM information_schema.table_constraints
WHERE table_schema = 'kina_v2' 
  AND table_name = 'bookings' 
  AND constraint_type = 'FOREIGN KEY'
  AND constraint_name LIKE '%user_id%';

