const webpush = require('web-push');
const { query } = require('../config/db');
const ApiError = require('../utils/ApiError');

const DEFAULT_ADMIN_WHATSAPP = '919886913229';
const DEFAULT_VAPID_SUBJECT = 'mailto:admin@jfcchitfund.local';

let schemaPromise = null;
let vapidPromise = null;

function getAdminWhatsappNumber() {
  const raw = process.env.ADMIN_WHATSAPP_NUMBER || DEFAULT_ADMIN_WHATSAPP;
  const digits = String(raw).replace(/[^0-9]/g, '');
  return digits || DEFAULT_ADMIN_WHATSAPP;
}

function buildWhatsAppUrl(message) {
  const phone = getAdminWhatsappNumber();
  const text = String(message || 'JFC Chit Fund Notification\n\nReply: ');
  return `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(text)}`;
}

function normalizeDigits(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

async function getMemberPreviewForOptIn(memberId) {
  if (!memberId) return null;
  const { rows } = await query(
    `SELECT id, name FROM members WHERE id = $1 AND status != 'INACTIVE' LIMIT 1`,
    [memberId]
  );
  return rows[0] || null;
}

async function ensureSchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS push_config (
          id TEXT PRIMARY KEY,
          vapid_public_key TEXT NOT NULL,
          vapid_private_key TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await query(`
        CREATE TABLE IF NOT EXISTS push_subscriptions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          endpoint TEXT NOT NULL UNIQUE,
          p256dh TEXT NOT NULL,
          auth TEXT NOT NULL,
          user_agent TEXT,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await query(`
        CREATE INDEX IF NOT EXISTS idx_push_subscriptions_member_active
        ON push_subscriptions (member_id, is_active)
      `);
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

async function getVapidConfig() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    const publicKey = process.env.VAPID_PUBLIC_KEY.trim();
    const privateKey = process.env.VAPID_PRIVATE_KEY.trim();
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || DEFAULT_VAPID_SUBJECT, publicKey, privateKey);
    return { publicKey, privateKey };
  }

  if (!vapidPromise) {
    vapidPromise = (async () => {
      await ensureSchema();
      const { rows } = await query(
        `SELECT vapid_public_key, vapid_private_key FROM push_config WHERE id = 'default' LIMIT 1`
      );
      if (rows[0]) {
        return {
          publicKey: rows[0].vapid_public_key,
          privateKey: rows[0].vapid_private_key,
        };
      }
      const generated = webpush.generateVAPIDKeys();
      const { rows: inserted } = await query(
        `INSERT INTO push_config (id, vapid_public_key, vapid_private_key)
         VALUES ('default', $1, $2)
         ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
         RETURNING vapid_public_key, vapid_private_key`,
        [generated.publicKey, generated.privateKey]
      );
      return {
        publicKey: inserted[0].vapid_public_key,
        privateKey: inserted[0].vapid_private_key,
      };
    })().catch((err) => {
      vapidPromise = null;
      throw err;
    });
  }

  const keys = await vapidPromise;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || DEFAULT_VAPID_SUBJECT, keys.publicKey, keys.privateKey);
  return keys;
}

async function getPublicConfig() {
  const { publicKey } = await getVapidConfig();
  return {
    vapidPublicKey: publicKey,
    adminWhatsappNumber: getAdminWhatsappNumber(),
  };
}

function validateSubscription(subscription) {
  const endpoint = subscription?.endpoint;
  const p256dh = subscription?.keys?.p256dh;
  const auth = subscription?.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    throw ApiError.badRequest('Invalid push subscription payload.');
  }
  return { endpoint: String(endpoint), p256dh: String(p256dh), auth: String(auth) };
}

async function upsertSubscription({ memberId, subscription, userAgent = null }) {
  await ensureSchema();
  const { endpoint, p256dh, auth } = validateSubscription(subscription);
  await query(
    `INSERT INTO push_subscriptions (member_id, endpoint, p256dh, auth, user_agent, is_active, accepted_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, TRUE, NOW(), NOW())
     ON CONFLICT (endpoint) DO UPDATE SET
       member_id = EXCLUDED.member_id,
       p256dh = EXCLUDED.p256dh,
       auth = EXCLUDED.auth,
       user_agent = COALESCE(EXCLUDED.user_agent, push_subscriptions.user_agent),
       is_active = TRUE,
       accepted_at = NOW(),
       updated_at = NOW()`,
    [memberId, endpoint, p256dh, auth, userAgent]
  );
}

async function subscribeByMobile({ mobileNumber, subscription, userAgent = null }) {
  const digits = normalizeDigits(mobileNumber).replace(/^0+/, '');
  if (!/^[0-9]{7,15}$/.test(digits)) {
    throw ApiError.badRequest('Please enter a valid registered mobile or WhatsApp number (with country code if outside India).');
  }

  const suffix = digits.length >= 8 ? digits.slice(-8) : digits;
  const { rows } = await query(
    `SELECT id, name
     FROM members
     WHERE status != 'INACTIVE'
       AND (
         regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g') = $1
         OR regexp_replace(COALESCE(whatsapp_number, ''), '[^0-9]', '', 'g') = $1
         OR RIGHT(regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g'), LENGTH($2)) = $2
         OR RIGHT(regexp_replace(COALESCE(whatsapp_number, ''), '[^0-9]', '', 'g'), LENGTH($2)) = $2
       )
     ORDER BY
       CASE
         WHEN regexp_replace(COALESCE(whatsapp_number, ''), '[^0-9]', '', 'g') = $1
           OR regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g') = $1 THEN 0
         ELSE 1
       END,
       created_at ASC
     LIMIT 1`,
    [digits, suffix]
  );

  const member = rows[0];
  if (!member) {
    throw ApiError.notFound('No active member found with this mobile/WhatsApp number. Please check with the admin.');
  }

  await upsertSubscription({ memberId: member.id, subscription, userAgent });
  return { subscribed: true, memberId: member.id, memberName: member.name };
}

async function subscribeForMember({ memberId, subscription, userAgent = null }) {
  if (!memberId) throw ApiError.badRequest('Member profile is required to enable notifications.');
  const { rows } = await query(`SELECT id, name FROM members WHERE id = $1 AND status != 'INACTIVE' LIMIT 1`, [memberId]);
  if (!rows[0]) throw ApiError.notFound('Active member record not found.');
  await upsertSubscription({ memberId, subscription, userAgent });
  return { subscribed: true, memberId: rows[0].id, memberName: rows[0].name };
}

async function getOptInStats() {
  await ensureSchema();
  const { rows } = await query(
    `SELECT m.id,
            m.name,
            m.mobile_number AS "mobileNumber",
            m.whatsapp_number AS "whatsappNumber",
            m.status,
            COUNT(ps.id) FILTER (WHERE ps.is_active) ::int AS "deviceCount",
            MAX(ps.accepted_at) FILTER (WHERE ps.is_active) AS "acceptedAt"
     FROM members m
     LEFT JOIN push_subscriptions ps ON ps.member_id = m.id
     WHERE m.status != 'INACTIVE'
     GROUP BY m.id
     ORDER BY m.name ASC`
  );

  const members = rows.map((row) => ({
    ...row,
    pushEnabled: Number(row.deviceCount) > 0,
  }));
  const totalMembers = members.length;
  const acceptedCount = members.filter((m) => m.pushEnabled).length;

  return {
    totalMembers,
    acceptedCount,
    pendingCount: totalMembers - acceptedCount,
    adminWhatsappNumber: getAdminWhatsappNumber(),
    members,
  };
}

async function sendToSubscriptions(subscriptions, { title, body, url, tag }) {
  if (!subscriptions.length) return { attempted: 0, delivered: 0 };
  await getVapidConfig();

  const payload = JSON.stringify({
    title: title || 'JFC Chit Fund',
    body: body || '',
    url: url || buildWhatsAppUrl(body),
    tag: tag || `jfc-${Date.now()}`,
  });

  let delivered = 0;
  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        payload
      );
      delivered += 1;
      await query(`UPDATE push_subscriptions SET last_used_at = NOW(), updated_at = NOW() WHERE id = $1`, [sub.id]);
    } catch (err) {
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await query(`UPDATE push_subscriptions SET is_active = FALSE, updated_at = NOW() WHERE id = $1`, [sub.id]);
      } else {
        console.error('[web-push] delivery failed:', err?.message || err);
      }
    }
  }
  return { attempted: subscriptions.length, delivered };
}

async function sendToMember({ memberId, title, body, type = 'GENERAL', whatsappText }) {
  if (!memberId) return { attempted: 0, delivered: 0 };
  try {
    await ensureSchema();
    const { rows } = await query(
      `SELECT id, endpoint, p256dh, auth
       FROM push_subscriptions
       WHERE member_id = $1 AND is_active = TRUE`,
      [memberId]
    );
    const defaultText = `*${title || 'JFC Chit Fund'}*\n${body || ''}\n\nReply: `;
    const url = buildWhatsAppUrl(whatsappText || defaultText);
    return await sendToSubscriptions(rows, {
      title,
      body,
      url,
      tag: `jfc-${type.toLowerCase()}-${memberId}`,
    });
  } catch (err) {
    console.error('[web-push] sendToMember error:', err?.message || err);
    return { attempted: 0, delivered: 0 };
  }
}

async function sendToMembers({ memberIds, title, body, type = 'GENERAL', whatsappText }) {
  if (!Array.isArray(memberIds) || !memberIds.length) return { attempted: 0, delivered: 0 };
  try {
    await ensureSchema();
    const { rows } = await query(
      `SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth
       FROM push_subscriptions ps
       JOIN members m ON m.id = ps.member_id
       WHERE ps.member_id = ANY($1::uuid[])
         AND m.status != 'INACTIVE'
         AND ps.is_active = TRUE`,
      [memberIds]
    );
    const defaultText = `*${title || 'JFC Chit Fund'}*\n${body || ''}\n\nReply: `;
    const url = buildWhatsAppUrl(whatsappText || defaultText);
    return await sendToSubscriptions(rows, {
      title,
      body,
      url,
      tag: `jfc-${type.toLowerCase()}`,
    });
  } catch (err) {
    console.error('[web-push] sendToMembers error:', err?.message || err);
    return { attempted: 0, delivered: 0 };
  }
}

async function sendToAllActiveMembers({ title, body, type = 'GENERAL', whatsappText }) {
  try {
    await ensureSchema();
    const { rows } = await query(
      `SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth
       FROM push_subscriptions ps
       JOIN members m ON m.id = ps.member_id
       WHERE m.status != 'INACTIVE'
         AND ps.is_active = TRUE`
    );
    const defaultText = `*${title || 'JFC Chit Fund'}*\n${body || ''}\n\nReply: `;
    const url = buildWhatsAppUrl(whatsappText || defaultText);
    return await sendToSubscriptions(rows, {
      title,
      body,
      url,
      tag: `jfc-${type.toLowerCase()}-all`,
    });
  } catch (err) {
    console.error('[web-push] sendToAllActiveMembers error:', err?.message || err);
    return { attempted: 0, delivered: 0 };
  }
}

module.exports = {
  getPublicConfig,
  getMemberPreviewForOptIn,
  subscribeByMobile,
  subscribeForMember,
  getOptInStats,
  sendToMember,
  sendToMembers,
  sendToAllActiveMembers,
  buildWhatsAppUrl,
  getAdminWhatsappNumber,
};
