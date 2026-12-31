-- Tracks whether a chit_month_payments row was automatically marked Paid when
-- the month's drawer was announced (vs manually confirmed/paid).
-- Auto-paid rows display as Paid everywhere while still allowing the 1st-15th
-- payment reminder scheduler to notify participants until payment is manually
-- confirmed (or the scheduler logic is changed later).
BEGIN;

ALTER TABLE chit_month_payments
  ADD COLUMN IF NOT EXISTS chit_member_id UUID REFERENCES chit_members(id) ON DELETE CASCADE;

ALTER TABLE chit_month_payments
  ADD COLUMN IF NOT EXISTS auto_paid BOOLEAN NOT NULL DEFAULT FALSE;

-- Drop legacy UNIQUE (chit_month_data_id, member_id) constraint from
-- 010_chit_redesign.sql if it still exists. Keeping it causes multi-slot
-- members (and legacy NULL chit_member_id rows) to fail slot-level inserts.
DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  SELECT con.conname
    INTO constraint_name
  FROM pg_constraint con
  JOIN pg_class rel ON rel.oid = con.conrelid
  JOIN pg_namespace ns ON ns.oid = rel.relnamespace
  WHERE rel.relname = 'chit_month_payments'
    AND con.contype = 'u'
    AND pg_get_constraintdef(con.oid) = 'UNIQUE (chit_month_data_id, member_id)'
  LIMIT 1;

  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE chit_month_payments DROP CONSTRAINT %I', constraint_name);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_chit_month_payments_chit_member
  ON chit_month_payments(chit_member_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_chit_month_payments_month_slot
  ON chit_month_payments(chit_month_data_id, chit_member_id)
  WHERE chit_member_id IS NOT NULL;

-- Backfill existing already-announced months (excluding Month 2 / index 1,
-- which is always reserved for Jolly Friends Club).
-- Uses ON CONFLICT DO NOTHING so any row that was manually toggled OFF or
-- manually marked Paid is never overwritten.
INSERT INTO chit_month_payments (chit_month_data_id, member_id, chit_member_id, paid, auto_paid)
SELECT cmd.id, cm.member_id, cm.id, TRUE, TRUE
FROM chit_month_data cmd
JOIN chit_members cm
  ON cm.chit_id = cmd.chit_id
 AND cm.is_active = TRUE
WHERE cmd.drawn_by_member_id IS NOT NULL
  AND cmd.month_index <> 1
  AND cm.member_id <> cmd.drawn_by_member_id
  AND NOT EXISTS (
    SELECT 1
    FROM chit_month_payments cmp_legacy
    WHERE cmp_legacy.chit_month_data_id = cmd.id
      AND cmp_legacy.member_id = cm.member_id
      AND cmp_legacy.chit_member_id IS NULL
      AND cmp_legacy.paid = TRUE
  )
ON CONFLICT (chit_month_data_id, chit_member_id) WHERE chit_member_id IS NOT NULL DO NOTHING;

COMMIT;
