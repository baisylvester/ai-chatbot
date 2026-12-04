# Recreated account email recovery

A deleted Supabase Auth identity can leave its application user, tenant membership and audit rows behind. Re-registering and confirming the same email creates a different Auth UUID. The original public.users email uniqueness constraint then rejects the new identity's first authenticated request.

Migration 20261203090000_recreated_auth_email.sql handles that collision before trusted public.users inserts and email updates. It only retires the old display address when the old Auth UUID no longer exists and the incoming UUID has verified the same address in auth.users. The historical row becomes deleted-<old-uuid>@account.invalid.

Ownership and foreign keys remain attached to the old UUID. The replacement account receives a new private assistant through normal onboarding. It cannot inherit the deleted account's organizations, conversations, mailbox tokens or approval requests. Active identities and unverified replacements cannot retire another user's address. The function uses invoker permissions, an empty search path and no public execute grant.

The trigger is attached to public.users, not auth.users, so existing Android and web clients receive the recovery without a Worker or APK update. The function returns unchanged on databases without Supabase's auth.users table.

Apply through the normal packages/database migration runner. The 3 December 2026 live deployment was applied in one transaction with regression assertions and recorded in public.schema_migrations; temporary test identities were rolled back.

Regression test: apps/dashboard/test/recreated-account.database.test.ts. Explicitly set IDENTITY_DATABASE_TEST_URL to a migrated test database to run it. It uses rollback-only synthetic identities, verifies separate private assistants and RLS isolation, and checks unverified and active-owner collisions. It sends no email.