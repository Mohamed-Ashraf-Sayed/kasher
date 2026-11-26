import { app } from './app.js';
import { startBackgroundJobs } from './services/sync.js';

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`VERO API listening on http://localhost:${port}`);
  startBackgroundJobs();
});
