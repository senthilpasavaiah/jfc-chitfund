/**
 * Ensures chit_month_payments.auto_paid exists and backfills already-announced
 * chit months before the API starts. Safe and idempotent to run on every boot:
 * ON CONFLICT DO NOTHING preserves any manual Paid/Unpaid toggle decisions.
 */
require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 10000,
});

async function ensureDrawerAutoPaid() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      ALTER TABLE chit_month_payments
        ADD COLUMN IF NOT EXISTS auto_paid BOOLEAN NOT NULL DEFAULT FALSE
    `);
    await client.query(`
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
      ON CONFLICT (chit_month_data_id, chit_member_id) WHERE chit_member_id IS NOT NULL DO NOTHING
    `);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

ensureDrawerAutoPaid().catch((err) => {
  console.error('Drawer auto-paid database initialization failed:', err.message);
  process.exit(1);
});
