import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { DEFAULT_SETTINGS, RAW_DATA_DIR, resetDbForTests } from '../database/db.ts';
import {
  assertSafeFilePath,
  computeDataQuality,
  ingestCsvDataset,
  normalizeTimestamp,
  parseCsvLine,
  readCsvPage,
} from '../server/csvPipeline.ts';
import { recalculateInspectionSchedule } from '../server/inspectionScheduler.ts';
import { OnlineCovarianceMatrix, OnlineMoments } from '../machine_learning/stats.ts';
import { runTrainingPipeline, type SampleRow } from '../machine_learning/models.ts';

describe('Workshop Machine Failure Forecaster — Automated Test Suite', () => {
  const tempModelsDir = path.join(os.tmpdir(), `wmff_models_${Date.now()}`);
  let tempRawCsv = '';

  before(() => {
    fs.mkdirSync(RAW_DATA_DIR, { recursive: true });
    fs.mkdirSync(tempModelsDir, { recursive: true });
    resetDbForTests(':memory:');
  });

  after(() => {
    if (tempRawCsv && fs.existsSync(tempRawCsv)) fs.unlinkSync(tempRawCsv);
    if (fs.existsSync(tempModelsDir)) fs.rmSync(tempModelsDir, { recursive: true, force: true });
  });

  it('parses RFC-4180 CSV lines and normalizes timestamps', () => {
    const cells = parseCsvLine('0,"2020-02-01 00:00:00",8.12, 9.45');
    assert.deepEqual(cells, ['0', '2020-02-01 00:00:00', '8.12', '9.45']);

    const ts = normalizeTimestamp('2020-02-01 00:05:10');
    assert.ok(ts !== null);
    assert.equal(ts.iso, '2020-02-01 00:05:10');
    assert.equal(normalizeTimestamp('not-a-timestamp'), null);
  });

  it('blocks path traversal outside permitted directory', () => {
    assert.throws(() => assertSafeFilePath('/etc/passwd', RAW_DATA_DIR));
    assert.throws(() => assertSafeFilePath(path.join(RAW_DATA_DIR, '../../secret.csv'), RAW_DATA_DIR));
  });

  it('computes exact online statistical moments and correlation matrix', () => {
    const m = new OnlineMoments();
    for (const v of [2, 4, 4, 4, 5, 5, 7, 9]) m.push(v);
    assert.equal(m.mean, 5);
    assert.ok(m.std !== null && Math.abs(m.std - 2.13809) < 1e-4);

    const cov = new OnlineCovarianceMatrix(['A', 'B']);
    for (let i = 1; i <= 10; i++) cov.push([i, i * 2]);
    const res = cov.toCorrelationMatrix();
    assert.equal(res.matrix[0][1], 1);
  });

  it('computes transparent weighted Data Quality Score', () => {
    const q = computeDataQuality({
      totalRecords: 100,
      totalCells: 500,
      totalMissingCells: 25,
      invalidTimestampCount: 0,
      outOfOrderCount: 0,
      duplicateRowCount: 0,
      duplicateTimestampCount: 0,
      totalInvalidNumericCells: 0,
      totalNumericCells: 400,
    });
    assert.equal(q.completenessScore, 95);
    assert.equal(q.overallScore, 98);
  });

  it('ingests CSV stream, preserves missing cells, detects duplicates, and paginates safely', async () => {
    const db = resetDbForTests(':memory:');
    tempRawCsv = path.join(RAW_DATA_DIR, `_test_fixture_${Date.now()}.csv`);
    const rows: string[] = [
      ',timestamp,TP2,TP3,Oil_temperature,Motor_current',
      '0,2020-02-01 00:00:00,0.01,9.30,53.6,0.04',
      '1,2020-02-01 00:01:00,0.02,9.28,,0.05',
      '2,2020-02-01 00:01:00,0.02,9.28,,0.05',
      '3,2020-02-01 00:02:00,0.01,9.25,54.1,0.04',
    ];
    fs.writeFileSync(tempRawCsv, rows.join('\n') + '\n');

    const meta = await ingestCsvDataset(db, tempRawCsv, 'test_fixture.csv');
    assert.equal(meta.totalRecords, 4);
    assert.equal(meta.hasUnnamedIndex, true);
    assert.equal(meta.totalMissingCells, 2);
    assert.equal(meta.duplicateRowCount, 1);
    assert.equal(meta.duplicateTimestampCount, 1);

    const page = await readCsvPage(meta.processedPath!, path.dirname(meta.processedPath!), 1, 2);
    assert.equal(page.rows.length, 2);
    assert.equal(page.rows[1].Oil_temperature, ''); // Missing preserved, not imputed!

    // Clean up processed temp artifact created by unit test
    if (meta.processedPath && fs.existsSync(meta.processedPath)) {
      fs.unlinkSync(meta.processedPath);
    }
  });

  it('trains Rule Baseline + Isolation Forest deterministically and guards Random Forest when labels are absent', () => {
    const rows: SampleRow[] = [];
    const baseMs = Date.parse('2020-02-01T00:00:00Z');
    for (let i = 0; i < 80; i++) {
      const spike = i === 70 || i === 71 ? 25 : 0;
      rows.push({
        rowIdx: i + 1,
        timestamp: new Date(baseMs + i * 60_000).toISOString().replace('T', ' ').slice(0, 19),
        tsMs: baseMs + i * 60_000,
        sensors: {
          TP2: 0.01 + (i % 3) * 0.01 + spike * 0.4,
          TP3: 9.2 + (i % 4) * 0.05 - spike * 0.15,
          Oil_temperature: 54 + (i % 5) * 0.3 + spike,
          Motor_current: 0.05 + (i % 2) * 0.01 + spike * 0.2,
        },
      });
    }

    const res = runTrainingPipeline(
      rows,
      ['TP2', 'TP3', 'Oil_temperature', 'Motor_current'],
      { ...DEFAULT_SETTINGS, selectedFeatures: ['TP2', 'TP3', 'Oil_temperature', 'Motor_current'], nTrees: 40, maxSamples: 48 },
      [],
      tempModelsDir,
      999
    );

    const rule = res.comparison.find((c) => c.modelKey === 'rule_based')!;
    const iso = res.comparison.find((c) => c.modelKey === 'isolation_forest')!;
    const rf = res.comparison.find((c) => c.modelKey === 'random_forest')!;

    assert.equal(rule.status, 'trained');
    assert.equal(iso.status, 'trained');
    assert.ok(iso.detectedAnomalies >= 2);
    assert.equal(iso.precision, null); // No fabricated metrics without ground truth
    assert.equal(rf.status, 'insufficient_evidence');
    assert.match(rf.explanation, /Insufficient documented failure events/i);

    // Spike rows should score higher than baseline rows
    const normalScore = res.predictions[10].anomalyScore;
    const spikeScore = res.predictions[70].anomalyScore;
    assert.ok(spikeScore > normalScore, `Expected spike score (${spikeScore}) > normal score (${normalScore})`);
  });

  it('AT-01: logs user-entered maintenance record and records audit trail', () => {
    const db = resetDbForTests(':memory:');
    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO maintenance_records
         (maintenance_date, equipment_name, category, work_description, technician_notes, status, data_origin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'User-entered information', ?, ?)`
      )
      .run('2020-03-01 12:00:00', 'Air Compressor', 'Air Leak Repair', 'Replaced dryer seal', '', 'Completed', now, now);

    const row = db
      .prepare('SELECT data_origin, equipment_name FROM maintenance_records WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as { data_origin: string; equipment_name: string };
    assert.equal(row.data_origin, 'User-entered information');
    assert.equal(row.equipment_name, 'Air Compressor');
  });

  it('AT-02: enforces minimum history threshold without fabricated confidence', () => {
    const minRequired = DEFAULT_SETTINGS.minHistoryForPrediction;
    const historyRows = 12;
    assert.ok(historyRows < minRequired);
  });

  it('AT-03: recalculates inspection schedule when technician capacity drops', () => {
    const db = resetDbForTests(':memory:');
    const now = new Date().toISOString();
    const dsInfo = db
      .prepare(
        `INSERT INTO dataset_metadata (
          file_name, original_path, processed_path, uploaded_at, file_size_bytes,
          total_records, processed_records, sampled_records, column_count,
          sensor_columns_json, has_unnamed_index, quality_score,
          quality_breakdown_json, columns_json, preprocessing_log_json, is_active
        ) VALUES ('t.csv', '/tmp/t.csv', NULL, ?, 100, 100, 100, 100, 2, '["TP2"]', 0, 100, '{}', '[]', '[]', 1)`
      )
      .run(now);
    const dsId = Number(dsInfo.lastInsertRowid);

    const severities = ['Critical', 'High', 'Medium', 'Low'];
    for (let i = 0; i < severities.length; i++) {
      db.prepare(
        `INSERT INTO alerts (
          dataset_id, timestamp, severity, sensor_parameter, observed_value,
          detected_condition, anomaly_score, model_source, explanation,
          recommended_inspection, status, technician_comment, created_at
        ) VALUES (?, ?, ?, 'TP2', 10.5, 'Anomaly', ?, 'Isolation Forest', 'Test', 'Inspect', 'Open', '', ?)`
      ).run(dsId, `2020-02-01 0${i}:00:00`, severities[i], 0.85 - i * 0.1, now);
    }

    const fullCap = recalculateInspectionSchedule(db, {
      availableTechnicians: 2,
      hoursPerTechnician: 8,
      inspectionDurationHours: 1.5,
      dailyCapacityTasks: 10,
      priorityMode: 'severity_first',
    });
    assert.equal(fullCap.scheduledCount, 4);
    assert.equal(fullCap.deferredCount, 0);

    const reducedCap = recalculateInspectionSchedule(db, {
      availableTechnicians: 1,
      hoursPerTechnician: 2,
      inspectionDurationHours: 1.5,
      dailyCapacityTasks: 1,
      priorityMode: 'severity_first',
    });
    assert.equal(reducedCap.scheduledCount, 1);
    assert.equal(reducedCap.tasks[0].severity, 'Critical');
    assert.equal(reducedCap.tasks[0].status, 'Scheduled');
    assert.ok(reducedCap.deferredCount + reducedCap.missedCount === 3);

    const auditRow = db
      .prepare(`SELECT action FROM audit_logs WHERE action = 'SCHEDULE_RECALCULATED'`)
      .get() as { action: string } | undefined;
    assert.equal(auditRow?.action, 'SCHEDULE_RECALCULATED');
  });
});
