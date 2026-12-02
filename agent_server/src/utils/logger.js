import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  formatters: {
    level: (label) => ({ level: label.toUpperCase() })
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  serializers: {
    req(req) {
      const url = typeof req.url === 'string' ? req.url.split('?')[0] : req.url;
      return { method: req.method, url };
    }
  }
});

export default logger;
