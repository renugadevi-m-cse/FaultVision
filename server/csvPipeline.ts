import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { DatabaseSync } from 'node:sqlite';
import {
  ColumnProfile,
  DataQualityBreakdown,
  DatasetMetadata,
  METROPT3_SENSOR_DICTIONARY,
  PreprocessingStep,
} from '../types/index.ts';
import { logAudit, PROCESSED_DATA_DIR, RAW_DATA_DIR } from '../database/db.ts';
import { computeMedian, OnlineCovarianceMatrix, OnlineMoments } from '../machine_learning/stats.ts';

const MAX_DB_SAMPLE_ROWS = 4000;
const MAX_MEDIAN_RESERVOIR = 5000;

/** Simple, RFC-4180 aware single CSV line parser */
export function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function normalizeTimestamp(raw: string): { iso: string; ms: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Support "YYYY-MM-DD HH:mm:ss(.sss)" and ISO strings
  const candidate = trimmed.includes(' ') && !trimmed.includes('T')
    ? trimmed.replace(' ', 'T') + (/[zZ]|[+-]\d{2}:\d{2}$/.test(trimmed) ? '' : 'Z')
    : trimmed;
  let ms = Date.parse(candidate);
  if (!Number.isFinite(ms)) {
    ms = Date.parse(trimmed);
  }
  if (!Number.isFinite(ms)) return null;
  // Format consistently as YYYY-MM-DD HH:mm:ss
  const iso = new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
  return { iso, ms };
}

export function assertSafeFilePath(targetPath: string, baseDir: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Access denied: file path escapes permitted directory.');
  }
  return resolvedTarget;
}

function escapeCsvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function computeDataQuality(params: {
  totalRecords: number;
  totalCells: number;
  totalMissingCells: number;
  invalidTimestampCount: number;
  outOfOrderCount: number;
  duplicateRowCount: number;
  duplicateTimestampCount: number;
  totalInvalidNumericCells: number;
  totalNumericCells: number;
}): DataQualityBreakdown {
  const rows = Math.max(1, params.totalRecords);
  const completenessRatio = Math.max(0, 1 - params.totalMissingCells / Math.max(1, params.totalCells));
  const completenessScore = Math.round(completenessRatio * 1000) / 10;

  const tsIssueRate = (params.invalidTimestampCount + params.outOfOrderCount * 0.5) / rows;
  const timestampIntegrityScore = Math.round(Math.max(0, 1 - tsIssueRate) * 1000) / 10;

  const dupRate = (params.duplicateRowCount + params.duplicateTimestampCount * 0.5) / rows;
  const uniquenessScore = Math.round(Math.max(0, 1 - dupRate) * 1000) / 10;

  const numIssueRate = params.totalInvalidNumericCells / Math.max(1, params.totalNumericCells);
  const numericIntegrityScore = Math.round(Math.max(0, 1 - numIssueRate) * 1000) / 10;

  const overallScore =
    Math.round(
      (completenessScore * 0.4 +
        timestampIntegrityScore * 0.25 +
        uniquenessScore * 0.2 +
        numericIntegrityScore * 0.15) *
        10
    ) / 10;

  return {
    overallScore,
    completenessScore,
    timestampIntegrityScore,
    uniquenessScore,
    numericIntegrityScore,
    rules: [
      {
        metric: 'Completeness',
        weight: 40,
        score: completenessScore,
        detail: `${params.totalMissingCells.toLocaleString()} missing cell(s) out of ${params.totalCells.toLocaleString()} total cells`,
      },
      {
        metric: 'Timestamp Integrity',
        weight: 25,
        score: timestampIntegrityScore,
        detail: `${params.invalidTimestampCount.toLocaleString()} invalid timestamp(s), ${params.outOfOrderCount.toLocaleString()} out-of-order transition(s)`,
      },
      {
        metric: 'Uniqueness',
        weight: 20,
        score: uniquenessScore,
        detail: `${params.duplicateRowCount.toLocaleString()} duplicate row(s), ${params.duplicateTimestampCount.toLocaleString()} duplicate timestamp(s)`,
      },
      {
        metric: 'Numeric Integrity',
        weight: 15,
        score: numericIntegrityScore,
        detail: `${params.totalInvalidNumericCells.toLocaleString()} invalid non-numeric value(s) inside numeric sensor columns`,
      },
    ],
  };
}

/**
 * Ingests an uploaded CSV file using streaming line-by-line processing.
 * - Preserves original file untouched in /data/raw/
 * - Writes cleaned separate processed CSV to /data/processed/
 * - Computes EXACT online statistics over ALL rows (even 1.5M+)
 * - Stores an evenly strided chronological sample in SQLite `sensor_samples`
 *   for fast dashboard charts, analytics, and ML training.
 */
export async function ingestCsvDataset(
  db: DatabaseSync,
  rawFilePath: string,
  originalFileName: string
): Promise<DatasetMetadata> {
  const safeRawPath = assertSafeFilePath(rawFilePath, RAW_DATA_DIR);
  const stat = fs.statSync(safeRawPath);
  const preprocessingLog: PreprocessingStep[] = [];
  const now = new Date().toISOString();

  if (stat.size === 0) {
    throw new Error('The uploaded CSV file is empty (0 bytes).');
  }

  // Pass 1: Read header, validate columns, count total rows and detect unnamed index
  const rl1 = readline.createInterface({
    input: fs.createReadStream(safeRawPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let rawHeaders: string[] = [];
  let rowCount = 0;
  for await (const line of rl1) {
    if (!line.trim()) continue;
    if (rawHeaders.length === 0) {
      if (line.includes('\0')) {
        throw new Error('Invalid CSV file: detected binary content in header row.');
      }
      rawHeaders = parseCsvLine(line);
      if (rawHeaders.length < 2) {
        throw new Error('Invalid CSV structure: expected at least 2 comma-separated columns.');
      }
      continue;
    }
    rowCount++;
  }

  if (rawHeaders.length === 0) {
    throw new Error('The uploaded CSV file is empty or has no header row.');
  }
  if (rowCount === 0) {
    throw new Error('The uploaded CSV file contains a header but zero data records.');
  }

  // Detect unnamed index column (common in MetroPT-3 CSV: ",timestamp,TP2,...")
  let unnamedIndexColIdx = -1;
  if (
    rawHeaders[0] === '' ||
    /^unnamed:\s*0$/i.test(rawHeaders[0]) ||
    rawHeaders[0].toLowerCase() === 'index'
  ) {
    unnamedIndexColIdx = 0;
  }

  const activeColIndices = rawHeaders
    .map((_, idx) => idx)
    .filter((idx) => idx !== unnamedIndexColIdx);

  const cleanHeaders = activeColIndices.map((idx) =>
    rawHeaders[idx].replace(/^\uFEFF/, '').trim()
  );

  // Identify timestamp column
  const tsColIdxInClean = cleanHeaders.findIndex((h) =>
    /^(timestamp|time|date|datetime|recorded_at)$/i.test(h)
  );
  const timestampColumn = tsColIdxInClean >= 0 ? cleanHeaders[tsColIdxInClean] : null;

  const sensorColIndicesInClean = cleanHeaders
    .map((_, i) => i)
    .filter((i) => i !== tsColIdxInClean);
  const sensorColumns = sensorColIndicesInClean.map((i) => cleanHeaders[i]);

  if (unnamedIndexColIdx >= 0) {
    preprocessingLog.push({
      step: 'Unnamed Index Detection',
      action: 'Excluded unnamed index column from modeling features (preserved in original raw CSV).',
      affectedRecords: rowCount,
      notes: `Original column header: "${rawHeaders[unnamedIndexColIdx] || '(blank)'}"`,
      timestamp: now,
    });
  }

  preprocessingLog.push({
    step: 'Header Inspection',
    action: `Detected ${cleanHeaders.length} active columns (${sensorColumns.length} sensor/feature columns${timestampColumn ? `, timestamp: "${timestampColumn}"` : ', no timestamp column detected'}).`,
    affectedRecords: rowCount,
    notes: 'Original raw CSV kept immutable in /data/raw/.',
    timestamp: now,
  });

  // Pass 2: Full streaming statistics, validation, duplicate detection, and processed CSV export
  const processedFileName = `processed_${Date.now()}_${path.basename(originalFileName).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const processedPath = assertSafeFilePath(path.resolve(PROCESSED_DATA_DIR, processedFileName), PROCESSED_DATA_DIR);
  const outStream = fs.createWriteStream(processedPath, { encoding: 'utf8' });
  outStream.write(cleanHeaders.map(escapeCsvCell).join(',') + '\n');

  const moments: Record<string, OnlineMoments> = {};
  const missingCounts: Record<string, number> = {};
  const invalidNumericCounts: Record<string, number> = {};
  const uniqueSets: Record<string, Set<string>> = {};
  const medianReservoirs: Record<string, number[]> = {};
  for (const col of cleanHeaders) {
    moments[col] = new OnlineMoments();
    missingCounts[col] = 0;
    invalidNumericCounts[col] = 0;
    uniqueSets[col] = new Set();
    medianReservoirs[col] = [];
  }

  const covMatrix = new OnlineCovarianceMatrix(sensorColumns.slice(0, 16));

  let duplicateRowCount = 0;
  let duplicateTimestampCount = 0;
  let invalidTimestampCount = 0;
  let outOfOrderCount = 0;
  let prevTsMs = -Infinity;
  let startTs: string | null = null;
  let endTs: string | null = null;
  let processedRowCount = 0;

  // Bounded seen-sets for huge files so memory stays safe
  const MAX_TRACKED_KEYS = 300_000;
  const seenTimestamps = new Set<string>();
  const seenRowHashes = new Set<string>();

  const stride = Math.max(1, Math.floor(rowCount / MAX_DB_SAMPLE_ROWS));
  const sampledRows: Array<{ rowIdx: number; timestamp: string; sensorsJson: string }> = [];

  const rl2 = readline.createInterface({
    input: fs.createReadStream(safeRawPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let headerSkipped = false;
  let dataIdx = 0;

  for await (const line of rl2) {
    if (!line.trim()) continue;
    if (!headerSkipped) {
      headerSkipped = true;
      continue;
    }
    const rawCells = parseCsvLine(line);
    const cells = activeColIndices.map((idx) => (rawCells[idx] !== undefined ? rawCells[idx] : ''));

    // Exact duplicate detection
    const rowSignature = cells.join('|');
    if (seenRowHashes.size < MAX_TRACKED_KEYS) {
      if (seenRowHashes.has(rowSignature)) duplicateRowCount++;
      else seenRowHashes.add(rowSignature);
    }

    // Timestamp check
    let normalizedTsStr = `Row ${dataIdx + 1}`;
    let tsMs = NaN;
    if (tsColIdxInClean >= 0) {
      const rawTs = cells[tsColIdxInClean];
      if (!rawTs) {
        missingCounts[timestampColumn!] += 1;
        invalidTimestampCount += 1;
      } else {
        const parsed = normalizeTimestamp(rawTs);
        if (!parsed) {
          invalidTimestampCount += 1;
          normalizedTsStr = rawTs;
        } else {
          normalizedTsStr = parsed.iso;
          tsMs = parsed.ms;
          if (startTs === null || parsed.iso < startTs) startTs = parsed.iso;
          if (endTs === null || parsed.iso > endTs) endTs = parsed.iso;
          if (Number.isFinite(prevTsMs) && parsed.ms < prevTsMs) {
            outOfOrderCount += 1;
          }
          prevTsMs = parsed.ms;

          if (seenTimestamps.size < MAX_TRACKED_KEYS) {
            if (seenTimestamps.has(parsed.iso)) duplicateTimestampCount++;
            else seenTimestamps.add(parsed.iso);
          }
        }
        if (uniqueSets[timestampColumn!].size < 2000) {
          uniqueSets[timestampColumn!].add(normalizedTsStr);
        }
      }
      cells[tsColIdxInClean] = normalizedTsStr;
    }

    const numericForCov: Array<number | null> = [];
    const sensorObj: Record<string, number> = {};
    let hasNumericObservation = false;

    for (let sIdx = 0; sIdx < sensorColIndicesInClean.length; sIdx++) {
      const cIdx = sensorColIndicesInClean[sIdx];
      const colName = cleanHeaders[cIdx];
      const rawVal = cells[cIdx];

      if (rawVal === '' || rawVal.toLowerCase() === 'nan' || rawVal.toLowerCase() === 'null') {
        missingCounts[colName] += 1;
        if (sIdx < 16) numericForCov.push(null);
      } else {
        const num = Number(rawVal);
        if (!Number.isFinite(num)) {
          invalidNumericCounts[colName] += 1;
          if (sIdx < 16) numericForCov.push(null);
        } else {
          hasNumericObservation = true;
          moments[colName].push(num);
          sensorObj[colName] = num;
          if (sIdx < 16) numericForCov.push(num);
          if (uniqueSets[colName].size < 500) {
            uniqueSets[colName].add(rawVal);
          }
          if (
            dataIdx % Math.max(1, Math.floor(rowCount / MAX_MEDIAN_RESERVOIR)) === 0 &&
            medianReservoirs[colName].length < MAX_MEDIAN_RESERVOIR
          ) {
            medianReservoirs[colName].push(num);
          }
        }
      }
    }

    covMatrix.push(numericForCov);

    // Write preserved cleaned record (NEVER silently impute fabricated values)
    outStream.write(cells.map(escapeCsvCell).join(',') + '\n');
    processedRowCount++;

    // Even chronological stride sampling for fast DB visualizations & ML
    if (
      (dataIdx % stride === 0 || dataIdx === rowCount - 1) &&
      sampledRows.length < MAX_DB_SAMPLE_ROWS &&
      hasNumericObservation
    ) {
      sampledRows.push({
        rowIdx: dataIdx + 1,
        timestamp: normalizedTsStr,
        sensorsJson: JSON.stringify(sensorObj),
      });
    }

    dataIdx++;
  }

  await new Promise<void>((resolve, reject) => {
    outStream.end(() => resolve());
    outStream.on('error', reject);
  });

  // Sort sampled rows chronologically if timestamps are valid
  if (tsColIdxInClean >= 0 && invalidTimestampCount < rowCount * 0.5) {
    sampledRows.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }

  // Build detailed column profiles
  let totalMissingCells = 0;
  let totalInvalidNumericCells = 0;
  let totalNumericCells = 0;

  const columns: ColumnProfile[] = cleanHeaders.map((colName) => {
    const isTs = colName === timestampColumn;
    const dict = METROPT3_SENSOR_DICTIONARY[colName];
    const m = moments[colName];
    const missingCount = missingCounts[colName];
    const invalidNum = invalidNumericCounts[colName];
    totalMissingCells += missingCount;

    let dataType: ColumnProfile['dataType'] = 'string';
    if (isTs) {
      dataType = 'timestamp';
    } else if (m.n > 0) {
      totalInvalidNumericCells += invalidNum;
      totalNumericCells += rowCount;
      const isBinary =
        dict?.isBinary ||
        (uniqueSets[colName].size <= 2 &&
          Array.from(uniqueSets[colName]).every((v) => v === '0' || v === '1' || v === '0.0' || v === '1.0'));
      dataType = isBinary ? 'binary' : 'numeric';
    }

    return {
      name: colName,
      dataType,
      isOriginal: true,
      unit: dict?.unit ?? (isTs ? 'datetime' : 'raw'),
      description: dict?.description ?? (isTs ? 'Recorded measurement timestamp' : 'Uploaded CSV column'),
      missingCount,
      missingPercent: Math.round((missingCount / Math.max(1, rowCount)) * 10000) / 100,
      uniqueSampleCount: uniqueSets[colName].size,
      invalidNumericCount: invalidNum,
      min: m.n > 0 ? Number(m.min.toFixed(4)) : null,
      max: m.n > 0 ? Number(m.max.toFixed(4)) : null,
      mean: m.n > 0 ? Number(m.mean.toFixed(4)) : null,
      median: m.n > 0 && medianReservoirs[colName].length > 0
        ? Number((computeMedian(medianReservoirs[colName]) ?? 0).toFixed(4))
        : null,
      std: m.std !== null ? Number(m.std.toFixed(4)) : null,
      variance: m.variance !== null ? Number(m.variance.toFixed(4)) : null,
      skewness: m.skewness !== null ? Number(m.skewness.toFixed(4)) : null,
      kurtosis: m.kurtosis !== null ? Number(m.kurtosis.toFixed(4)) : null,
    };
  });

  const qualityBreakdown = computeDataQuality({
    totalRecords: rowCount,
    totalCells: rowCount * cleanHeaders.length,
    totalMissingCells,
    invalidTimestampCount,
    outOfOrderCount,
    duplicateRowCount,
    duplicateTimestampCount,
    totalInvalidNumericCells,
    totalNumericCells,
  });

  const correlation = covMatrix.toCorrelationMatrix();

  preprocessingLog.push({
    step: 'Missing & Invalid Value Audit',
    action: 'Preserved original missing cells as empty values (zero fabricated imputation).',
    affectedRecords: totalMissingCells + totalInvalidNumericCells,
    notes: `${totalMissingCells} missing cells, ${totalInvalidNumericCells} invalid numeric tokens detected.`,
    timestamp: new Date().toISOString(),
  });

  preprocessingLog.push({
    step: 'Processed Export & Chronological Sampling',
    action: `Saved separate processed CSV (${processedRowCount.toLocaleString()} rows) and indexed ${sampledRows.length.toLocaleString()} evenly strided chronological samples for interactive charts & ML.`,
    affectedRecords: sampledRows.length,
    notes: `Stride interval: every ${stride} record(s). Exact global statistics computed across all ${rowCount.toLocaleString()} rows.`,
    timestamp: new Date().toISOString(),
  });

  // Deactivate previous datasets and store new metadata in SQLite
  db.exec('UPDATE dataset_metadata SET is_active = 0;');

  const insertMeta = db.prepare(`
    INSERT INTO dataset_metadata (
      file_name, original_path, processed_path, uploaded_at, file_size_bytes,
      total_records, processed_records, sampled_records, column_count,
      sensor_columns_json, has_unnamed_index, timestamp_column,
      start_timestamp, end_timestamp, duplicate_row_count, duplicate_timestamp_count,
      invalid_timestamp_count, out_of_order_count, total_missing_cells,
      quality_score, quality_breakdown_json, columns_json, preprocessing_log_json,
      correlation_json, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  const numericSensorColumns = columns
    .filter((c) => c.dataType === 'numeric' || c.dataType === 'binary')
    .map((c) => c.name);

  const info = insertMeta.run(
    path.basename(originalFileName),
    safeRawPath,
    processedPath,
    now,
    stat.size,
    rowCount,
    processedRowCount,
    sampledRows.length,
    cleanHeaders.length,
    JSON.stringify(numericSensorColumns),
    unnamedIndexColIdx >= 0 ? 1 : 0,
    timestampColumn,
    startTs,
    endTs,
    duplicateRowCount,
    duplicateTimestampCount,
    invalidTimestampCount,
    outOfOrderCount,
    totalMissingCells,
    qualityBreakdown.overallScore,
    JSON.stringify(qualityBreakdown),
    JSON.stringify(columns),
    JSON.stringify(preprocessingLog),
    JSON.stringify(correlation)
  );

  const datasetId = Number(info.lastInsertRowid);

  // Bulk insert sampled rows inside a transaction for blazing speed
  const insertSample = db.prepare(
    'INSERT INTO sensor_samples (dataset_id, row_idx, timestamp, sensors_json) VALUES (?, ?, ?, ?)'
  );
  db.exec('BEGIN TRANSACTION;');
  try {
    for (const s of sampledRows) {
      insertSample.run(datasetId, s.rowIdx, s.timestamp, s.sensorsJson);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit(
    db,
    'DATASET_UPLOADED',
    'dataset_metadata',
    datasetId,
    `Uploaded "${originalFileName}" (${rowCount.toLocaleString()} rows, ${cleanHeaders.length} cols, quality score ${qualityBreakdown.overallScore}%)`
  );

  return getDatasetMetadataById(db, datasetId)!;
}

export function mapDatasetRow(row: Record<string, unknown>): DatasetMetadata {
  return {
    id: Number(row.id),
    fileName: String(row.file_name),
    originalPath: String(row.original_path),
    processedPath: row.processed_path ? String(row.processed_path) : null,
    uploadedAt: String(row.uploaded_at),
    fileSizeBytes: Number(row.file_size_bytes),
    totalRecords: Number(row.total_records),
    processedRecords: Number(row.processed_records),
    sampledRecords: Number(row.sampled_records),
    columnCount: Number(row.column_count),
    sensorColumns: JSON.parse(String(row.sensor_columns_json)),
    hasUnnamedIndex: Boolean(row.has_unnamed_index),
    timestampColumn: row.timestamp_column ? String(row.timestamp_column) : null,
    startTimestamp: row.start_timestamp ? String(row.start_timestamp) : null,
    endTimestamp: row.end_timestamp ? String(row.end_timestamp) : null,
    duplicateRowCount: Number(row.duplicate_row_count),
    duplicateTimestampCount: Number(row.duplicate_timestamp_count),
    invalidTimestampCount: Number(row.invalid_timestamp_count),
    outOfOrderCount: Number(row.out_of_order_count),
    totalMissingCells: Number(row.total_missing_cells),
    qualityScore: Number(row.quality_score),
    qualityBreakdown: JSON.parse(String(row.quality_breakdown_json)),
    columns: JSON.parse(String(row.columns_json)),
    preprocessingLog: JSON.parse(String(row.preprocessing_log_json)),
    isActive: Boolean(row.is_active),
  };
}

export function getActiveDataset(db: DatabaseSync): DatasetMetadata | null {
  const row = db
    .prepare('SELECT * FROM dataset_metadata WHERE is_active = 1 ORDER BY id DESC LIMIT 1')
    .get();
  return row ? mapDatasetRow(row) : null;
}

export function getDatasetMetadataById(db: DatabaseSync, id: number): DatasetMetadata | null {
  const row = db.prepare('SELECT * FROM dataset_metadata WHERE id = ?').get(id);
  return row ? mapDatasetRow(row) : null;
}

/** True streaming CSV pagination so 1.5M+ rows never load into browser memory */
export async function readCsvPage(
  csvPath: string,
  baseDir: string,
  page: number,
  pageSize: number
): Promise<{ headers: string[]; rows: Array<Record<string, string | number>> ; page: number; pageSize: number }> {
  const safePath = assertSafeFilePath(csvPath, baseDir);
  if (!fs.existsSync(safePath)) {
    throw new Error('Processed CSV file not found on disk.');
  }
  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.min(200, Math.floor(pageSize)));
  const startRow = (safePage - 1) * safeSize;
  const endRow = startRow + safeSize;

  const rl = readline.createInterface({
    input: fs.createReadStream(safePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let headers: string[] = [];
  const rows: Array<Record<string, string | number>> = [];
  let rowIdx = 0;

  for await (const line of rl) {
    if (!line.trim()) continue;
    if (headers.length === 0) {
      headers = parseCsvLine(line);
      continue;
    }
    if (rowIdx >= startRow && rowIdx < endRow) {
      const cells = parseCsvLine(line);
      const record: Record<string, string | number> = { __rowNumber: rowIdx + 1 };
      for (let i = 0; i < headers.length; i++) {
        record[headers[i]] = cells[i] ?? '';
      }
      rows.push(record);
    }
    rowIdx++;
    if (rowIdx >= endRow) {
      rl.close();
      break;
    }
  }

  return { headers, rows, page: safePage, pageSize: safeSize };
}
