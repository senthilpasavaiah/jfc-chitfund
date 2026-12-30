require('dotenv').config();
require('express-async-errors');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const hpp = require('hpp');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const logger = require('./config/logger');

const authRoutes = require('./routes/auth.routes');
const memberRoutes = require('./routes/member.routes');
const chitRoutes = require('./routes/chit.routes');
const paymentRoutes = require('./routes/payment.routes');
const expenseRoutes = require('./routes/expense.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const activityRoutes = require('./routes/activity.routes');
const activityTrackingRoutes = require('./routes/activityTracking.routes');
const reportRoutes = require('./routes/report.routes');
const fundRoutes = require('./routes/fund.routes');
const notificationRoutes = require('./routes/notification.routes');
const documentRoutes = require('./routes/document.routes');
const whatsappPaymentActionRoutes = require('./routes/whatsappPaymentAction.routes');
const whatsappWebhookRoutes = require('./routes/whatsappWebhook.routes');
const pushNotificationRoutes = require('./routes/pushNotification.routes');

const app = express();

app.set('trust proxy', 1);

// --- Security & parsing middleware ---
app.use(helmet());
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    credentials: true,
  })
);
// 15mb to accommodate base64-encoded club documents (up to ~10MB raw
// files - scanned bylaws/registration PDFs - inflate to ~13.3MB as
// base64); payment-proof screenshots (capped at 6MB raw) fit comfortably
// under this too.
app.use(express.json({ limit: '15mb', verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));
app.use(cookieParser());
app.use(compression());
app.use(hpp());
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev', {
  stream: { write: (msg) => logger.info(msg.trim()) },
}));

// Basic XSS input sanitization (strips script tags / event handlers from string fields)
app.use((req, res, next) => {
  const sanitize = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const key of Object.keys(obj)) {
      if (typeof obj[key] === 'string') {
        obj[key] = obj[key].replace(/<script.*?>.*?<\/script>/gis, '').replace(/on\w+\s*=\s*"[^"]*"/gi, '');
      } else if (typeof obj[key] === 'object') {
        sanitize(obj[key]);
      }
    }
  };
  sanitize(req.body);
  sanitize(req.query);
  next();
});

// Global rate limit (auth routes have their own stricter limiter)
app.use(
  rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_MAX) || 200,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

// --- Health check ---
app.get('/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// --- API routes ---
app.use('/api/auth', authRoutes);
app.use('/api/members', memberRoutes);
app.use('/api/chits', chitRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/activity-log', activityRoutes);
app.use('/api/activity-tracking', activityTrackingRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/funds', fundRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/whatsapp/payment-actions', whatsappPaymentActionRoutes);
app.use('/api/whatsapp', whatsappWebhookRoutes);
app.use('/api/push', pushNotificationRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
