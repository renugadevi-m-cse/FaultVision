import { useRef, useState } from 'react';
import { FileSpreadsheet, Upload, AlertCircle } from 'lucide-react';
import { api } from '../services/api.ts';

interface EmptyDatasetBannerProps {
  title?: string;
  description?: string;
  onUploaded: () => void;
}

export function EmptyDatasetBanner({
  title = 'No MetroPT-3 CSV Dataset Loaded',
  description = 'This application never fabricates or simulates sensor readings. Upload your MetroPT-3 industrial air compressor CSV file to inspect exact record counts, run preprocessing, calculate statistics, and train anomaly detection models.',
  onUploaded,
}: EmptyDatasetBannerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Please select a valid .csv file.');
      return;
    }
    setError(null);
    setUploading(true);
    try {
      await api.uploadDataset(file);
      onUploaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload dataset.');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        handleFile(e.dataTransfer.files?.[0]);
      }}
      className={`bg-white border rounded-lg p-8 md:p-10 transition-colors ${
        dragging ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200'
      }`}
    >
      <div className="max-w-2xl">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-500 mb-3">
          <FileSpreadsheet className="h-4 w-4 text-teal-700" />
          <span>Historical operational dataset – MetroPT-3</span>
          <span aria-hidden="true">·</span>
          <span>Awaiting CSV upload</span>
        </div>
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight mb-2">{title}</h2>
        <p className="text-sm text-slate-600 leading-relaxed mb-6">{description}</p>

        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            {uploading ? 'Processing CSV stream…' : 'Upload MetroPT-3 CSV'}
          </button>
          <span className="text-xs text-slate-500">
            Supports large files up to 512 MB · Streaming parser preserves original raw CSV untouched
          </span>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3.5 py-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-8 pt-6 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-slate-600">
          <div>
            <div className="font-semibold text-slate-800 mb-1">Expected Sensor Columns</div>
            <div className="font-mono text-[11px] text-slate-500 leading-relaxed">
              timestamp, TP2, TP3, H1, DV_pressure, Reservoirs, Oil_temperature, Motor_current, Caudal_impulses
            </div>
          </div>
          <div>
            <div className="font-semibold text-slate-800 mb-1">Strict Data Integrity</div>
            <div>Zero synthetic readings, zero fabricated failure dates, zero silent missing-value imputation.</div>
          </div>
          <div>
            <div className="font-semibold text-slate-800 mb-1">Dataset Scope Limitation</div>
            <div>MetroPT-3 records one industrial air compressor only; models should not be generalized blindly.</div>
          </div>
        </div>
      </div>
    </div>
  );
}
