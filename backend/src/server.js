const app = require('./app');
const logger = require('./config/logger');
const { pool } = require('./config/db');
const { ensureDrawerAutoPaid } = require('../prisma/ensure-drawer-auto-paid');
const notificationScheduler = require('./services/notificationScheduler.service');

const PORT = process.env.PORT || 4000;

const server = app.listen(PORT, async () => {
  logger.info(`JFC Chit Fund API listening on port ${PORT} [${process.env.NODE_ENV}]`);
  try {
    const { backfilledRows } = await ensureDrawerAutoPaid(pool);
    logger.info(`Drawer auto-paid startup sync complete`, { backfilledRows });
  } catch (err) {
    logger.error('Drawer auto-paid startup sync failed', { message: err.message });
  }
  notificationScheduler.start();
});

process.on('unhandledRejection', (err) => {
  logger.error('Unhandled promise rejection', { message: err.message, stack: err.stack });
  server.close(() => process.exit(1));
});

process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully');
  server.close(() => process.exit(0));
});
