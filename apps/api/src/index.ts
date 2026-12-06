import { app } from './app.js';
import { startBackgroundJobs } from './services/sync.js';
import { upgradeData } from './services/upgrade.js';

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`VERO API listening on http://localhost:${port}`);
  startBackgroundJobs();
  upgradeData().catch((error) => console.error('Data upgrade failed', error));
});
