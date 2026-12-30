import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AppSettings,
  RECOMMENDED_ANALOG_FEATURES,
  TechnicianAvailability,
} from '../types/index.ts';

const ROOT_DIR = process.cwd();
export const DB_DIR = path.resolve(ROOT_DIR, 'database');
export const DATA_DIR = path.resolve(ROOT_DIR, 'data');
export const RAW_DATA_DIR = path.resolve(DATA_DIR, 'raw');
export const PROCESSED_DATA_DIR = path.resolve(DATA_DIR, 'processed');
export const MODELS_DIR = path.resolve(ROOT_DIR, 'machine_learning', 'saved_models');

for (const dir of [DB_DIR, DATA_DIR, RAW_DATA_DIR, PROCESSED_DATA_DIR, MODELS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const DEFAULT_DB_PATH = path.resolve(DB_DIR, 'forecaster.db');

export const DEFAULT_SETTINGS: AppSettings = {
  contaminationRate: 0.03,
  ruleStdMultiplier: 3.0,
  nTrees: 80,
  maxSamples: 256,
  randomSeed: 42,
  trainSplitRatio: 0.7,
  minHistoryForPrediction: 500,
  criticalScoreThreshold: 0.72,
  highScoreThreshold: 0.64,
  mediumScoreThreshold: 0.56,
  selectedFeatures: [...RECOMMENDED_ANALOG_FEATURES],
  datasetAttribution:
    'MetroPT-3 Air Compressor Dataset (Veloso et al., 2022; Davari et al., 2021). University of Porto / UCI Machine Learning Repository. Licensed under CC BY 4.0.',
  disclaimerAccepted: true,
};

let dbInstance: DatabaseSync | null = null;
let currentDbPath = DEFAULT_DB_PATH;

export function getDb(dbPath: string = currentDbPath): DatabaseSync {
  if (dbInstance && currentDbPath === dbPath) {
    return dbInstance;
  }
  if (dbInstance) {
    dbInstance.close();
  }
  currentDbPath = dbPath;
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true });
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // ignore if database is not currently in WAL mode
    }
    db.exec('PRAGMA journal_mode = DELETE;');
  }
  initSchema(db);
  dbInstance = db;
  return db;
}

export function resetDbForTests(dbPath: string = ':memory:'): DatabaseSync {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
  return getDb(dbPath);
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dataset_metadata (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_name TEXT NOT NULL,
      original_path TEXT NOT NULL,
      processed_path TEXT,
      uploaded_at TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL,
      total_records INTEGER NOT NULL,
      processed_records INTEGER NOT NULL,
      sampled_records INTEGER NOT NULL,
      column_count INTEGER NOT NULL,
      sensor_columns_json TEXT NOT NULL,
      has_unnamed_index INTEGER NOT NULL DEFAULT 0,
      timestamp_column TEXT,
      start_timestamp TEXT,
      end_timestamp TEXT,
      duplicate_row_count INTEGER NOT NULL DEFAULT 0,
      duplicate_timestamp_count INTEGER NOT NULL DEFAULT 0,
      invalid_timestamp_count INTEGER NOT NULL DEFAULT 0,
      out_of_order_count INTEGER NOT NULL DEFAULT 0,
      total_missing_cells INTEGER NOT NULL DEFAULT 0,
      quality_score REAL NOT NULL,
      quality_breakdown_json TEXT NOT NULL,
      columns_json TEXT NOT NULL,
      preprocessing_log_json TEXT NOT NULL,
      correlation_json TEXT,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS sensor_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dataset_id INTEGER NOT NULL,
      row_idx INTEGER NOT NULL,
      timestamp TEXT NOT NULL,
      sensors_json TEXT NOT NULL,
      FOREIGN KEY (dataset_id) REFERENCES dataset_metadata(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sensor_samples_dataset_row
      ON sensor_samples(dataset_id, row_idx);
    CREATE INDEX IF NOT EXISTS idx_sensor_samples_dataset_ts
      ON sensor_samples(dataset_id, timestamp);

    CREATE TABLE IF NOT EXISTS failure_intervals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      start_timestamp TEXT NOT NULL,
      end_timestamp TEXT NOT NULL,
      component TEXT NOT NULL,
      severity TEXT NOT NULL,
      source_document TEXT NOT NULL,
      verification_status TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dataset_id INTEGER NOT NULL,
      model_key TEXT NOT NULL,
      model_name TEXT NOT NULL,
      learning_type TEXT NOT NULL,
      status TEXT NOT NULL,
      training_period TEXT,
      testing_period TEXT,
      training_rows INTEGER NOT NULL DEFAULT 0,
      testing_rows INTEGER NOT NULL DEFAULT 0,
      detected_anomalies INTEGER NOT NULL DEFAULT 0,
      alert_count INTEGER NOT NULL DEFAULT 0,
      precision_val REAL,
      recall_val REAL,
      f1_val REAL,
      false_alarms_per_day REAL,
      confusion_matrix_json TEXT,
      limitations TEXT NOT NULL,
      explanation TEXT NOT NULL,
      parameters_json TEXT NOT NULL,
      model_artifact_path TEXT,
      trained_at TEXT NOT NULL,
      FOREIGN KEY (dataset_id) REFERENCES dataset_metadata(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS prediction_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dataset_id INTEGER NOT NULL,
      row_idx INTEGER NOT NULL,
      timestamp TEXT NOT NULL,
      model_name TEXT NOT NULL,
      classification TEXT NOT NULL,
      anomaly_score REAL NOT NULL,
      rule_flagged INTEGER NOT NULL DEFAULT 0,
      rf_prediction INTEGER,
      rf_confidence REAL,
      top_sensor TEXT NOT NULL,
      top_sensor_value REAL,
      explanation TEXT NOT NULL,
      contributions_json TEXT NOT NULL,
      sensors_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (dataset_id) REFERENCES dataset_metadata(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_prediction_dataset_ts
      ON prediction_history(dataset_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_prediction_dataset_score
      ON prediction_history(dataset_id, anomaly_score DESC);

    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dataset_id INTEGER NOT NULL,
      prediction_id INTEGER,
      timestamp TEXT NOT NULL,
      severity TEXT NOT NULL,
      sensor_parameter TEXT NOT NULL,
      observed_value REAL,
      detected_condition TEXT NOT NULL,
      anomaly_score REAL,
      model_source TEXT NOT NULL,
      explanation TEXT NOT NULL,
      recommended_inspection TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Open',
      technician_comment TEXT NOT NULL DEFAULT '',
      acknowledged_at TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (dataset_id) REFERENCES dataset_metadata(id) ON DELETE CASCADE,
      FOREIGN KEY (prediction_id) REFERENCES prediction_history(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_alerts_dataset_status
      ON alerts(dataset_id, status, severity);

    CREATE TABLE IF NOT EXISTS maintenance_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      maintenance_date TEXT NOT NULL,
      equipment_name TEXT NOT NULL,
      category TEXT NOT NULL,
      work_description TEXT NOT NULL,
      technician_notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending',
      data_origin TEXT NOT NULL DEFAULT 'User-entered information',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS technician_availability (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      available_technicians INTEGER NOT NULL,
      hours_per_technician REAL NOT NULL,
      inspection_duration_hours REAL NOT NULL,
      daily_capacity_tasks INTEGER NOT NULL,
      priority_mode TEXT NOT NULL DEFAULT 'severity_first',
      effective_date TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inspection_schedule (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alert_id INTEGER,
      title TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      sensor_parameter TEXT NOT NULL,
      severity TEXT NOT NULL,
      anomaly_score REAL NOT NULL DEFAULT 0,
      estimated_hours REAL NOT NULL,
      priority_rank INTEGER NOT NULL,
      assigned_day INTEGER NOT NULL DEFAULT 1,
      assigned_slot TEXT,
      status TEXT NOT NULL,
      deferral_reason TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (alert_id) REFERENCES alerts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'Operator',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS application_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const now = new Date().toISOString();

  // Seed default settings if missing (configuration defaults only, no sensor data)
  const existingSetting = db
    .prepare('SELECT key FROM application_settings WHERE key = ?')
    .get('config');
  if (!existingSetting) {
    db.prepare(
      'INSERT INTO application_settings (key, value_json, updated_at) VALUES (?, ?, ?)'
    ).run('config', JSON.stringify(DEFAULT_SETTINGS), now);
  }

  // Seed default technician capacity config if missing (planning parameters only)
  const existingTech = db
    .prepare('SELECT id FROM technician_availability LIMIT 1')
    .get();
  if (!existingTech) {
    db.prepare(
      `INSERT INTO technician_availability
       (available_technicians, hours_per_technician, inspection_duration_hours, daily_capacity_tasks, priority_mode, effective_date, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(2, 6.0, 1.5, 6, 'severity_first', now.slice(0, 10), now);
  }
}

export function logAudit(
  db: DatabaseSync,
  action: string,
  entityType: string,
  entityId: string | number | null,
  details: string,
  actor = 'Operator'
): void {
  db.prepare(
    `INSERT INTO audit_logs (action, entity_type, entity_id, details, actor, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(action, entityType, entityId !== null ? String(entityId) : null, details, actor, new Date().toISOString());
}

export function getAppSettings(db: DatabaseSync): AppSettings {
  const row = db
    .prepare('SELECT value_json FROM application_settings WHERE key = ?')
    .get('config') as { value_json: string } | undefined;
  if (!row) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(row.value_json);
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function updateAppSettings(db: DatabaseSync, patch: Partial<AppSettings>): AppSettings {
  const merged: AppSettings = { ...getAppSettings(db), ...patch };
  db.prepare(
    `INSERT INTO application_settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run('config', JSON.stringify(merged), new Date().toISOString());
  logAudit(db, 'SETTINGS_UPDATED', 'application_settings', 'config', `Updated settings keys: ${Object.keys(patch).join(', ')}`);
  return merged;
}

export function getTechnicianAvailability(db: DatabaseSync): TechnicianAvailability {
  const row = db
    .prepare('SELECT * FROM technician_availability ORDER BY id DESC LIMIT 1')
    .get() as Record<string, unknown> | undefined;
  if (!row) {
    const now = new Date().toISOString();
    return {
      id: 1,
      availableTechnicians: 2,
      hoursPerTechnician: 6,
      inspectionDurationHours: 1.5,
      dailyCapacityTasks: 6,
      priorityMode: 'severity_first',
      effectiveDate: now.slice(0, 10),
      updatedAt: now,
    };
  }
  return {
    id: Number(row.id),
    availableTechnicians: Number(row.available_technicians),
    hoursPerTechnician: Number(row.hours_per_technician),
    inspectionDurationHours: Number(row.inspection_duration_hours),
    dailyCapacityTasks: Number(row.daily_capacity_tasks),
    priorityMode: String(row.priority_mode) as TechnicianAvailability['priorityMode'],
    effectiveDate: String(row.effective_date),
    updatedAt: String(row.updated_at),
  };
}
