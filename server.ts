import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { getDb, RAW_DATA_DIR } from './database/db.ts';
import { getActiveDataset, ingestCsvDataset } from './server/csvPipeline.ts';
import { createApiRouter, ensureDatasetModelsReady } from './server/routes.ts';

const ATTACHED_CSV_NAME = 'MetroPT3_sample_1000_rows_589cbc34.csv';
const ATTACHED_CSV_PATH = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', ATTACHED_CSV_NAME);

async function ensureInitialUploadedDataset() {
  const db = getDb();
  const active = getActiveDataset(db);
  if (active && active.processedPath && fs.existsSync(active.processedPath) && fs.existsSync(active.originalPath)) {
    return;
  }
  if (!fs.existsSync(ATTACHED_CSV_PATH)) {
    return;
  }
  fs.mkdirSync(RAW_DATA_DIR, { recursive: true });
  const rawCopyPath = path.resolve(RAW_DATA_DIR, `${Date.now()}_${ATTACHED_CSV_NAME}`);
  fs.copyFileSync(ATTACHED_CSV_PATH, rawCopyPath);
  const metadata = await ingestCsvDataset(db, rawCopyPath, ATTACHED_CSV_NAME);
  console.log(
    `Loaded attached MetroPT-3 CSV "${metadata.fileName}" (${metadata.totalRecords} rows, ${metadata.columnCount} active columns).`
  );
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT ?? 3000);

  // Initialize SQLite schema and ensure attached CSV + Isolation Forest scores are ready
  const db = getDb();
  try {
    await ensureInitialUploadedDataset();
    ensureDatasetModelsReady(db);
  } catch (err) {
    console.error('Failed to auto-load or score attached MetroPT-3 CSV:', err);
  }

  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter());

  // Error handler for API routes
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: message });
  });

  const isProduction = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Workshop Machine Failure Forecaster listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
