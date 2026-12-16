-- Alone in its own migration for the same reason as 20261216090000: PostgreSQL refuses to
-- use a value added to an existing enum inside the transaction that added it. Nothing here
-- may reference 'OWNER_ACCESS'.
ALTER TYPE "EntitlementGrantSource" ADD VALUE IF NOT EXISTS 'OWNER_ACCESS';
