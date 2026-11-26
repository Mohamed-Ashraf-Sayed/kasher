import express from 'express';
import cors from 'cors';
import { errorHandler } from './lib/http.js';
import { authRouter } from './routes/auth.js';
import { productsRouter } from './routes/products.js';
import { salesRouter } from './routes/sales.js';
import { ordersRouter } from './routes/orders.js';
import { carriersRouter } from './routes/carriers.js';
import { settingsRouter } from './routes/settings.js';
import { dashboardRouter } from './routes/dashboard.js';
import { publicRouter } from './routes/public.js';
import { startBackgroundJobs } from './services/sync.js';

const app = express();

// Keep the raw bytes: webhook signatures are computed over them.
app.use(express.json({ limit: '2mb', verify: (req, _res, buffer) => ((req as express.Request).rawBody = buffer) }));

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use('/api/public', publicRouter);

app.use('/api', cors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000' }));
app.use('/api', authRouter, productsRouter, salesRouter, ordersRouter, carriersRouter, dashboardRouter, settingsRouter);

app.use(errorHandler);

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`VERO API listening on http://localhost:${port}`);
  startBackgroundJobs();
});
