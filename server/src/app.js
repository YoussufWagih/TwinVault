import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { hasSupabaseConfig } from './supabase.js';
import { requireAuth } from './middleware/auth.js';
import organizationsRouter from './routes/organizations.js';
import invoicesRouter from './routes/invoices.js';
import documentsRouter from './routes/documents.js';
import invoiceOcrRouter from './routes/invoice-ocr.js';
import inventoryRouter from './routes/inventory.js';

const app = express();
// A single server flag drives both this gate and the authenticated workspace.
// Keep the default deployment writable. Reject typos rather than silently
// enabling writes when an operator intends to deploy the recovery build.
const mode = (process.env.TWINVAULT_READ_ONLY ?? '').trim().toLowerCase();
if (!['', 'false', 'true'].includes(mode)) throw new Error('TWINVAULT_READ_ONLY must be true or false.');
app.locals.readOnly = mode === 'true';
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable('x-powered-by');
if (process.env.VERCEL === '1') app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    // Same-origin POSTs may carry Origin too. Omit CORS permission for
    // unlisted origins rather than breaking same-origin API requests.
    return callback(null, false);
  },
  credentials: false,
}));
app.use(express.json({ limit: '1mb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));

app.get('/health', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'ok', service: 'twinvault-api', configured: hasSupabaseConfig(),
    ...(app.locals.readOnly && { readOnly: true }) });
});

app.use('/api/v1', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, requireAuth, (req, res, next) => {
  if (app.locals.readOnly && !['GET', 'HEAD'].includes(req.method)) {
    return res.status(503).json({
      code: 'WORKSPACE_READ_ONLY',
      error: 'Changes are paused. Reload TwinVault to view your records in read-only mode.',
    });
  }
  return next();
});
app.get('/api/v1/me', (req, res) => {
  res.json({ user: { id: req.user.id, email: req.user.email } });
});
app.use('/api/v1/organizations', organizationsRouter);
app.use('/api/v1/invoices', invoicesRouter);
app.use('/api/v1/inventory', inventoryRouter);
app.use('/api/v1/documents', documentsRouter);
app.use('/api/v1/documents', invoiceOcrRouter);

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

app.use((error, _req, res, _next) => {
  // Do not expose stack traces or raw database errors to clients.
  const status = error.status && Number.isInteger(error.status) ? error.status : 500;
  if (process.env.NODE_ENV !== 'production') {
    console.error(error);
  }
  res.status(status).json({ error: status >= 500 ? 'An unexpected server error occurred.' : error.message });
});

export default app;
