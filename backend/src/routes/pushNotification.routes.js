const express = require('express');
const { body, query } = require('express-validator');
const pushService = require('../services/pushNotification.service');
const { authenticate, authorize } = require('../middleware/auth');
const validate = require('../middleware/validate');

const router = express.Router();

// Public config for the shareable opt-in link and service worker registration
router.get('/config', async (_req, res) => {
  const config = await pushService.getPublicConfig();
  res.json({ success: true, data: config });
});

// Public member preview for individual opt-in links (?m=<memberId>)
router.get(
  '/member-preview',
  [query('m').isUUID().withMessage('Invalid member link.')],
  validate,
  async (req, res) => {
    const member = await pushService.getMemberPreviewForOptIn(req.query.m);
    if (!member) {
      return res.status(404).json({ success: false, message: 'Member not found or inactive.' });
    }
    return res.json({ success: true, data: member });
  }
);

// Public opt-in endpoint for members who open an individual link (?m=<memberId>)
// or the shared group link (by mobile/WhatsApp number with optional country code).
router.post(
  '/subscribe-public',
  [
    body('memberId').optional({ checkFalsy: true }).isUUID().withMessage('Invalid member id.'),
    body('mobileNumber').optional({ checkFalsy: true }).trim().isLength({ min: 7, max: 20 }).withMessage('Enter a valid mobile or WhatsApp number.'),
    body('subscription.endpoint').isString().notEmpty().withMessage('Push subscription endpoint is required.'),
    body('subscription.keys.p256dh').isString().notEmpty().withMessage('Push subscription key is required.'),
    body('subscription.keys.auth').isString().notEmpty().withMessage('Push subscription auth is required.'),
  ],
  validate,
  async (req, res) => {
    const userAgent = req.get('user-agent') || null;
    const result = req.body.memberId
      ? await pushService.subscribeForMember({
          memberId: req.body.memberId,
          subscription: req.body.subscription,
          userAgent,
        })
      : await pushService.subscribeByMobile({
          mobileNumber: req.body.mobileNumber,
          subscription: req.body.subscription,
          userAgent,
        });
    res.status(201).json({ success: true, data: result });
  }
);

// Authenticated opt-in for logged-in members
router.post(
  '/subscribe',
  authenticate,
  [
    body('subscription.endpoint').isString().notEmpty().withMessage('Push subscription endpoint is required.'),
    body('subscription.keys.p256dh').isString().notEmpty().withMessage('Push subscription key is required.'),
    body('subscription.keys.auth').isString().notEmpty().withMessage('Push subscription auth is required.'),
  ],
  validate,
  async (req, res) => {
    const result = await pushService.subscribeForMember({
      memberId: req.user.memberId,
      subscription: req.body.subscription,
      userAgent: req.get('user-agent') || null,
    });
    res.status(201).json({ success: true, data: result });
  }
);

// Admin/Manager tracking: see how many members clicked & accepted notifications
router.get('/stats', authenticate, authorize('ADMIN', 'MANAGER'), async (_req, res) => {
  const stats = await pushService.getOptInStats();
  res.json({ success: true, data: stats });
});

module.exports = router;
