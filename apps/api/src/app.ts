import express from 'express';
import cors from 'cors';
import { errorHandler } from './lib/http.js';
import { authRouter } from './routes/auth.js';
import { productsRouter, UPLOADS_DIR } from './routes/products.js';
import { salesRouter } from './routes/sales.js';
import { ordersRouter } from './routes/orders.js';
import { carriersRouter } from './routes/carriers.js';
import { settingsRouter } from './routes/settings.js';
import { dashboardRouter } from './routes/dashboard.js';
import { publicRouter } from './routes/public.js';
import { shiftsRouter } from './routes/shifts.js';
import { customersRouter } from './routes/customers.js';
import { purchasingRouter } from './routes/purchasing.js';
import { adminRouter, sharedRouter } from './routes/admin.js';
import { stocktakeRouter } from './routes/stocktake.js';
import { excelRouter } from './routes/excel.js';
import { treasuryRouter } from './routes/treasury.js';
import { reservationsRouter } from './routes/reservations.js';
import { reportsRouter } from './routes/reports.js';
import { activityRouter } from './routes/activity.js';
import { accountingRouter } from './routes/accounting.js';
import { deviceRouter, staffRouter } from './routes/staff.js';
import { showroomRouter } from './routes/showroom.js';
import { loyaltyRouter } from './routes/loyalty.js';

export const app = express();

// Keep the raw bytes: webhook signatures are computed over them.
app.use(express.json({ limit: '2mb', verify: (req, _res, buffer) => ((req as express.Request).rawBody = buffer) }));

app.get('/health', (_req, res) => res.json({ ok: true }));
// Uploaded product pictures. Never executed, never sniffed as anything but an image.
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '30d', immutable: true, setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
app.use('/api/public', publicRouter);
// Fingerprint devices speak their own plain-text protocol at a fixed address.
app.use('/iclock', express.text({ type: () => true, limit: '2mb' }), deviceRouter);

app.use('/api', cors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000' }));
// First: the customer screen has no account, and the routers after it all ask for one.
app.use('/api', showroomRouter);
app.use('/api', authRouter, productsRouter, salesRouter, ordersRouter, carriersRouter, dashboardRouter, shiftsRouter, customersRouter, loyaltyRouter, reservationsRouter, sharedRouter);
// Before adminRouter: some of these reports are open to the stock keeper, which its blanket guard would refuse.
app.use('/api', activityRouter);
app.use('/api', reportsRouter, treasuryRouter, accountingRouter, staffRouter);
app.use('/api', settingsRouter, adminRouter, purchasingRouter, stocktakeRouter, excelRouter);

app.use(errorHandler);
