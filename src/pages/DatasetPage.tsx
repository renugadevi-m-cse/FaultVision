import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Upload, AlertCircle, CheckCircle2 } from 'lucide-react';
import { api } from '../services/api.ts';
import type { DatasetMetadata } from '../../types/index.ts';

interface DatasetPageProps {
  onDatasetChanged: () => void;
}

export function DatasetPage({ onDatasetChanged }: DatasetPageProps) {
  const [dataset, setDataset] = useState<DatasetMetadata | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [source, setSource] = useState<'processed' | 'raw'>('processed');
  const [preview, setPreview] = useState<{
    headers: string[];
    rows: Array<Record<string, string | number>>;
    totalRecords: number;
  }>({ headers: [], rows: [], totalRecords: 0 });
  const fileRef = useRef<HTMLInputElement>(null);

  async function loadDataset() {
    setLoading(true);
    try {
      const res = await api.getActiveDataset();
      setDataset(res.dataset);
      if (res.dataset) {
        const pv = await api.previewDataset(1, pageSize, source);
        setPreview({ headers: pv.headers, rows: pv.rows, totalRecords: pv.totalRecords });
        setPage(1);
      }
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to load dataset.' });
    } finally {
      setLoading(false);
    }
  }

  async function loadPage(nextPage: number, nextSource = source, nextPageSize = pageSize) {
    try {
      const pv = await api.previewDataset(nextPage, nextPageSize, nextSource);
      setPreview({ headers: pv.headers, rows: pv.rows, totalRecords: pv.totalRecords });
      setPage(nextPage);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to read preview page.' });
    }
  }

  useEffect(() => {
    loadDataset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleUpload(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setMessage({
        type: 'error',
        text: `Invalid file type "${file.name}". Please select a .csv file.`,
      });
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    if (file.size === 0) {
      setMessage({
        type: 'error',
        text: `The selected file "${file.name}" is empty (0 bytes).`,
      });
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setUploading(true);
    setMessage(null);
    try {
      const ds = await api.uploadDataset(file);
      setDataset(ds);
      setSource('processed');
      setMessage({
        type: 'success',
        text: `Upload processed successfully: "${ds.fileName}" — ${ds.totalRecords.toLocaleString()} rows, ${ds.columnCount} active columns (${ds.hasUnnamedIndex ? ds.columnCount + 1 : ds.columnCount} raw columns), ${ds.totalMissingCells.toLocaleString()} missing cells. Original CSV preserved untouched in /data/raw/.`,
      });
      onDatasetChanged();
      await loadPage(1, 'processed', pageSize);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const totalPages = Math.max(1, Math.ceil((preview.totalRecords || 0) / pageSize));

  return (
    <div className="space-y-6">
      {/* Upload & Actions */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Upload & Validate MetroPT-3 CSV</h2>
            <p className="text-xs text-slate-500 mt-1">
              Streams large files line-by-line (up to 512 MB). Original uploaded CSV is never modified or deleted; processed outputs are stored separately.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => handleUpload(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading ? 'Validating & Indexing…' : dataset ? 'Upload Replacement CSV' : 'Upload CSV File'}
            </button>
            {dataset && (
              <a
                href="/api/dataset/export/processed"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export Processed CSV
              </a>
            )}
          </div>
        </div>

        {message && (
          <div
            className={`mt-4 flex items-start gap-2 text-xs rounded-md px-3.5 py-2.5 border ${
              message.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {message.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            )}
            <span>{message.text}</span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="h-48 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : !dataset ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-sm text-slate-600">
          No CSV file is currently loaded. Upload your MetroPT-3 CSV dataset above to view schema detection, missing values, duplicates, timestamps, statistical summaries, and paginated rows.
        </div>
      ) : (
        <>
          {/* Dataset Summary & Transparent Quality Score */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                <h3 className="text-sm font-semibold text-slate-900">Dataset Validation Summary</h3>
                <span className="text-xs font-mono text-slate-600">{dataset.fileName}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-4 gap-x-6 text-xs">
                <div>
                  <div className="text-slate-500">Total Records</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-0.5">
                    {dataset.totalRecords.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Active Columns</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-0.5">
                    {dataset.columnCount}
                    {dataset.hasUnnamedIndex && (
                      <span className="text-xs font-normal text-slate-500 ml-1">
                        ({dataset.columnCount + 1} raw)
                      </span>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Missing Cells</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-0.5">
                    {dataset.totalMissingCells.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Duplicate Rows</div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 mt-0.5">
                    {dataset.duplicateRowCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Duplicate Timestamps</div>
                  <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 mt-0.5">
                    {dataset.duplicateTimestampCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Invalid Timestamps</div>
                  <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 mt-0.5">
                    {dataset.invalidTimestampCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Out-of-Order Rows</div>
                  <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 mt-0.5">
                    {dataset.outOfOrderCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">File Size</div>
                  <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 mt-0.5">
                    {dataset.fileSizeBytes < 1024 * 1024
                      ? `${(dataset.fileSizeBytes / 1024).toFixed(1)} KB`
                      : `${(dataset.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB`}
                  </div>
                </div>
              </div>
              <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-[11px] text-slate-600">
                <div className="font-mono text-slate-500">
                  Range: {dataset.startTimestamp ?? 'N/A'} → {dataset.endTimestamp ?? 'N/A'} · Timestamp Column:{' '}
                  {dataset.timestampColumn ?? 'None detected'} · Unnamed Index Excluded:{' '}
                  {dataset.hasUnnamedIndex ? 'Yes' : 'No'}
                </div>
                <div>
                  <span className="font-semibold text-slate-700">Continuous numerical ({dataset.columns.filter((c) => c.dataType === 'numeric').length}):</span>{' '}
                  <span className="font-mono">
                    {dataset.columns.filter((c) => c.dataType === 'numeric').map((c) => c.name).join(', ') || 'None'}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-700">Binary / digital ({dataset.columns.filter((c) => c.dataType === 'binary').length}):</span>{' '}
                  <span className="font-mono">
                    {dataset.columns.filter((c) => c.dataType === 'binary').map((c) => c.name).join(', ') || 'None'}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-baseline justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900">Data Quality Score</h3>
                <span className="font-mono tabular-nums text-2xl font-semibold text-teal-700">
                  {dataset.qualityScore}%
                </span>
              </div>
              <div className="space-y-2.5">
                {dataset.qualityBreakdown.rules.map((r) => (
                  <div key={r.metric}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-700 font-medium">
                        {r.metric} ({r.weight}%)
                      </span>
                      <span className="font-mono tabular-nums text-slate-900">{r.score}%</span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-teal-600 rounded-full"
                        style={{ width: `${Math.max(0, Math.min(100, r.score))}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{r.detail}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Column Identification & Statistical Summary */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
            <div className="mb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Column Schema, Sensor Meanings & Exact Summary Statistics
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Only actual CSV columns are displayed. No Machine ID, vibration, operating hours, maintenance events, failure dates, or censoring flags are fabricated.
              </p>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Column</th>
                  <th className="py-2 pr-3 font-medium">Type</th>
                  <th className="py-2 pr-3 font-medium">Unit</th>
                  <th className="py-2 pr-3 font-medium">Meaning</th>
                  <th className="py-2 pr-3 font-medium text-right">Missing</th>
                  <th className="py-2 pr-3 font-medium text-right">Min</th>
                  <th className="py-2 pr-3 font-medium text-right">Max</th>
                  <th className="py-2 pr-3 font-medium text-right">Mean</th>
                  <th className="py-2 pr-3 font-medium text-right">Median</th>
                  <th className="py-2 pr-3 font-medium text-right">Std Dev</th>
                  <th className="py-2 pr-3 font-medium text-right">Skew</th>
                  <th className="py-2 font-medium text-right">Kurtosis</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dataset.columns.map((c) => (
                  <tr key={c.name} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-mono font-medium text-slate-900 whitespace-nowrap">{c.name}</td>
                    <td className="py-2 pr-3 text-slate-600">{c.dataType}</td>
                    <td className="py-2 pr-3 font-mono text-slate-500">{c.unit}</td>
                    <td className="py-2 pr-3 text-slate-600 max-w-xs truncate" title={c.description}>
                      {c.description}
                    </td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap">
                      {c.missingCount.toLocaleString()} ({c.missingPercent}%)
                    </td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-right">{c.min ?? '—'}</td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-right">{c.max ?? '—'}</td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-right">{c.mean ?? '—'}</td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-right">{c.median ?? '—'}</td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-right">{c.std ?? '—'}</td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-right">{c.skewness ?? '—'}</td>
                    <td className="py-2 font-mono tabular-nums text-right">{c.kurtosis ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Preprocessing Audit Log */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Preprocessing Operations Log</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {dataset.preprocessingLog.map((p, idx) => (
                <div key={idx} className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-800">{p.step}</div>
                    <div className="text-slate-600 mt-0.5">{p.action}</div>
                    <div className="text-slate-500 text-[11px] mt-0.5">{p.notes}</div>
                  </div>
                  <div className="text-right font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                    <div>{p.affectedRecords.toLocaleString()} records</div>
                    <div>{p.timestamp.slice(0, 19).replace('T', ' ')}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Paginated Actual Record Browser */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {page === 1 && pageSize === 10 ? 'First 10 Records Preview' : 'Paginated Dataset Preview'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                  Page {page.toLocaleString()} of {totalPages.toLocaleString()} · Showing {preview.rows.length} of{' '}
                  {preview.totalRecords.toLocaleString()} records (server-side streaming pagination)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Rows per page"
                  value={pageSize}
                  onChange={(e) => {
                    const nextSize = Number(e.target.value);
                    setPageSize(nextSize);
                    loadPage(1, source, nextSize);
                  }}
                  className="px-2 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-700"
                >
                  <option value={10}>10 rows</option>
                  <option value={20}>20 rows</option>
                  <option value={50}>50 rows</option>
                </select>
                <div className="flex items-center p-0.5 bg-slate-100 rounded-md">
                  <button
                    type="button"
                    onClick={() => {
                      setSource('processed');
                      loadPage(1, 'processed');
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                      source === 'processed' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Processed
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSource('raw');
                      loadPage(1, 'raw');
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                      source === 'raw' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Original Raw
                  </button>
                </div>
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => loadPage(page - 1)}
                  aria-label="Previous page"
                  className="p-1.5 border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => loadPage(page + 1)}
                  aria-label="Next page"
                  className="p-1.5 border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">#</th>
                    {preview.headers.map((h) => (
                      <th key={h} className="py-2 pr-3 font-medium whitespace-nowrap font-mono">
                        {h || '(index)'}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {preview.rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="py-1.5 pr-3 text-slate-400">{row.__rowNumber}</td>
                      {preview.headers.map((h) => (
                        <td key={h} className="py-1.5 pr-3 text-slate-800 whitespace-nowrap">
                          {row[h] === '' ? <span className="text-red-500 italic">missing</span> : row[h]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
