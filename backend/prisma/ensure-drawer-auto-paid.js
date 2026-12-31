/**
 * Ensures chit_month_payments supports slot-level auto_paid tracking and
 * backfills already-announced chit months (excluding Month 2 / Jolly Friends Club).
 * Safe and idempotent to run on every boot:
 * - Drops the legacy UNIQUE (chit_month_data_id, member_id) constraint that
 *   blocked multi-slot members and slot-level inserts alongside legacy rows.
 * - Ensures the partial unique index on (chit_month_data_id, chit_member_id) exists.
 * - Uses ON CONFLICT DO NOTHING so manual Paid/Unpaid toggles are preserved.
 *
 * Can run both as a CLI step (npm run db:ensure-drawer-auto-paid) and from
 * server.js on startup so hosts running `node src/server.js` directly also
 * apply the migration and backfill.
 */
require('dotenv').config();
const { Pool } = require('pg');

async function ensureDrawerAutoPaid(externalPool) {
  const ownsPool = !externalPool;
  const activePool = externalPool || new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000,
  });

  const client = await activePool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      ALTER TABLE chit_month_payments
        ADD COLUMN IF NOT EXISTS chit_member_id UUID REFERENCES chit_members(id) ON DELETE CASCADE
    `);
    await client.query(`
      ALTER TABLE chit_month_payments
        ADD COLUMN IF NOT EXISTS auto_paid BOOLEAN NOT NULL DEFAULT FALSE
    `);
    await client.query(`
      DO $$
      DECLARE
        constraint_name TEXT;
      BEGIN
        SELECT con.conname
          INTO constraint_name
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        WHERE rel.relname = 'chit_month_payments'
          AND con.contype = 'u'
          AND pg_get_constraintdef(con.oid) = 'UNIQUE (chit_month_data_id, member_id)'
        LIMIT 1;

        IF constraint_name IS NOT NULL THEN
          EXECUTE format('ALTER TABLE chit_month_payments DROP CONSTRAINT %I', constraint_name);
        END IF;
      END $$;
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_chit_month_payments_chit_member
        ON chit_month_payments(chit_member_id)
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_chit_month_payments_month_slot
        ON chit_month_payments(chit_month_data_id, chit_member_id)
        WHERE chit_member_id IS NOT NULL
    `);
    const result = await client.query(`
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
    return { backfilledRows: result.rowCount || 0 };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    if (ownsPool) {
      await activePool.end();
    }
  }
}

if (require.main === module) {
  ensureDrawerAutoPaid()
    .then(({ backfilledRows }) => {
      console.log(`Drawer auto-paid database initialization complete (backfilled ${backfilledRows} row(s)).`);
    })
    .catch((err) => {
      console.error('Drawer auto-paid database initialization failed:', err.message);
      process.exit(1);
    });
}

module.exports = { ensureDrawerAutoPaid };
