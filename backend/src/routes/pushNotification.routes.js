const express = require('express');
const { body } = require('express-validator');
const pushService = require('../services/pushNotification.service');
const { authenticate, authorize } = require('../middleware/auth');
const validate = require('../middleware/validate');

const router = express.Router();

// Public config for the shareable opt-in link and service worker registration
router.get('/config', async (_req, res) => {
  const config = await pushService.getPublicConfig();
  res.json({ success: true, data: config });
});

// Public opt-in endpoint for members who open the shared WhatsApp group link
// without logging into the portal.
router.post(
  '/subscribe-public',
  [
    body('mobileNumber').trim().isLength({ min: 10 }).withMessage('Enter a valid 10-digit mobile or WhatsApp number.'),
    body('subscription.endpoint').isString().notEmpty().withMessage('Push subscription endpoint is required.'),
    body('subscription.keys.p256dh').isString().notEmpty().withMessage('Push subscription key is required.'),
    body('subscription.keys.auth').isString().notEmpty().withMessage('Push subscription auth is required.'),
  ],
  validate,
  async (req, res) => {
    const result = await pushService.subscribeByMobile({
      mobileNumber: req.body.mobileNumber,
      subscription: req.body.subscription,
      userAgent: req.get('user-agent') || null,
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
