-- Tracks whether a chit_month_payments row was automatically marked Paid when
-- the month's drawer was announced (vs manually confirmed/paid).
-- Auto-paid rows display as Paid everywhere while still allowing the 1st-15th
-- payment reminder scheduler to notify participants until payment is manually
-- confirmed (or the scheduler logic is changed later).
ALTER TABLE chit_month_payments
  ADD COLUMN IF NOT EXISTS auto_paid BOOLEAN NOT NULL DEFAULT FALSE;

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
