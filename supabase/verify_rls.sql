-- Run each query separately in the Supabase SQL Editor.

-- 1) Every public table should show rowsecurity = true. Missing target tables
-- are also reported as false.
WITH required_tables(tablename) AS (
    VALUES ('profiles'), ('reports'), ('comments'), ('upvotes'), ('report_events')
)
SELECT pg_tables.tablename, pg_tables.rowsecurity
FROM pg_tables
WHERE pg_tables.schemaname = 'public'
UNION ALL
SELECT required_tables.tablename, false
FROM required_tables
WHERE NOT EXISTS (
    SELECT 1
    FROM pg_tables
    WHERE pg_tables.schemaname = 'public'
      AND pg_tables.tablename = required_tables.tablename
)
ORDER BY tablename;

-- 2) Policies for the five application tables. Expect rows for each table.
SELECT tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('profiles', 'reports', 'comments', 'upvotes', 'report_events')
ORDER BY tablename, policyname;

-- 3) The auth.users trigger that provisions profiles should return one row.
SELECT trigger_row.tgname,
       pg_get_triggerdef(trigger_row.oid) AS trigger_definition,
       function_row.proname AS function_name
FROM pg_trigger AS trigger_row
JOIN pg_class AS relation_row ON relation_row.oid = trigger_row.tgrelid
JOIN pg_namespace AS namespace_row ON namespace_row.oid = relation_row.relnamespace
JOIN pg_proc AS function_row ON function_row.oid = trigger_row.tgfoid
WHERE namespace_row.nspname = 'auth'
  AND relation_row.relname = 'users'
  AND trigger_row.tgname = 'on_auth_user_created_profile'
  AND NOT trigger_row.tgisinternal;

-- 4) This must return zero rows.
SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND NOT rowsecurity
ORDER BY tablename;
