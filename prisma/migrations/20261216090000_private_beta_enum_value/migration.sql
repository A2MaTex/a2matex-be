-- Alone in its own migration on purpose. PostgreSQL refuses to use a value added to an
-- existing enum inside the same transaction ("unsafe use of new value"), and Prisma wraps
-- each migration in one. Nothing here may reference 'PRIVATE_SHARE'.
ALTER TYPE "EntitlementGrantSource" ADD VALUE 'PRIVATE_SHARE';
