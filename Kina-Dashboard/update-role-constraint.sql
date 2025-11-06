-- Update users table to allow 'customer' role
-- Run this in your Supabase SQL Editor

-- For kina schema
ALTER TABLE kina.users 
DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE kina.users 
ADD CONSTRAINT users_role_check 
CHECK (role IN ('admin', 'staff', 'customer'));

-- For public schema (if using public.users)
ALTER TABLE public.users 
DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE public.users 
ADD CONSTRAINT users_role_check 
CHECK (role IN ('admin', 'staff', 'customer'));

-- Verify the change
SELECT 
    constraint_name, 
    constraint_type,
    check_clause
FROM information_schema.table_constraints 
WHERE table_name = 'users' 
  AND constraint_name LIKE '%role%';

