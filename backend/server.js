require('dotenv').config();
const express = require('express');
const { cors } = require('./middleware/cors');
const { rateLimit } = require('./middleware/rateLimit');
const { AdaptionError } = require('./services/adaptionService');
const { redact } = require('./utils/safe');

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);

app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
  next();
});
app.use(cors);
app.use(express.json({ limit: '200kb' }));

const limiter = rateLimit({ windowMs: 60000, max: Number(process.env.RATE_LIMIT_MAX) || 10 });
app.get('/api/health', (req, res) => res.json({ ok: true, aiConfigured: Boolean(process.env.ADAPTION_API_KEY) }));
app.use('/api/career', limiter, require('./routes/careerRoutes'));
app.use('/api/resume', limiter, require('./routes/resumeRoutes'));
app.use('/api/roadmap', limiter, require('./routes/roadmapRoutes'));

app.use((req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Not found.' } }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err instanceof AdaptionError) { console.error(`[ai] ${err.code}`); return res.status(err.status).json({ error: { code: err.code, message: err.message } }); }
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: { code: 'too_large', message: 'That request is too large.' } });
  if (err instanceof SyntaxError) return res.status(400).json({ error: { code: 'invalid_json', message: 'Request body must be valid JSON.' } });
  console.error('[server]', redact(err && err.message)); // never log bodies
  res.status(500).json({ error: { code: 'server_error', message: 'Something went wrong on the server.' } });
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 3001;
  app.listen(port, () => {
    console.log(`Skillora API listening on port ${port}`);
    if (!process.env.ADAPTION_API_KEY) console.warn('Warning: ADAPTION_API_KEY is not set. AI endpoints will return 503.');
  });
}
module.exports = app;
