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
const port = Number(process.env.PORT || 4000);
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin not allowed by CORS.'));
  },
  credentials: false,
}));
app.use(express.json({ limit: '1mb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'twinvault-api', configured: hasSupabaseConfig() });
});

app.use('/api/v1', requireAuth);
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

if (!hasSupabaseConfig()) {
  console.warn('TwinVault API is starting without Supabase configuration. Authenticated routes will not work until environment variables are set.');
}

app.listen(port, () => {
  console.log(`TwinVault API listening on port ${port}`);
});
