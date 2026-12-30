import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import {
  getAppSettings,
  getDb,
  logAudit,
  MODELS_DIR,
  PROCESSED_DATA_DIR,
  RAW_DATA_DIR,
  updateAppSettings,
} from '../database/db.ts';
import {
  assertSafeFilePath,
  getActiveDataset,
  getDatasetMetadataById,
  ingestCsvDataset,
  readCsvPage,
} from './csvPipeline.ts';
import {
  buildGroundTruthLabels,
  loadModelArtifact,
  runTrainingPipeline,
  scoreIsolationForest,
  type IsolationForestModel,
  type SampleRow,
} from '../machine_learning/models.ts';
import type { AppSettings, DatasetMetadata } from '../types/index.ts';
import { buildHistogram } from '../machine_learning/stats.ts';
import {
  getCurrentScheduleSummary,
  recalculateInspectionSchedule,
} from './inspectionScheduler.ts';
import type {
  AlertRecord,
  ColumnProfile,
  DashboardSensorSummary,
  FailureInterval,
  MaintenanceImpactResult,
  MaintenanceRecord,
  ModelComparisonRow,
  PredictionRecord,
  SensorSeriesPoint,
  SensorStatSummary,
} from '../types/index.ts';

function toSensorStat(col: ColumnProfile): SensorStatSummary {
  return {
    name: col.name,
    unit: col.unit,
    description: col.description,
    min: col.min,
    max: col.max,
    mean: col.mean,
    median: col.median,
    std: col.std,
    missingCount: col.missingCount,
  };
}

function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.toLowerCase().endsWith('.csv') ? base : `${base}.csv`;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(RAW_DATA_DIR, { recursive: true });
    cb(null, RAW_DATA_DIR);
  },
  filename: (_req, file, cb) => {
    const safe = `${Date.now()}_${sanitizeFilename(file.originalname)}`;
    cb(null, safe);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 512 * 1024 * 1024 }, // Up to 512MB for full ~1.5M-row MetroPT-3 CSV
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.csv') {
      cb(new Error('Only .csv files are permitted for dataset upload.'));
      return;
    }
    cb(null, true);
  },
});

function loadFailureIntervals(db: ReturnType<typeof getDb>): FailureInterval[] {
  const rows = db
    .prepare('SELECT * FROM failure_intervals ORDER BY start_timestamp ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    startTimestamp: String(r.start_timestamp),
    endTimestamp: String(r.end_timestamp),
    component: String(r.component),
    severity: String(r.severity) as FailureInterval['severity'],
    sourceDocument: String(r.source_document),
    verificationStatus: String(r.verification_status) as FailureInterval['verificationStatus'],
    notes: String(r.notes ?? ''),
    createdAt: String(r.created_at),
  }));
}

function loadSampleRows(
  db: ReturnType<typeof getDb>,
  datasetId: number,
  startDate?: string,
  endDate?: string
): SampleRow[] {
  let sql = 'SELECT row_idx, timestamp, sensors_json FROM sensor_samples WHERE dataset_id = ?';
  const params: Array<string | number> = [datasetId];
  if (startDate && /^\d{4}-\d{2}-\d{2}/.test(startDate)) {
    sql += ' AND timestamp >= ?';
    params.push(startDate.length === 10 ? `${startDate} 00:00:00` : startDate);
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}/.test(endDate)) {
    sql += ' AND timestamp <= ?';
    params.push(endDate.length === 10 ? `${endDate} 23:59:59` : endDate);
  }
  sql += ' ORDER BY timestamp ASC, row_idx ASC';

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const ts = String(r.timestamp);
    const parsedMs = Date.parse(ts.replace(' ', 'T') + (ts.includes('Z') ? '' : 'Z'));
    return {
      rowIdx: Number(r.row_idx),
      timestamp: ts,
      tsMs: Number.isFinite(parsedMs) ? parsedMs : Number(r.row_idx) * 1000,
      sensors: JSON.parse(String(r.sensors_json)) as Record<string, number>,
    };
  });
}

function loadModelComparison(db: ReturnType<typeof getDb>, datasetId: number): ModelComparisonRow[] {
  const rows = db
    .prepare(
      `SELECT * FROM model_runs
       WHERE dataset_id = ?
       AND id IN (SELECT MAX(id) FROM model_runs WHERE dataset_id = ? GROUP BY model_key)
       ORDER BY CASE model_key WHEN 'rule_based' THEN 1 WHEN 'isolation_forest' THEN 2 ELSE 3 END`
    )
    .all(datasetId, datasetId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    modelKey: String(r.model_key) as ModelComparisonRow['modelKey'],
    modelName: String(r.model_name),
    learningType: String(r.learning_type) as ModelComparisonRow['learningType'],
    status: String(r.status) as ModelComparisonRow['status'],
    trainingPeriod: r.training_period ? String(r.training_period) : null,
    testingPeriod: r.testing_period ? String(r.testing_period) : null,
    trainingRows: Number(r.training_rows),
    testingRows: Number(r.testing_rows),
    detectedAnomalies: Number(r.detected_anomalies),
    alertCount: Number(r.alert_count),
    precision: r.precision_val !== null ? Number(r.precision_val) : null,
    recall: r.recall_val !== null ? Number(r.recall_val) : null,
    f1Score: r.f1_val !== null ? Number(r.f1_val) : null,
    falseAlarmsPerDay: r.false_alarms_per_day !== null ? Number(r.false_alarms_per_day) : null,
    confusionMatrix: r.confusion_matrix_json ? JSON.parse(String(r.confusion_matrix_json)) : null,
    limitations: String(r.limitations),
    explanation: String(r.explanation),
    trainedAt: r.trained_at ? String(r.trained_at) : null,
    parameters: JSON.parse(String(r.parameters_json)),
  }));
}

function recommendedInspectionForSensor(sensor: string, severity: string): string {
  const s = sensor.toLowerCase();
  if (s.includes('oil_temp')) {
    return `${severity} priority: Inspect compressor cooling circuit, oil viscosity/level, and ambient ventilation around the heat exchanger.`;
  }
  if (s.includes('motor_current')) {
    return `${severity} priority: Check three-phase motor load balance, belt/coupling resistance, and electrical terminal connections.`;
  }
  if (s.includes('tp2') || s.includes('tp3') || s.includes('reservoir')) {
    return `${severity} priority: Inspect pneumatic pressure lines, check valves, fittings, and receiver seals for air leaks or pressure drops.`;
  }
  if (s.includes('dv_pressure') || s.includes('h1')) {
    return `${severity} priority: Inspect air-dryer tower switching valve, cyclonic separator drain, and exhaust silencer for restriction or leak.`;
  }
  if (s.includes('caudal')) {
    return `${severity} priority: Verify airflow pulse sensor wiring, intake filter obstruction, and APU-to-reservoir volumetric output.`;
  }
  return `${severity} priority: Perform visual and diagnostic inspection on ${sensor} sensor channel and linked pneumatic subsystem.`;
}

function escapeCsvValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function countUsableFeatures(samples: SampleRow[], candidateFeatures: string[]): string[] {
  const usable: string[] = [];
  for (const col of candidateFeatures) {
    let validCount = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const s of samples) {
      const v = s.sensors[col];
      if (Number.isFinite(v)) {
        validCount++;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (validCount >= Math.max(10, Math.floor(samples.length * 0.5)) && max > min) {
      usable.push(col);
    }
  }
  return usable;
}

export function trainAndPersistModels(
  db: ReturnType<typeof getDb>,
  dataset: DatasetMetadata,
  overrides: Record<string, unknown> = {},
  triggerLabel = 'ML Pipeline'
): {
  comparison: ModelComparisonRow[];
  generatedAlerts: number;
  totalEvaluated: number;
  isoThreshold: number;
} {
  const settings = getAppSettings(db);
  const mergedSettings: AppSettings = {
    ...settings,
    ...(typeof overrides.contaminationRate === 'number'
      ? { contaminationRate: Math.max(0.005, Math.min(0.25, overrides.contaminationRate)) }
      : {}),
    ...(typeof overrides.ruleStdMultiplier === 'number'
      ? { ruleStdMultiplier: Math.max(1.5, Math.min(6, overrides.ruleStdMultiplier)) }
      : {}),
    ...(typeof overrides.nTrees === 'number'
      ? { nTrees: Math.max(20, Math.min(200, Math.round(overrides.nTrees))) }
      : {}),
    ...(typeof overrides.trainSplitRatio === 'number'
      ? { trainSplitRatio: Math.max(0.5, Math.min(0.85, overrides.trainSplitRatio)) }
      : {}),
    ...(Array.isArray(overrides.selectedFeatures) && overrides.selectedFeatures.length > 0
      ? { selectedFeatures: overrides.selectedFeatures.map(String) }
      : {}),
  };

  const samples = loadSampleRows(db, dataset.id);
  if (samples.length < 30) {
    throw new Error(
      `Insufficient historical evidence for Isolation Forest training (${samples.length} valid sample row(s); at least 30 required).`
    );
  }

  const usableFeatures = countUsableFeatures(samples, dataset.sensorColumns);
  if (usableFeatures.length < 2) {
    throw new Error(
      `Insufficient varying numeric sensor columns for Isolation Forest (${usableFeatures.length} usable column(s); at least 2 required).`
    );
  }

  const intervals = loadFailureIntervals(db);
  const result = runTrainingPipeline(
    samples,
    dataset.sensorColumns,
    mergedSettings,
    intervals,
    MODELS_DIR,
    dataset.id
  );

  const now = new Date().toISOString();

  db.exec('BEGIN TRANSACTION;');
  try {
    const insertRun = db.prepare(`
      INSERT INTO model_runs (
        dataset_id, model_key, model_name, learning_type, status,
        training_period, testing_period, training_rows, testing_rows,
        detected_anomalies, alert_count, precision_val, recall_val, f1_val,
        false_alarms_per_day, confusion_matrix_json, limitations, explanation,
        parameters_json, model_artifact_path, trained_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const row of result.comparison) {
      const artifact =
        row.modelKey === 'rule_based'
          ? result.modelFiles.rule ?? null
          : row.modelKey === 'isolation_forest'
            ? result.modelFiles.iso ?? null
            : result.modelFiles.rf ?? null;
      insertRun.run(
        dataset.id,
        row.modelKey,
        row.modelName,
        row.learningType,
        row.status,
        row.trainingPeriod,
        row.testingPeriod,
        row.trainingRows,
        row.testingRows,
        row.detectedAnomalies,
        row.alertCount,
        row.precision,
        row.recall,
        row.f1Score,
        row.falseAlarmsPerDay,
        row.confusionMatrix ? JSON.stringify(row.confusionMatrix) : null,
        row.limitations,
        row.explanation,
        JSON.stringify(row.parameters),
        artifact,
        now
      );
    }

    db.prepare('DELETE FROM alerts WHERE dataset_id = ?').run(dataset.id);
    db.prepare('DELETE FROM prediction_history WHERE dataset_id = ?').run(dataset.id);

    const insertPred = db.prepare(`
      INSERT INTO prediction_history (
        dataset_id, row_idx, timestamp, model_name, classification,
        anomaly_score, rule_flagged, rf_prediction, rf_confidence,
        top_sensor, top_sensor_value, explanation, contributions_json,
        sensors_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertAlert = db.prepare(`
      INSERT INTO alerts (
        dataset_id, prediction_id, timestamp, severity, sensor_parameter,
        observed_value, detected_condition, anomaly_score, model_source,
        explanation, recommended_inspection, status, technician_comment, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', '', ?)
    `);

    let alertCount = 0;
    const alertCandidates: Array<{ predId: number; pred: (typeof result.predictions)[number] }> = [];

    for (const pred of result.predictions) {
      const info = insertPred.run(
        dataset.id,
        pred.rowIdx,
        pred.timestamp,
        'Isolation Forest + Rule Baseline',
        pred.classification,
        pred.anomalyScore,
        pred.ruleFlagged ? 1 : 0,
        pred.rfPrediction,
        pred.rfConfidence,
        pred.topSensor,
        pred.topSensorValue,
        pred.explanation,
        JSON.stringify(pred.contributions),
        JSON.stringify(pred.sensors),
        now
      );
      if (pred.classification === 'Anomalous' || pred.ruleFlagged) {
        alertCandidates.push({ predId: Number(info.lastInsertRowid), pred });
      }
    }

    alertCandidates.sort((a, b) => b.pred.anomalyScore - a.pred.anomalyScore);
    for (const { predId, pred } of alertCandidates.slice(0, 60)) {
      let severity: AlertRecord['severity'] = 'Low';
      if (pred.anomalyScore >= mergedSettings.criticalScoreThreshold) severity = 'Critical';
      else if (pred.anomalyScore >= mergedSettings.highScoreThreshold) severity = 'High';
      else if (pred.anomalyScore >= mergedSettings.mediumScoreThreshold) severity = 'Medium';

      const condition =
        pred.classification === 'Anomalous' && pred.ruleFlagged
          ? 'Multivariate Anomaly + Statistical Threshold Breach'
          : pred.classification === 'Anomalous'
            ? 'Multivariate Isolation Anomaly'
            : `Statistical Threshold Breach (±${mergedSettings.ruleStdMultiplier}σ)`;

      const source =
        pred.classification === 'Anomalous' && pred.ruleFlagged
          ? 'Isolation Forest & Rule Baseline'
          : pred.classification === 'Anomalous'
            ? 'Isolation Forest'
            : 'Rule-Based Baseline';

      insertAlert.run(
        dataset.id,
        predId,
        pred.timestamp,
        severity,
        pred.topSensor,
        pred.topSensorValue,
        condition,
        pred.anomalyScore,
        source,
        pred.explanation,
        recommendedInspectionForSensor(pred.topSensor, severity),
        now
      );
      alertCount++;
    }

    db.exec('COMMIT;');

    logAudit(
      db,
      'MODELS_TRAINED',
      'model_runs',
      dataset.id,
      `[${triggerLabel}] Trained Rule Baseline + Isolation Forest (${mergedSettings.nTrees} trees, seed ${mergedSettings.randomSeed}) + RF eligibility check. Generated ${alertCount} triage alert(s).`
    );

    recalculateInspectionSchedule(db, undefined, triggerLabel);

    return {
      comparison: result.comparison,
      generatedAlerts: alertCount,
      totalEvaluated: result.predictions.length,
      isoThreshold: result.isoModel.threshold,
    };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function ensureDatasetModelsReady(db: ReturnType<typeof getDb>): void {
  const dataset = getActiveDataset(db);
  if (!dataset) return;
  const settings = getAppSettings(db);
  if (dataset.totalRecords < settings.minHistoryForPrediction) return;
  const existingPredCount = db
    .prepare('SELECT COUNT(*) as cnt FROM prediction_history WHERE dataset_id = ?')
    .get(dataset.id) as { cnt: number };
  if (Number(existingPredCount.cnt) > 0) return;
  trainAndPersistModels(db, dataset, {}, 'Auto-Bootstrap');
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // ---- Health & System Status ----
  router.get('/health', (_req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    res.json({
      status: 'ok',
      engine: 'Express + Node SQLite (node:sqlite) + TypeScript ML Engine',
      pythonRuntimeNote:
        'Python 3.11 is present without pip/Flask/scikit-learn in this hosted container; live API and ML execution run in TypeScript/Express/SQLite. Reference Python scripts are provided in /machine_learning/python_reference/.',
      datasetLoaded: Boolean(dataset),
      activeDatasetName: dataset?.fileName ?? null,
      historicalLabel: 'Historical operational dataset – MetroPT-3',
    });
  });

  // ---- Dashboard Overview ----
  router.get('/dashboard', (req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    const failureIntervals = loadFailureIntervals(db);
    const maintenanceCountRow = db
      .prepare('SELECT COUNT(*) as cnt FROM maintenance_records')
      .get() as { cnt: number };

    if (!dataset) {
      res.json({
        datasetLoaded: false,
        dataset: null,
        latestRecord: null,
        anomalyCount: 0,
        failureEventCount: failureIntervals.length,
        openAlertCount: 0,
        maintenanceCount: Number(maintenanceCountRow.cnt),
        modelComparison: [],
        recentAlerts: [],
        chartSeries: [],
        sensorSummary: null,
        healthSummary: {
          status: 'Insufficient Evidence',
          reason:
            'No MetroPT-3 CSV dataset has been uploaded yet. Upload your dataset in Dataset Management to inspect historical compressor sensor measurements and train anomaly detection models.',
        },
      });
      return;
    }

    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;

    const samples = loadSampleRows(db, dataset.id, startDate, endDate);
    const predsRaw = db
      .prepare(
        `SELECT row_idx, timestamp, classification, anomaly_score, rule_flagged
         FROM prediction_history WHERE dataset_id = ? ORDER BY timestamp ASC`
      )
      .all(dataset.id) as Array<Record<string, unknown>>;

    const predByRow = new Map<number, { score: number; classification: string; ruleFlagged: boolean }>();
    for (const p of predsRaw) {
      predByRow.set(Number(p.row_idx), {
        score: Number(p.anomaly_score),
        classification: String(p.classification),
        ruleFlagged: Boolean(p.rule_flagged),
      });
    }

    // Downsample chart series to at most 260 points for smooth rendering
    const maxPts = 260;
    const step = Math.max(1, Math.floor(samples.length / maxPts));
    const chartSeries: SensorSeriesPoint[] = [];
    for (let i = 0; i < samples.length; i += step) {
      const s = samples[i];
      const pred = predByRow.get(s.rowIdx);
      chartSeries.push({
        rowIdx: s.rowIdx,
        timestamp: s.timestamp,
        ...s.sensors,
        anomalyScore: pred ? pred.score : null,
        isAnomaly: pred ? pred.classification === 'Anomalous' : false,
      });
    }

    const latestSample = samples.length > 0 ? samples[samples.length - 1] : null;
    const latestPred = latestSample ? predByRow.get(latestSample.rowIdx) : null;

    const anomalyCountRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM prediction_history WHERE dataset_id = ? AND classification = 'Anomalous'`)
      .get(dataset.id) as { cnt: number };
    const openAlertRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM alerts WHERE dataset_id = ? AND status != 'Resolved'`)
      .get(dataset.id) as { cnt: number };

    const recentAlertsRaw = db
      .prepare(`SELECT * FROM alerts WHERE dataset_id = ? ORDER BY anomaly_score DESC, timestamp DESC LIMIT 8`)
      .all(dataset.id) as Array<Record<string, unknown>>;

    const recentAlerts: AlertRecord[] = recentAlertsRaw.map(mapAlertRow);
    const modelComparison = loadModelComparison(db, dataset.id);

    const settings = getAppSettings(db);
    let healthStatus: 'Normal' | 'Anomalous' | 'Insufficient Evidence' = 'Insufficient Evidence';
    let healthReason = 'Models have not been trained yet on this dataset.';
    if (dataset.totalRecords < settings.minHistoryForPrediction) {
      healthStatus = 'Insufficient Evidence';
      healthReason = `Insufficient historical evidence for a reliable prediction (${dataset.totalRecords} records < ${settings.minHistoryForPrediction} minimum).`;
    } else if (latestPred) {
      healthStatus = latestPred.classification === 'Anomalous' ? 'Anomalous' : 'Normal';
      healthReason =
        healthStatus === 'Anomalous'
          ? `Latest recorded historical reading (${latestSample?.timestamp}) exhibits anomaly score ${latestPred.score.toFixed(3)}, flagged by Isolation Forest.`
          : `Latest recorded historical reading (${latestSample?.timestamp}) is within the normal training manifold (score ${latestPred.score.toFixed(3)}).`;
    }

    const pressureOrder = ['TP2', 'TP3', 'H1', 'DV_pressure', 'Reservoirs'];
    const tempCol = dataset.columns.find((c) => c.name === 'Oil_temperature');
    const motorCol = dataset.columns.find((c) => c.name === 'Motor_current');
    const pressureCols = pressureOrder
      .map((name) => dataset.columns.find((c) => c.name === name))
      .filter((c): c is ColumnProfile => Boolean(c));

    const sensorSummary: DashboardSensorSummary = {
      temperatureStats: tempCol ? toSensorStat(tempCol) : null,
      pressureStats: pressureCols.map(toSensorStat),
      motorCurrentStats: motorCol ? toSensorStat(motorCol) : null,
      missingValueCount: dataset.totalMissingCells,
      timeRange: { start: dataset.startTimestamp, end: dataset.endTimestamp },
      columnCounts: {
        activeTotal: dataset.columnCount,
        rawTotal: dataset.columnCount + (dataset.hasUnnamedIndex ? 1 : 0),
        numeric: dataset.columns.filter((c) => c.dataType === 'numeric').length,
        binary: dataset.columns.filter((c) => c.dataType === 'binary').length,
        timestamp: dataset.columns.filter((c) => c.dataType === 'timestamp').length,
        string: dataset.columns.filter((c) => c.dataType === 'string').length,
      },
    };

    res.json({
      datasetLoaded: true,
      dataset,
      sensorSummary,
      latestRecord: latestSample
        ? {
            timestamp: latestSample.timestamp,
            rowIdx: latestSample.rowIdx,
            sensors: latestSample.sensors,
            anomalyScore: latestPred?.score ?? null,
            classification: latestPred?.classification ?? null,
          }
        : null,
      anomalyCount: Number(anomalyCountRow.cnt),
      failureEventCount: failureIntervals.length,
      openAlertCount: Number(openAlertRow.cnt),
      maintenanceCount: Number(maintenanceCountRow.cnt),
      modelComparison,
      recentAlerts,
      chartSeries,
      healthSummary: {
        status: healthStatus,
        reason: healthReason,
      },
    });
  });

  // ---- Dataset Management ----
  router.get('/datasets', (_req: Request, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT id, file_name, uploaded_at, total_records, column_count, quality_score, is_active FROM dataset_metadata ORDER BY id DESC').all();
    res.json({ datasets: rows });
  });

  router.get('/dataset/active', (_req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    if (!dataset) {
      res.json({ dataset: null, correlation: null });
      return;
    }
    const corrRow = db
      .prepare('SELECT correlation_json FROM dataset_metadata WHERE id = ?')
      .get(dataset.id) as { correlation_json: string | null } | undefined;
    res.json({
      dataset,
      correlation: corrRow?.correlation_json ? JSON.parse(corrRow.correlation_json) : null,
    });
  });

  router.post('/dataset/upload', (req: Request, res: Response) => {
    upload.single('file')(req, res, async (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : 'File upload failed.';
        res.status(400).json({ error: msg });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No CSV file provided. Please select a .csv file.' });
        return;
      }
      try {
        const db = getDb();
        const metadata = await ingestCsvDataset(db, req.file.path, req.file.originalname);
        res.json({
          status: 'success',
          message: `Processed "${metadata.fileName}" (${metadata.totalRecords.toLocaleString()} rows, ${metadata.columnCount} active columns).`,
          dataset: metadata,
        });
      } catch (parseErr) {
        // Remove failed temp upload only on ingestion error
        try {
          if (req.file?.path && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
          }
        } catch {
          // ignore cleanup failure
        }
        const msg = parseErr instanceof Error ? parseErr.message : 'CSV parsing failed.';
        res.status(400).json({ error: msg });
      }
    });
  });

  router.get('/dataset/preview', async (req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    if (!dataset || !dataset.processedPath) {
      res.json({ headers: [], rows: [], page: 1, pageSize: 10, totalRecords: 0 });
      return;
    }
    const page = Number(req.query.page ?? 1);
    const pageSize = Number(req.query.pageSize ?? 10);
    const source = req.query.source === 'raw' ? 'raw' : 'processed';
    try {
      const targetPath = source === 'raw' ? dataset.originalPath : dataset.processedPath;
      const baseDir = source === 'raw' ? RAW_DATA_DIR : PROCESSED_DATA_DIR;
      const result = await readCsvPage(targetPath, baseDir, page, pageSize);
      res.json({ ...result, totalRecords: dataset.totalRecords, source });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read dataset page.' });
    }
  });

  router.get('/dataset/export/processed', (_req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    if (!dataset || !dataset.processedPath) {
      res.status(404).json({ error: 'No processed dataset available for export.' });
      return;
    }
    try {
      const safePath = assertSafeFilePath(dataset.processedPath, PROCESSED_DATA_DIR);
      if (!fs.existsSync(safePath)) {
        res.status(404).json({ error: 'Processed file not found on disk.' });
        return;
      }
      logAudit(db, 'DATASET_EXPORTED', 'dataset_metadata', dataset.id, `Exported processed CSV for "${dataset.fileName}"`);
      res.download(safePath, `processed_${sanitizeFilename(dataset.fileName)}`);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Export failed.' });
    }
  });

  // ---- Sensor Analytics (EDA) ----
  router.get('/analytics/eda', (req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    if (!dataset) {
      res.json({ datasetLoaded: false, series: [], histogram: [], scatter: [], correlation: null, comparison: null });
      return;
    }
    const sensor =
      typeof req.query.sensor === 'string' && dataset.sensorColumns.includes(req.query.sensor)
        ? req.query.sensor
        : dataset.sensorColumns[0] ?? 'TP2';
    const sensorY =
      typeof req.query.sensorY === 'string' && dataset.sensorColumns.includes(req.query.sensorY)
        ? req.query.sensorY
        : dataset.sensorColumns[Math.min(1, dataset.sensorColumns.length - 1)] ?? sensor;
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;

    const samples = loadSampleRows(db, dataset.id, startDate, endDate);
    const predsRaw = db
      .prepare('SELECT row_idx, classification, anomaly_score FROM prediction_history WHERE dataset_id = ?')
      .all(dataset.id) as Array<{ row_idx: number; classification: string; anomaly_score: number }>;

    const predMap = new Map<number, { isAnomaly: boolean; score: number }>();
    for (const p of predsRaw) {
      predMap.set(Number(p.row_idx), {
        isAnomaly: String(p.classification) === 'Anomalous',
        score: Number(p.anomaly_score),
      });
    }

    const histInput: Array<{ value: number; isAnomaly: boolean }> = [];
    const normalVals: number[] = [];
    const anomalyVals: number[] = [];
    for (const s of samples) {
      const val = s.sensors[sensor];
      if (!Number.isFinite(val)) continue;
      const isAnom = predMap.get(s.rowIdx)?.isAnomaly ?? false;
      histInput.push({ value: val, isAnomaly: isAnom });
      if (isAnom) anomalyVals.push(val);
      else normalVals.push(val);
    }

    const histogram = buildHistogram(histInput, 18);

    const step = Math.max(1, Math.floor(samples.length / 280));
    const series: SensorSeriesPoint[] = [];
    for (let i = 0; i < samples.length; i += step) {
      const s = samples[i];
      const pr = predMap.get(s.rowIdx);
      series.push({
        rowIdx: s.rowIdx,
        timestamp: s.timestamp,
        value: s.sensors[sensor] ?? null,
        compareValue: s.sensors[sensorY] ?? null,
        anomalyScore: pr?.score ?? null,
        isAnomaly: pr?.isAnomaly ?? false,
      });
    }

    const scatterStep = Math.max(1, Math.floor(samples.length / 250));
    const scatter: Array<{ x: number; y: number; isAnomaly: boolean; timestamp: string }> = [];
    for (let i = 0; i < samples.length; i += scatterStep) {
      const s = samples[i];
      const x = s.sensors[sensor];
      const y = s.sensors[sensorY];
      if (Number.isFinite(x) && Number.isFinite(y)) {
        scatter.push({
          x,
          y,
          isAnomaly: predMap.get(s.rowIdx)?.isAnomaly ?? false,
          timestamp: s.timestamp,
        });
      }
    }

    const avg = (arr: number[]) =>
      arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(4)) : null;

    const corrRow = db
      .prepare('SELECT correlation_json FROM dataset_metadata WHERE id = ?')
      .get(dataset.id) as { correlation_json: string | null } | undefined;

    res.json({
      datasetLoaded: true,
      sensor,
      sensorY,
      sampledCount: samples.length,
      series,
      histogram,
      scatter,
      correlation: corrRow?.correlation_json ? JSON.parse(corrRow.correlation_json) : null,
      comparison: {
        normalCount: normalVals.length,
        anomalyCount: anomalyVals.length,
        normalMean: avg(normalVals),
        anomalyMean: avg(anomalyVals),
      },
      columnStats: dataset.columns.filter((c) => c.dataType === 'numeric' || c.dataType === 'binary'),
    });
  });

  // ---- Documented Failure Intervals ----
  router.get('/failure-intervals', (_req: Request, res: Response) => {
    const db = getDb();
    const intervals = loadFailureIntervals(db);
    const dataset = getActiveDataset(db);
    if (dataset && intervals.length > 0) {
      const samples = loadSampleRows(db, dataset.id);
      const truth = buildGroundTruthLabels(samples, intervals);
      intervals.forEach((iv) => {
        iv.alignedRowCount = truth.alignedByInterval[iv.id] ?? 0;
      });
    }
    res.json({ intervals });
  });

  router.post('/failure-intervals', (req: Request, res: Response) => {
    const db = getDb();
    const { startTimestamp, endTimestamp, component, severity, sourceDocument, verificationStatus, notes } =
      req.body ?? {};
    if (!startTimestamp || !endTimestamp || !component || !sourceDocument) {
      res.status(400).json({ error: 'startTimestamp, endTimestamp, component, and sourceDocument are required.' });
      return;
    }
    const startMs = Date.parse(String(startTimestamp).replace(' ', 'T') + 'Z');
    const endMs = Date.parse(String(endTimestamp).replace(' ', 'T') + 'Z');
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
      res.status(400).json({ error: 'Invalid timestamp interval. End timestamp must be at or after start timestamp.' });
      return;
    }
    const allowedSev = ['Critical', 'High', 'Medium', 'Low'];
    const sev = allowedSev.includes(String(severity)) ? String(severity) : 'High';
    const vStatus = verificationStatus === 'Documented' ? 'Documented' : 'User-entered';
    const now = new Date().toISOString();

    const info = db
      .prepare(
        `INSERT INTO failure_intervals
         (start_timestamp, end_timestamp, component, severity, source_document, verification_status, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(startTimestamp).replace('T', ' ').slice(0, 19),
        String(endTimestamp).replace('T', ' ').slice(0, 19),
        String(component).trim(),
        sev,
        String(sourceDocument).trim(),
        vStatus,
        String(notes ?? '').trim(),
        now
      );

    logAudit(
      db,
      'FAILURE_INTERVAL_ADDED',
      'failure_intervals',
      Number(info.lastInsertRowid),
      `Added failure interval (${startTimestamp} → ${endTimestamp}, source: ${sourceDocument})`
    );
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  router.delete('/failure-intervals/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    db.prepare('DELETE FROM failure_intervals WHERE id = ?').run(id);
    logAudit(db, 'FAILURE_INTERVAL_DELETED', 'failure_intervals', id, `Removed failure interval #${id}`);
    res.json({ deleted: true });
  });

  // ---- Machine Learning: Train & Predict ----
  router.get('/ml/summary', (_req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    const settings = getAppSettings(db);
    const intervals = loadFailureIntervals(db);

    if (!dataset) {
      res.json({
        datasetLoaded: false,
        settings,
        failureIntervals: intervals,
        comparison: [],
        predictions: [],
      });
      return;
    }

    const comparison = loadModelComparison(db, dataset.id);
    const predRows = db
      .prepare(
        `SELECT * FROM prediction_history
         WHERE dataset_id = ?
         ORDER BY anomaly_score DESC, timestamp DESC
         LIMIT 120`
      )
      .all(dataset.id) as Array<Record<string, unknown>>;

    const predictions: PredictionRecord[] = predRows.map(mapPredictionRow);
    res.json({
      datasetLoaded: true,
      datasetId: dataset.id,
      totalRecords: dataset.totalRecords,
      sampledRecords: dataset.sampledRecords,
      sensorColumns: dataset.sensorColumns,
      settings,
      failureIntervals: intervals,
      comparison,
      predictions,
    });
  });

  router.post('/ml/train', (req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    if (!dataset) {
      res.status(400).json({ error: 'Upload a MetroPT-3 CSV dataset before training models.' });
      return;
    }
    try {
      const outcome = trainAndPersistModels(db, dataset, req.body ?? {}, 'ML Pipeline');
      res.json(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Model training failed.';
      res.status(400).json({ error: msg });
    }
  });

  // Ad-hoc prediction scoring endpoint against saved Isolation Forest model
  router.post('/ml/predict', (req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    if (!dataset) {
      res.status(400).json({ error: 'No active MetroPT-3 dataset loaded.' });
      return;
    }
    const settings = getAppSettings(db);
    let isoModel = loadModelArtifact<IsolationForestModel>(
      MODELS_DIR,
      `dataset_${dataset.id}_isolation_forest.json`
    );
    if (!isoModel) {
      if (dataset.totalRecords < settings.minHistoryForPrediction) {
        res.status(400).json({
          error: `Cannot score observation: dataset has ${dataset.totalRecords} record(s), below the minimum of ${settings.minHistoryForPrediction} historical rows required for Isolation Forest training.`,
        });
        return;
      }
      try {
        trainAndPersistModels(db, dataset, {}, 'Auto-Train (Predict)');
        isoModel = loadModelArtifact<IsolationForestModel>(
          MODELS_DIR,
          `dataset_${dataset.id}_isolation_forest.json`
        );
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to train Isolation Forest model.',
        });
        return;
      }
    }
    if (!isoModel) {
      res.status(400).json({ error: 'No saved Isolation Forest model could be loaded for this dataset.' });
      return;
    }
    const rawSensors = req.body?.sensors;
    if (!rawSensors || typeof rawSensors !== 'object') {
      res.status(400).json({ error: 'Provide a "sensors" object with numeric sensor readings.' });
      return;
    }
    const sensors: Record<string, number> = {};
    const invalidFields: string[] = [];
    for (const f of isoModel.features) {
      const raw = (rawSensors as Record<string, unknown>)[f];
      if (raw === undefined || raw === null || raw === '') {
        invalidFields.push(f);
        continue;
      }
      const v = Number(raw);
      if (!Number.isFinite(v)) {
        invalidFields.push(f);
        continue;
      }
      sensors[f] = v;
    }
    if (invalidFields.length > 0) {
      res.status(400).json({
        error: `Cannot score observation without valid numeric values for: ${invalidFields.join(', ')}. Missing values are never replaced with 0.`,
      });
      return;
    }
    const scored = scoreIsolationForest(isoModel, {
      rowIdx: 0,
      timestamp: typeof req.body?.timestamp === 'string' ? req.body.timestamp : 'Manual Observation',
      tsMs: Date.now(),
      sensors,
    });
    res.json({
      classification: scored.isAnomaly ? 'Anomalous' : 'Normal',
      anomalyScore: scored.score,
      threshold: isoModel.threshold,
      topSensor: scored.topSensor,
      explanation: scored.explanation,
      contributions: scored.contributions,
      features: isoModel.features,
      trainedAt: isoModel.trainedAt,
      disclaimer:
        'Anomaly score measures statistical isolation from the historical training distribution, NOT confirmed mechanical failure or failure probability.',
    });
  });

  // ---- Machine Health Monitoring ----
  router.get('/health/monitor', (req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    const settings = getAppSettings(db);
    if (!dataset) {
      res.json({
        datasetLoaded: false,
        status: 'Insufficient Evidence',
        unscoredReason:
          'No MetroPT-3 CSV dataset is currently uploaded. Upload your CSV in Dataset Management to enable Isolation Forest anomaly scoring.',
        message:
          'No historical compressor measurements are available to inspect or score. Upload the MetroPT-3 CSV dataset first.',
        record: null,
        modelInfo: null,
        availableTimestamps: [],
        anomalousTimestamps: [],
        history: [],
      });
      return;
    }

    const samples = loadSampleRows(db, dataset.id);
    if (dataset.totalRecords < settings.minHistoryForPrediction) {
      const last = samples[samples.length - 1];
      const reason = `Uploaded dataset "${dataset.fileName}" contains ${dataset.totalRecords.toLocaleString()} record(s), below the configured minimum of ${settings.minHistoryForPrediction.toLocaleString()} historical rows required for reliable Isolation Forest scoring.`;
      res.json({
        datasetLoaded: true,
        datasetName: dataset.fileName,
        datasetTotalRecords: dataset.totalRecords,
        status: 'Insufficient Evidence',
        unscoredReason: reason,
        message: reason,
        record: last
          ? {
              timestamp: last.timestamp,
              rowIdx: last.rowIdx,
              anomalyScore: null,
              classification: 'Insufficient Evidence',
              topSensor: 'N/A',
              explanation: reason,
              contributions: [],
              sensors: last.sensors,
            }
          : null,
        modelInfo: null,
        availableTimestamps: samples.slice(-100).map((s) => s.timestamp),
        anomalousTimestamps: [],
        history: [],
      });
      return;
    }

    const usableFeatures = countUsableFeatures(samples, dataset.sensorColumns);
    if (samples.length < 30 || usableFeatures.length < 2) {
      const last = samples[samples.length - 1];
      const reason =
        samples.length < 30
          ? `Only ${samples.length} valid numeric sample row(s) could be extracted from "${dataset.fileName}" (minimum 30 required for Isolation Forest training).`
          : `Only ${usableFeatures.length} varying numeric sensor column(s) were found (minimum 2 required for multivariate Isolation Forest scoring).`;
      res.json({
        datasetLoaded: true,
        datasetName: dataset.fileName,
        datasetTotalRecords: dataset.totalRecords,
        status: 'Insufficient Evidence',
        unscoredReason: reason,
        message: reason,
        record: last
          ? {
              timestamp: last.timestamp,
              rowIdx: last.rowIdx,
              anomalyScore: null,
              classification: 'Insufficient Evidence',
              topSensor: 'N/A',
              explanation: reason,
              contributions: [],
              sensors: last.sensors,
            }
          : null,
        modelInfo: null,
        availableTimestamps: samples.slice(-100).map((s) => s.timestamp),
        anomalousTimestamps: [],
        history: [],
      });
      return;
    }

    let predList = db
      .prepare(
        `SELECT id, row_idx, timestamp, classification, anomaly_score, top_sensor, top_sensor_value, explanation, contributions_json, sensors_json
         FROM prediction_history WHERE dataset_id = ? ORDER BY timestamp ASC`
      )
      .all(dataset.id) as Array<Record<string, unknown>>;

    let autoTrained = false;
    let autoLoadedArtifact = false;

    if (predList.length === 0) {
      const existingModel = loadModelArtifact<IsolationForestModel>(
        MODELS_DIR,
        `dataset_${dataset.id}_isolation_forest.json`
      );
      if (existingModel) {
        // Load saved Isolation Forest model and score all historical samples live
        autoLoadedArtifact = true;
        const now = new Date().toISOString();
        const insertPred = db.prepare(`
          INSERT INTO prediction_history (
            dataset_id, row_idx, timestamp, model_name, classification,
            anomaly_score, rule_flagged, rf_prediction, rf_confidence,
            top_sensor, top_sensor_value, explanation, contributions_json,
            sensors_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?, ?, ?, ?, ?)
        `);
        db.exec('BEGIN TRANSACTION;');
        try {
          for (const s of samples) {
            const scored = scoreIsolationForest(existingModel, s);
            const topVal = Number.isFinite(s.sensors[scored.topSensor]) ? s.sensors[scored.topSensor] : null;
            insertPred.run(
              dataset.id,
              s.rowIdx,
              s.timestamp,
              'Isolation Forest (Loaded Artifact)',
              scored.isAnomaly ? 'Anomalous' : 'Normal',
              scored.score,
              scored.topSensor,
              topVal,
              scored.explanation,
              JSON.stringify(scored.contributions),
              JSON.stringify(s.sensors),
              now
            );
          }
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
        predList = db
          .prepare(
            `SELECT id, row_idx, timestamp, classification, anomaly_score, top_sensor, top_sensor_value, explanation, contributions_json, sensors_json
             FROM prediction_history WHERE dataset_id = ? ORDER BY timestamp ASC`
          )
          .all(dataset.id) as Array<Record<string, unknown>>;
      } else {
        // Sufficient valid sensor data exists: train Isolation Forest + Rule Baseline automatically
        try {
          trainAndPersistModels(db, dataset, {}, 'Auto-Train (Machine Health)');
          autoTrained = true;
          predList = db
            .prepare(
              `SELECT id, row_idx, timestamp, classification, anomaly_score, top_sensor, top_sensor_value, explanation, contributions_json, sensors_json
               FROM prediction_history WHERE dataset_id = ? ORDER BY timestamp ASC`
            )
            .all(dataset.id) as Array<Record<string, unknown>>;
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Unable to train Isolation Forest on this dataset.';
          const last = samples[samples.length - 1];
          res.json({
            datasetLoaded: true,
            datasetName: dataset.fileName,
            datasetTotalRecords: dataset.totalRecords,
            status: 'Insufficient Evidence',
            unscoredReason: reason,
            message: reason,
            record: last
              ? {
                  timestamp: last.timestamp,
                  rowIdx: last.rowIdx,
                  anomalyScore: null,
                  classification: 'Insufficient Evidence',
                  topSensor: 'N/A',
                  explanation: reason,
                  contributions: [],
                  sensors: last.sensors,
                }
              : null,
            modelInfo: null,
            availableTimestamps: samples.slice(-100).map((s) => s.timestamp),
            anomalousTimestamps: [],
            history: [],
          });
          return;
        }
      }
    }

    const isoModel = loadModelArtifact<IsolationForestModel>(
      MODELS_DIR,
      `dataset_${dataset.id}_isolation_forest.json`
    );
    const modelComparison = loadModelComparison(db, dataset.id);
    const isoRun = modelComparison.find((m) => m.modelKey === 'isolation_forest');
    const rfRun = modelComparison.find((m) => m.modelKey === 'random_forest');
    const intervals = loadFailureIntervals(db);

    const targetTs = typeof req.query.timestamp === 'string' ? req.query.timestamp : null;
    let chosenIdx = predList.length - 1;
    if (targetTs) {
      const exactIdx = predList.findIndex((p) => String(p.timestamp) === targetTs);
      if (exactIdx >= 0) chosenIdx = exactIdx;
      else {
        const afterIdx = predList.findIndex((p) => String(p.timestamp) >= targetTs);
        if (afterIdx >= 0) chosenIdx = afterIdx;
      }
    }

    const chosen = predList[chosenIdx];
    const windowStart = Math.max(0, chosenIdx - 40);
    const windowEnd = Math.min(predList.length, chosenIdx + 10);
    const history = predList.slice(windowStart, windowEnd).map((p) => ({
      timestamp: String(p.timestamp),
      anomalyScore: Number(p.anomaly_score),
      classification: String(p.classification),
      sensors: JSON.parse(String(p.sensors_json)),
    }));

    const scoreVal = Number(chosen.anomaly_score);
    const validScore = Number.isFinite(scoreVal);
    const status: 'Normal' | 'Anomalous' | 'Insufficient Evidence' = !validScore
      ? 'Insufficient Evidence'
      : String(chosen.classification) === 'Anomalous'
        ? 'Anomalous'
        : 'Normal';

    // Collect every anomalous timestamp (sorted by highest score first)
    const anomalousTimestamps = predList
      .filter((p) => String(p.classification) === 'Anomalous')
      .map((p) => ({
        timestamp: String(p.timestamp),
        score: Number(p.anomaly_score),
        topSensor: String(p.top_sensor),
      }))
      .sort((a, b) => b.score - a.score);

    // Pick evenly spaced timestamps + include ALL anomalous timestamps + final timestamp
    const tsSet = new Set<string>();
    const tsStep = Math.max(1, Math.floor(predList.length / 80));
    for (let i = 0; i < predList.length; i += tsStep) {
      tsSet.add(String(predList[i].timestamp));
    }
    for (const anom of anomalousTimestamps) {
      tsSet.add(anom.timestamp);
    }
    tsSet.add(String(predList[predList.length - 1].timestamp));
    const availableTimestamps = Array.from(tsSet).sort((a, b) => a.localeCompare(b));

    res.json({
      datasetLoaded: true,
      datasetName: dataset.fileName,
      datasetTotalRecords: dataset.totalRecords,
      status,
      unscoredReason: validScore ? null : 'Stored anomaly score for the selected observation is missing or non-numeric.',
      message: validScore
        ? String(chosen.explanation)
        : 'Unable to calculate a valid anomaly score for the selected timestamp.',
      record: {
        timestamp: String(chosen.timestamp),
        rowIdx: Number(chosen.row_idx),
        anomalyScore: validScore ? scoreVal : null,
        classification: status,
        topSensor: String(chosen.top_sensor),
        topSensorValue: chosen.top_sensor_value !== null ? Number(chosen.top_sensor_value) : null,
        explanation: String(chosen.explanation),
        contributions: JSON.parse(String(chosen.contributions_json)),
        sensors: JSON.parse(String(chosen.sensors_json)),
      },
      modelInfo: {
        modelName: 'Isolation Forest (Unsupervised)',
        status: isoRun?.status ?? (isoModel ? 'trained' : 'not_trained'),
        threshold: isoModel?.threshold ?? (typeof isoRun?.parameters?.threshold === 'number' ? isoRun.parameters.threshold : null),
        nTrees: isoModel?.nTrees ?? (typeof isoRun?.parameters?.nTrees === 'number' ? isoRun.parameters.nTrees : settings.nTrees),
        maxSamples: isoModel?.maxSamples ?? (typeof isoRun?.parameters?.maxSamples === 'number' ? isoRun.parameters.maxSamples : settings.maxSamples),
        contaminationRate:
          typeof isoRun?.parameters?.contaminationRate === 'number'
            ? isoRun.parameters.contaminationRate
            : settings.contaminationRate,
        features: isoModel?.features ?? (Array.isArray(isoRun?.parameters?.features) ? isoRun.parameters.features : usableFeatures),
        trainingPeriod: isoRun?.trainingPeriod ?? null,
        trainingRows: isoRun?.trainingRows ?? null,
        testingRows: isoRun?.testingRows ?? null,
        totalScored: predList.length,
        totalAnomalies: anomalousTimestamps.length,
        trainedAt: isoModel?.trainedAt ?? isoRun?.trainedAt ?? null,
        loadSource: autoTrained ? 'auto_trained' : autoLoadedArtifact ? 'loaded_artifact' : 'cached_predictions',
        rfStatus: rfRun?.status ?? 'insufficient_evidence',
        failureIntervalCount: intervals.length,
      },
      availableTimestamps,
      anomalousTimestamps,
      history,
    });
  });

  // ---- Alert Management ----
  router.get('/alerts', (req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    if (!dataset) {
      res.json({ alerts: [], counts: { total: 0, open: 0, acknowledged: 0, resolved: 0, critical: 0, high: 0 } });
      return;
    }

    let sql = 'SELECT * FROM alerts WHERE dataset_id = ?';
    const params: Array<string | number> = [dataset.id];
    if (typeof req.query.severity === 'string' && req.query.severity !== 'All') {
      sql += ' AND severity = ?';
      params.push(req.query.severity);
    }
    if (typeof req.query.status === 'string' && req.query.status !== 'All') {
      sql += ' AND status = ?';
      params.push(req.query.status);
    }
    if (typeof req.query.startDate === 'string' && req.query.startDate) {
      sql += ' AND timestamp >= ?';
      params.push(`${req.query.startDate} 00:00:00`);
    }
    if (typeof req.query.endDate === 'string' && req.query.endDate) {
      sql += ' AND timestamp <= ?';
      params.push(`${req.query.endDate} 23:59:59`);
    }
    sql += ' ORDER BY anomaly_score DESC, timestamp DESC';

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    const allRows = db
      .prepare('SELECT severity, status FROM alerts WHERE dataset_id = ?')
      .all(dataset.id) as Array<{ severity: string; status: string }>;

    res.json({
      alerts: rows.map(mapAlertRow),
      counts: {
        total: allRows.length,
        open: allRows.filter((a) => a.status === 'Open').length,
        acknowledged: allRows.filter((a) => a.status === 'Acknowledged').length,
        resolved: allRows.filter((a) => a.status === 'Resolved').length,
        critical: allRows.filter((a) => a.severity === 'Critical').length,
        high: allRows.filter((a) => a.severity === 'High').length,
      },
    });
  });

  router.patch('/alerts/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Alert not found.' });
      return;
    }
    const { status, technicianComment } = req.body ?? {};
    const validStatuses = ['Open', 'Acknowledged', 'Resolved'];
    const newStatus = validStatuses.includes(String(status)) ? String(status) : String(existing.status);
    const newComment =
      typeof technicianComment === 'string' ? technicianComment : String(existing.technician_comment ?? '');
    const now = new Date().toISOString();
    const ackAt = newStatus === 'Acknowledged' || newStatus === 'Resolved' ? String(existing.acknowledged_at ?? now) : null;
    const resAt = newStatus === 'Resolved' ? now : null;

    db.prepare(
      `UPDATE alerts SET status = ?, technician_comment = ?, acknowledged_at = ?, resolved_at = ? WHERE id = ?`
    ).run(newStatus, newComment, ackAt, resAt, id);

    logAudit(
      db,
      'ALERT_UPDATED',
      'alerts',
      id,
      `Status → ${newStatus}${newComment ? ` · Comment: "${newComment.slice(0, 80)}"` : ''}`
    );

    recalculateInspectionSchedule(db, undefined, 'Alert Update');

    const updated = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ alert: mapAlertRow(updated) });
  });

  // ---- Maintenance Management (Explicitly User-Entered!) ----
  router.get('/maintenance', (_req: Request, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM maintenance_records ORDER BY maintenance_date DESC, id DESC')
      .all() as Array<Record<string, unknown>>;
    res.json({ records: rows.map(mapMaintenanceRow) });
  });

  router.post('/maintenance', (req: Request, res: Response) => {
    const db = getDb();
    const { maintenanceDate, equipmentName, category, workDescription, technicianNotes, status } = req.body ?? {};
    if (!maintenanceDate || !equipmentName || !category || !workDescription) {
      res.status(400).json({ error: 'maintenanceDate, equipmentName, category, and workDescription are required.' });
      return;
    }
    const validStatus = ['Pending', 'In Progress', 'Completed'].includes(String(status))
      ? String(status)
      : 'Pending';
    const now = new Date().toISOString();

    const info = db
      .prepare(
        `INSERT INTO maintenance_records
         (maintenance_date, equipment_name, category, work_description, technician_notes, status, data_origin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'User-entered information', ?, ?)`
      )
      .run(
        String(maintenanceDate).slice(0, 19),
        String(equipmentName).trim(),
        String(category).trim(),
        String(workDescription).trim(),
        String(technicianNotes ?? '').trim(),
        validStatus,
        now,
        now
      );

    const id = Number(info.lastInsertRowid);
    logAudit(
      db,
      'MAINTENANCE_LOGGED',
      'maintenance_records',
      id,
      `User-entered maintenance boundary on ${maintenanceDate} (${equipmentName} · ${category} · ${validStatus}). Never treated as original MetroPT-3 record.`
    );
    const created = db.prepare('SELECT * FROM maintenance_records WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ record: mapMaintenanceRow(created) });
  });

  router.patch('/maintenance/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM maintenance_records WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Maintenance record not found.' });
      return;
    }
    const status = ['Pending', 'In Progress', 'Completed'].includes(String(req.body?.status))
      ? String(req.body.status)
      : String(existing.status);
    const technicianNotes =
      typeof req.body?.technicianNotes === 'string'
        ? req.body.technicianNotes
        : String(existing.technician_notes ?? '');
    const now = new Date().toISOString();

    db.prepare('UPDATE maintenance_records SET status = ?, technician_notes = ?, updated_at = ? WHERE id = ?').run(
      status,
      technicianNotes,
      now,
      id
    );
    logAudit(db, 'MAINTENANCE_UPDATED', 'maintenance_records', id, `Status updated to ${status}.`);
    const updated = db.prepare('SELECT * FROM maintenance_records WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ record: mapMaintenanceRow(updated) });
  });

  router.delete('/maintenance/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    db.prepare('DELETE FROM maintenance_records WHERE id = ?').run(id);
    logAudit(db, 'MAINTENANCE_DELETED', 'maintenance_records', id, `Deleted user-entered maintenance record #${id}.`);
    res.json({ deleted: true });
  });

  // ---- AT-01: Maintenance Reset Pre/Post Comparison ----
  router.get('/acceptance/at01/:maintenanceId', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.maintenanceId);
    const windowHours = Math.max(1, Math.min(720, Number(req.query.windowHours ?? 48)));
    const recRow = db.prepare('SELECT * FROM maintenance_records WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!recRow) {
      res.status(404).json({ error: 'Maintenance record not found.' });
      return;
    }
    const record = mapMaintenanceRow(recRow);
    const dataset = getActiveDataset(db);
    if (!dataset) {
      res.json({
        maintenanceRecord: record,
        windowHours,
        preCount: 0,
        postCount: 0,
        comparisons: [],
        disclaimer:
          'No MetroPT-3 dataset is currently loaded. Upload a dataset to compare real pre- and post-maintenance sensor measurements.',
      } satisfies MaintenanceImpactResult);
      return;
    }

    const boundaryStr = record.maintenanceDate.replace('T', ' ');
    const boundaryMs = Date.parse(
      boundaryStr.length === 10 ? `${boundaryStr}T12:00:00Z` : `${boundaryStr}Z`
    );
    const windowMs = windowHours * 60 * 60 * 1000;
    const samples = loadSampleRows(db, dataset.id);

    const preRows = samples.filter((s) => s.tsMs < boundaryMs && s.tsMs >= boundaryMs - windowMs);
    const postRows = samples.filter((s) => s.tsMs >= boundaryMs && s.tsMs <= boundaryMs + windowMs);

    const calcStats = (rows: SampleRow[], col: string) => {
      const vals = rows.map((r) => r.sensors[col]).filter((v) => Number.isFinite(v));
      if (vals.length === 0) return { mean: null, std: null };
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const std =
        vals.length > 1
          ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (vals.length - 1))
          : 0;
      return { mean: Number(mean.toFixed(4)), std: Number(std.toFixed(4)) };
    };

    const comparisons = dataset.sensorColumns.slice(0, 8).map((sensor) => {
      const pre = calcStats(preRows, sensor);
      const post = calcStats(postRows, sensor);
      const delta =
        pre.mean !== null && post.mean !== null ? Number((post.mean - pre.mean).toFixed(4)) : null;
      const percentChange =
        pre.mean !== null && post.mean !== null && Math.abs(pre.mean) > 1e-6
          ? Number((((post.mean - pre.mean) / Math.abs(pre.mean)) * 100).toFixed(2))
          : null;
      return { sensor, preMean: pre.mean, postMean: post.mean, delta, percentChange, preStd: pre.std, postStd: post.std };
    });

    logAudit(
      db,
      'AT01_EXECUTED',
      'maintenance_records',
      id,
      `Pre/post boundary comparison (${windowHours}h window): ${preRows.length} pre, ${postRows.length} post record(s).`
    );

    res.json({
      maintenanceRecord: record,
      windowHours,
      preCount: preRows.length,
      postCount: postRows.length,
      comparisons,
      disclaimer:
        'This boundary is marked from user-entered maintenance information (not original MetroPT-3 maintenance logs). Sensor measurements are compared objectively without assuming any reading resets.',
    } satisfies MaintenanceImpactResult);
  });

  // ---- AT-02: New Machine / Insufficient Evidence Check ----
  router.post('/acceptance/at02', (req: Request, res: Response) => {
    const db = getDb();
    const machineName = String(req.body?.machineName ?? 'Unregistered Workshop Machine').trim();
    const historicalRows = Number(req.body?.historicalRows ?? 0);
    const settings = getAppSettings(db);
    const isMetroPt3 = /metropt|compressor/i.test(machineName) && historicalRows >= settings.minHistoryForPrediction;
    const sufficient = historicalRows >= settings.minHistoryForPrediction;

    const result = {
      machineName,
      historicalRows,
      minimumRequiredRows: settings.minHistoryForPrediction,
      status: sufficient ? 'Sufficient Historical Sample' : 'Insufficient Evidence',
      predictionAllowed: sufficient && isMetroPt3,
      confidenceScore: null,
      message: sufficient
        ? isMetroPt3
          ? 'Asset matches the single compressor history represented by MetroPT-3.'
          : 'MetroPT-3 contains data for a single industrial air compressor only. Do not transfer this model directly to a different machine without machine-specific training history.'
        : 'Insufficient historical evidence for a reliable prediction.',
      limitation:
        'MetroPT-3 represents a single industrial air compressor unit. This system never fabricates machine histories or outputs confident failure predictions without adequate historical data.',
    };

    logAudit(
      db,
      'AT02_EXECUTED',
      'acceptance_test',
      'AT-02',
      `Checked "${machineName}" with ${historicalRows} row(s) (min ${settings.minHistoryForPrediction}) → ${result.status}.`
    );
    res.json(result);
  });

  // ---- Inspection Scheduling & AT-03 ----
  router.get('/scheduling', (_req: Request, res: Response) => {
    const db = getDb();
    res.json(getCurrentScheduleSummary(db));
  });

  router.post('/scheduling/recalculate', (req: Request, res: Response) => {
    const db = getDb();
    const summary = recalculateInspectionSchedule(
      db,
      {
        availableTechnicians:
          req.body?.availableTechnicians !== undefined ? Number(req.body.availableTechnicians) : undefined,
        hoursPerTechnician:
          req.body?.hoursPerTechnician !== undefined ? Number(req.body.hoursPerTechnician) : undefined,
        inspectionDurationHours:
          req.body?.inspectionDurationHours !== undefined ? Number(req.body.inspectionDurationHours) : undefined,
        dailyCapacityTasks:
          req.body?.dailyCapacityTasks !== undefined ? Number(req.body.dailyCapacityTasks) : undefined,
        priorityMode: req.body?.priorityMode,
      },
      'Operator'
    );
    res.json(summary);
  });

  router.patch('/scheduling/task/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    const valid = ['Scheduled', 'Completed', 'Deferred', 'Missed'];
    if (!valid.includes(String(req.body?.status))) {
      res.status(400).json({ error: 'Invalid task status.' });
      return;
    }
    db.prepare('UPDATE inspection_schedule SET status = ?, updated_at = ? WHERE id = ?').run(
      String(req.body.status),
      new Date().toISOString(),
      id
    );
    logAudit(db, 'TASK_STATUS_UPDATED', 'inspection_schedule', id, `Task #${id} marked ${req.body.status}.`);
    res.json(getCurrentScheduleSummary(db));
  });

  // ---- Reports & Analytics ----
  router.get('/reports/summary', (_req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    const intervals = loadFailureIntervals(db);
    const maintenance = (
      db.prepare('SELECT * FROM maintenance_records ORDER BY maintenance_date DESC').all() as Array<
        Record<string, unknown>
      >
    ).map(mapMaintenanceRow);
    const schedule = getCurrentScheduleSummary(db);
    const settings = getAppSettings(db);

    if (!dataset) {
      res.json({
        generatedAt: new Date().toISOString(),
        datasetLoaded: false,
        dataset: null,
        modelComparison: [],
        failureIntervals: intervals,
        alertSummary: { total: 0, bySeverity: {}, byStatus: {} },
        maintenance,
        schedule,
        settings,
      });
      return;
    }

    const alerts = db
      .prepare('SELECT severity, status FROM alerts WHERE dataset_id = ?')
      .all(dataset.id) as Array<{ severity: string; status: string }>;

    const bySeverity: Record<string, number> = { Critical: 0, High: 0, Medium: 0, Low: 0 };
    const byStatus: Record<string, number> = { Open: 0, Acknowledged: 0, Resolved: 0 };
    for (const a of alerts) {
      bySeverity[a.severity] = (bySeverity[a.severity] ?? 0) + 1;
      byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;
    }

    res.json({
      generatedAt: new Date().toISOString(),
      datasetLoaded: true,
      dataset,
      modelComparison: loadModelComparison(db, dataset.id),
      failureIntervals: intervals,
      alertSummary: { total: alerts.length, bySeverity, byStatus },
      maintenance,
      schedule,
      settings,
    });
  });

  router.get('/reports/export/csv', (_req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    const lines: string[] = [];
    lines.push('Section,Metric,Value,Notes');
    lines.push(
      `Project,Application,Workshop Machine Failure Forecaster,Historical operational dataset – MetroPT-3`
    );
    lines.push(`Project,Generated At,${escapeCsvValue(new Date().toISOString())},`);
    if (dataset) {
      lines.push(`Dataset,File Name,${escapeCsvValue(dataset.fileName)},`);
      lines.push(`Dataset,Total Records,${dataset.totalRecords},Exact row count from uploaded CSV`);
      lines.push(`Dataset,Columns,${dataset.columnCount},`);
      lines.push(`Dataset,Date Range,${escapeCsvValue(`${dataset.startTimestamp ?? 'N/A'} to ${dataset.endTimestamp ?? 'N/A'}`)},`);
      lines.push(`Dataset,Data Quality Score,${dataset.qualityScore}%,Transparent weighted rule score`);
      lines.push(`Dataset,Missing Cells,${dataset.totalMissingCells},Preserved without fabrication`);
      lines.push(`Dataset,Duplicate Rows,${dataset.duplicateRowCount},`);
      for (const col of dataset.columns) {
        if (col.dataType === 'numeric' || col.dataType === 'binary') {
          lines.push(
            `Sensor Statistics,${escapeCsvValue(col.name)},mean=${col.mean ?? 'N/A'} std=${col.std ?? 'N/A'} min=${col.min ?? 'N/A'} max=${col.max ?? 'N/A'},skew=${col.skewness ?? 'N/A'} kurtosis=${col.kurtosis ?? 'N/A'} missing=${col.missingCount}`
          );
        }
      }
      const models = loadModelComparison(db, dataset.id);
      for (const m of models) {
        lines.push(
          `Model Comparison,${escapeCsvValue(m.modelName)},status=${m.status} anomalies=${m.detectedAnomalies} precision=${m.precision ?? 'N/A'} recall=${m.recall ?? 'N/A'} f1=${m.f1Score ?? 'N/A'},${escapeCsvValue(m.limitations)}`
        );
      }
    } else {
      lines.push(`Dataset,Status,No CSV dataset uploaded,`);
    }

    const alerts = dataset
      ? (db.prepare('SELECT timestamp, severity, sensor_parameter, observed_value, status, anomaly_score FROM alerts WHERE dataset_id = ?').all(dataset.id) as Array<Record<string, unknown>>)
      : [];
    for (const a of alerts) {
      lines.push(
        `Alert,${escapeCsvValue(a.timestamp)},${escapeCsvValue(`${a.severity} | ${a.sensor_parameter} | ${a.status}`)},value=${a.observed_value ?? 'N/A'} score=${a.anomaly_score ?? 'N/A'}`
      );
    }

    logAudit(db, 'REPORT_CSV_EXPORTED', 'reports', dataset?.id ?? null, 'Exported comprehensive CSV summary report.');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="workshop_failure_forecaster_report.csv"');
    res.send(lines.join('\n'));
  });

  // ---- Settings & Audit Logs ----
  router.get('/settings', (_req: Request, res: Response) => {
    const db = getDb();
    const dataset = getActiveDataset(db);
    res.json({
      settings: getAppSettings(db),
      availability: getCurrentScheduleSummary(db).availability,
      datasetSummary: dataset
        ? {
            fileName: dataset.fileName,
            totalRecords: dataset.totalRecords,
            columnCount: dataset.columnCount,
            sensorColumns: dataset.sensorColumns,
            startTimestamp: dataset.startTimestamp,
            endTimestamp: dataset.endTimestamp,
          }
        : null,
    });
  });

  router.put('/settings', (req: Request, res: Response) => {
    const db = getDb();
    const allowed: Record<string, unknown> = {};
    const body = req.body ?? {};
    if (typeof body.contaminationRate === 'number')
      allowed.contaminationRate = Math.max(0.005, Math.min(0.25, body.contaminationRate));
    if (typeof body.ruleStdMultiplier === 'number')
      allowed.ruleStdMultiplier = Math.max(1.5, Math.min(6, body.ruleStdMultiplier));
    if (typeof body.nTrees === 'number') allowed.nTrees = Math.max(20, Math.min(200, Math.round(body.nTrees)));
    if (typeof body.maxSamples === 'number')
      allowed.maxSamples = Math.max(32, Math.min(1024, Math.round(body.maxSamples)));
    if (typeof body.randomSeed === 'number') allowed.randomSeed = Math.round(body.randomSeed);
    if (typeof body.trainSplitRatio === 'number')
      allowed.trainSplitRatio = Math.max(0.5, Math.min(0.85, body.trainSplitRatio));
    if (typeof body.minHistoryForPrediction === 'number')
      allowed.minHistoryForPrediction = Math.max(30, Math.round(body.minHistoryForPrediction));
    if (typeof body.criticalScoreThreshold === 'number')
      allowed.criticalScoreThreshold = Math.max(0.5, Math.min(0.99, body.criticalScoreThreshold));
    if (typeof body.highScoreThreshold === 'number')
      allowed.highScoreThreshold = Math.max(0.45, Math.min(0.95, body.highScoreThreshold));
    if (typeof body.mediumScoreThreshold === 'number')
      allowed.mediumScoreThreshold = Math.max(0.4, Math.min(0.9, body.mediumScoreThreshold));
    if (Array.isArray(body.selectedFeatures))
      allowed.selectedFeatures = body.selectedFeatures.map(String);

    const updated = updateAppSettings(db, allowed);
    res.json({ settings: updated });
  });

  router.get('/audit-logs', (_req: Request, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 120')
      .all() as Array<Record<string, unknown>>;
    res.json({
      logs: rows.map((r) => ({
        id: Number(r.id),
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: r.entity_id ? String(r.entity_id) : null,
        details: String(r.details),
        actor: String(r.actor),
        createdAt: String(r.created_at),
      })),
    });
  });

  return router;
}

function mapPredictionRow(r: Record<string, unknown>): PredictionRecord {
  return {
    id: Number(r.id),
    datasetId: Number(r.dataset_id),
    rowIdx: Number(r.row_idx),
    timestamp: String(r.timestamp),
    modelName: String(r.model_name),
    classification: String(r.classification) as PredictionRecord['classification'],
    anomalyScore: Number(r.anomaly_score),
    ruleFlagged: Boolean(r.rule_flagged),
    rfPrediction: r.rf_prediction !== null ? Number(r.rf_prediction) : null,
    rfConfidence: r.rf_confidence !== null ? Number(r.rf_confidence) : null,
    topSensor: String(r.top_sensor),
    topSensorValue: r.top_sensor_value !== null ? Number(r.top_sensor_value) : null,
    explanation: String(r.explanation),
    contributions: JSON.parse(String(r.contributions_json)),
    sensors: JSON.parse(String(r.sensors_json)),
    createdAt: String(r.created_at),
  };
}

function mapAlertRow(r: Record<string, unknown>): AlertRecord {
  return {
    id: Number(r.id),
    datasetId: Number(r.dataset_id),
    predictionId: r.prediction_id !== null ? Number(r.prediction_id) : null,
    timestamp: String(r.timestamp),
    severity: String(r.severity) as AlertRecord['severity'],
    sensorParameter: String(r.sensor_parameter),
    observedValue: r.observed_value !== null ? Number(r.observed_value) : null,
    detectedCondition: String(r.detected_condition),
    anomalyScore: r.anomaly_score !== null ? Number(r.anomaly_score) : null,
    modelSource: String(r.model_source),
    explanation: String(r.explanation),
    recommendedInspection: String(r.recommended_inspection),
    status: String(r.status) as AlertRecord['status'],
    technicianComment: String(r.technician_comment ?? ''),
    acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    createdAt: String(r.created_at),
  };
}

function mapMaintenanceRow(r: Record<string, unknown>): MaintenanceRecord {
  return {
    id: Number(r.id),
    maintenanceDate: String(r.maintenance_date),
    equipmentName: String(r.equipment_name),
    category: String(r.category),
    workDescription: String(r.work_description),
    technicianNotes: String(r.technician_notes ?? ''),
    status: String(r.status) as MaintenanceRecord['status'],
    dataOrigin: 'User-entered information',
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}
