-- A read-only role for auditors. Kept in its own migration: a new enum value cannot be used
-- in the transaction that adds it.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'AUDITOR';
