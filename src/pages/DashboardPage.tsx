import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import { api, type DashboardPayload } from '../services/api.ts';
import { EmptyDatasetBanner } from '../components/EmptyDatasetBanner.tsx';
import { HealthStatusText, SeverityText } from '../components/SeverityText.tsx';
import type { PageId } from '../../types/index.ts';

interface DashboardPageProps {
  onNavigate: (page: PageId) => void;
  onDatasetChanged: () => void;
}

export function DashboardPage({ onNavigate, onDatasetChanged }: DashboardPageProps) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  async function load(sd = startDate, ed = endDate) {
    setLoading(true);
    setError(null);
    try {
      const payload = await api.getDashboard(sd || undefined, ed || undefined);
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-lg p-5 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
        <span>{error}</span>
        <button
          type="button"
          onClick={() => load()}
          className="px-3 py-1.5 text-xs font-medium text-red-800 border border-red-300 hover:bg-red-100 rounded-md cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data?.datasetLoaded || !data.dataset) {
    return (
      <EmptyDatasetBanner
        onUploaded={() => {
          onDatasetChanged();
          load();
        }}
      />
    );
  }

  const ds = data.dataset;
  const isoModel = data.modelComparison.find((m) => m.modelKey === 'isolation_forest');
  const latestSensors = data.latestRecord?.sensors ?? {};
  const formatTs = (v: string) => (v.length >= 16 ? v.slice(5, 16) : v);

  const chartConfigs = [
    { key: 'Oil_temperature', label: 'Oil Temperature', unit: '°C', color: '#dc2626' },
    { key: 'Motor_current', label: 'Motor Current', unit: 'A', color: '#1d4ed8' },
    { key: 'TP2', label: 'TP2 Compressor Pressure', unit: 'bar', color: '#0d9488' },
    { key: 'TP3', label: 'TP3 Panel Pressure', unit: 'bar', color: '#0369a1' },
    { key: 'Reservoirs', label: 'Reservoirs Pressure', unit: 'bar', color: '#475569' },
  ].filter((cfg) => ds.sensorColumns.includes(cfg.key));

  return (
    <div className="space-y-6">
      {/* Scope & Date Filter Bar */}
      <div className="flex flex-wrap items-end justify-between gap-4 bg-white border border-slate-200 rounded-lg px-5 py-4">
        <div className="space-y-0.5 text-xs text-slate-600">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-sm font-bold text-[#0B192C] tracking-tight">FaultVision</span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="text-sm font-semibold text-slate-900">{ds.fileName}</span>
          </div>
          <div className="text-[11px] text-slate-500">
            Industrial Machine Health &amp; Predictive Maintenance
          </div>
          <div className="font-mono tabular-nums text-[11px] text-slate-500">
            {ds.startTimestamp ?? 'N/A'} to {ds.endTimestamp ?? 'N/A'} · Quality {ds.qualityScore}% · Single industrial air compressor
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2.5">
          <label className="text-[11px] text-slate-500 flex flex-col gap-1">
            Start Date
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-800"
            />
          </label>
          <label className="text-[11px] text-slate-500 flex flex-col gap-1">
            End Date
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-800"
            />
          </label>
          <button
            type="button"
            onClick={() => load(startDate, endDate)}
            className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
          >
            Apply Range
          </button>
          {(startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setStartDate('');
                setEndDate('');
                load('', '');
              }}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs text-slate-500 mb-1.5">Total Records</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {ds.totalRecords.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {ds.sensorColumns.length} sensor parameters · {ds.sampledRecords.toLocaleString()} indexed
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs text-slate-500 mb-1.5">Detected Anomalies</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {isoModel ? data.anomalyCount.toLocaleString() : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {isoModel
              ? `${data.openAlertCount} open alert(s) · Isolation Forest`
              : 'Train models to detect anomalies'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs text-slate-500 mb-1.5">Documented Failure Events</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {data.failureEventCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {data.failureEventCount === 0
              ? 'Add verified intervals in ML page'
              : 'Aligned for chronological evaluation'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs text-slate-500 mb-1.5">Historical Health Snapshot</div>
          <div className="mt-1">
            <HealthStatusText status={data.healthSummary.status} />
          </div>
          <div className="text-[11px] text-slate-500 mt-1.5 font-mono truncate">
            {data.latestRecord?.timestamp ?? 'No timestamp'}
          </div>
        </div>
      </div>

      {/* Latest Recorded Sensor Readings */}
      {data.latestRecord && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Latest Recorded Sensor Measurements</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Historical timestamp <span className="font-mono">{data.latestRecord.timestamp}</span> · Not a live compressor feed
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('health')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer whitespace-nowrap"
            >
              Inspect Health History
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-x-4 gap-y-3 border-t border-slate-100 pt-4">
            {ds.sensorColumns.slice(0, 8).map((col) => (
              <div key={col} className="min-w-0">
                <div className="text-[11px] text-slate-500 truncate">{col}</div>
                <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 mt-0.5">
                  {latestSensors[col] !== undefined ? Number(latestSensors[col]).toFixed(2) : '—'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Real Dataset Statistics: Temperature, Motor Current, Missing Values, Time Range & Pressure */}
      {data.sensorSummary && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Temperature Statistics */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-baseline justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-900">Oil Temperature Statistics</h2>
                <span className="text-[11px] font-mono text-slate-500">
                  {data.sensorSummary.temperatureStats?.unit ?? '°C'}
                </span>
              </div>
              {data.sensorSummary.temperatureStats ? (
                <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                  <div>
                    <div className="text-slate-500">Mean</div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                      {data.sensorSummary.temperatureStats.mean?.toFixed(2) ?? '—'} °C
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Std Dev</div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                      {data.sensorSummary.temperatureStats.std?.toFixed(2) ?? '—'} °C
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Min</div>
                    <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                      {data.sensorSummary.temperatureStats.min?.toFixed(2) ?? '—'} °C
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Max</div>
                    <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                      {data.sensorSummary.temperatureStats.max?.toFixed(2) ?? '—'} °C
                    </div>
                  </div>
                  <div className="col-span-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500 font-mono tabular-nums">
                    Median: {data.sensorSummary.temperatureStats.median?.toFixed(2) ?? '—'} °C · Missing:{' '}
                    {data.sensorSummary.temperatureStats.missingCount.toLocaleString()}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Column Oil_temperature not found in uploaded CSV.</p>
              )}
            </div>

            {/* Motor Current Statistics */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-baseline justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-900">Motor Current Statistics</h2>
                <span className="text-[11px] font-mono text-slate-500">
                  {data.sensorSummary.motorCurrentStats?.unit ?? 'A'}
                </span>
              </div>
              {data.sensorSummary.motorCurrentStats ? (
                <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                  <div>
                    <div className="text-slate-500">Mean</div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                      {data.sensorSummary.motorCurrentStats.mean?.toFixed(3) ?? '—'} A
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Std Dev</div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                      {data.sensorSummary.motorCurrentStats.std?.toFixed(3) ?? '—'} A
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Min</div>
                    <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                      {data.sensorSummary.motorCurrentStats.min?.toFixed(3) ?? '—'} A
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Max</div>
                    <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                      {data.sensorSummary.motorCurrentStats.max?.toFixed(3) ?? '—'} A
                    </div>
                  </div>
                  <div className="col-span-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500 font-mono tabular-nums">
                    Median: {data.sensorSummary.motorCurrentStats.median?.toFixed(3) ?? '—'} A · Missing:{' '}
                    {data.sensorSummary.motorCurrentStats.missingCount.toLocaleString()}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Column Motor_current not found in uploaded CSV.</p>
              )}
            </div>

            {/* Missing Values & Time Range */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-baseline justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-900">Data Integrity & Time Range</h2>
                <span className="text-[11px] font-mono text-slate-500">exact scan</span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                <div>
                  <div className="text-slate-500">Missing Values</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {data.sensorSummary.missingValueCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Duplicate Rows</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {ds.duplicateRowCount.toLocaleString()}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-slate-500">Dataset Time Range</div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-800 mt-0.5">
                    {data.sensorSummary.timeRange.start ?? 'N/A'} → {data.sensorSummary.timeRange.end ?? 'N/A'}
                  </div>
                </div>
                <div className="col-span-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500 tabular-nums">
                  {data.sensorSummary.columnCounts.numeric} continuous · {data.sensorSummary.columnCounts.binary} binary ·{' '}
                  {data.sensorSummary.columnCounts.rawTotal} raw columns
                </div>
              </div>
            </div>
          </div>

          {/* Pressure Statistics Table */}
          {data.sensorSummary.pressureStats.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Pressure Sensor Statistics (bar)</h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Exact statistics computed across all {ds.totalRecords.toLocaleString()} uploaded CSV rows. Pressure and motor current are not vibration measurements.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('dataset')}
                  className="text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer whitespace-nowrap"
                >
                  Inspect Full Schema
                </button>
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Sensor</th>
                    <th className="py-2 pr-3 font-medium">Measured Channel</th>
                    <th className="py-2 pr-3 font-medium text-right">Min</th>
                    <th className="py-2 pr-3 font-medium text-right">Max</th>
                    <th className="py-2 pr-3 font-medium text-right">Mean</th>
                    <th className="py-2 pr-3 font-medium text-right">Median</th>
                    <th className="py-2 pr-3 font-medium text-right">Std Dev</th>
                    <th className="py-2 font-medium text-right">Missing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.sensorSummary.pressureStats.map((ps) => (
                    <tr key={ps.name} className="hover:bg-slate-50">
                      <td className="py-2 pr-3 font-mono font-medium text-slate-900 whitespace-nowrap">{ps.name}</td>
                      <td className="py-2 pr-3 text-slate-600 max-w-md truncate" title={ps.description}>
                        {ps.description}
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-right text-slate-800">
                        {ps.min?.toFixed(3) ?? '—'}
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-right text-slate-800">
                        {ps.max?.toFixed(3) ?? '—'}
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-right font-medium text-slate-900">
                        {ps.mean?.toFixed(3) ?? '—'}
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-right text-slate-800">
                        {ps.median?.toFixed(3) ?? '—'}
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-right text-slate-800">
                        {ps.std?.toFixed(3) ?? '—'}
                      </td>
                      <td className="py-2 font-mono tabular-nums text-right text-slate-700">
                        {ps.missingCount.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-slate-500">
                Dataset scope note: MetroPT-3 contains no Machine ID, vibration, operating hours, maintenance log, failure date, or censoring columns.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Time-Series Sensor Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {chartConfigs.map((cfg) => (
          <div key={cfg.key} className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-baseline justify-between mb-3">
              <h3 className="text-sm font-semibold text-slate-900">{cfg.label}</h3>
              <span className="text-[11px] font-mono text-slate-500">{cfg.unit}</span>
            </div>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.chartSeries} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="timestamp"
                    tickFormatter={formatTs}
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    minTickGap={32}
                  />
                  <YAxis tick={{ fontSize: 10, fill: '#64748b' }} domain={['auto', 'auto']} />
                  <Tooltip
                    contentStyle={{ fontSize: 12, borderColor: '#cbd5e1', borderRadius: 6 }}
                    labelClassName="font-mono text-[11px]"
                  />
                  <Line
                    type="monotone"
                    dataKey={cfg.key}
                    stroke={cfg.color}
                    strokeWidth={1.6}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        ))}

        {/* Anomaly Score Trend */}
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-baseline justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Anomaly Score Trend</h3>
            <span className="text-[11px] font-mono text-slate-500">Isolation score (not failure prob.)</span>
          </div>
          {isoModel ? (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.chartSeries} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="timestamp"
                    tickFormatter={formatTs}
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    minTickGap={32}
                  />
                  <YAxis domain={[0, 1]} tick={{ fontSize: 10, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{ fontSize: 12, borderColor: '#cbd5e1', borderRadius: 6 }}
                    labelClassName="font-mono text-[11px]"
                  />
                  <Area
                    type="monotone"
                    dataKey="anomalyScore"
                    stroke="#0d9488"
                    fill="#ccfbf1"
                    strokeWidth={1.6}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-52 flex flex-col items-center justify-center text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-md px-4">
              <p className="mb-3">Models have not been trained on this dataset yet.</p>
              <button
                type="button"
                onClick={() => onNavigate('ml')}
                className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
              >
                Open ML Prediction
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Model Status & Recent Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-900">Model Status Summary</h2>
            <button
              type="button"
              onClick={() => onNavigate('ml')}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
            >
              Configure
            </button>
          </div>
          {data.modelComparison.length === 0 ? (
            <p className="text-xs text-slate-500 leading-relaxed">
              No model runs recorded yet. Visit ML Prediction to train the statistical rule-based baseline and Isolation Forest on your chronological dataset split.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.modelComparison.map((m) => (
                <div key={m.modelKey} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">{m.modelName}</span>
                    <span className="text-[11px] font-medium text-slate-500">
                      {m.status === 'trained' ? 'Trained' : 'Insufficient evidence'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                    {m.status === 'trained'
                      ? `${m.detectedAnomalies} anomalies · P: ${m.precision ?? 'N/A'} · R: ${m.recall ?? 'N/A'} · F1: ${m.f1Score ?? 'N/A'}`
                      : m.explanation.slice(0, 95)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-900">Recent Inspection Alerts</h2>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
            >
              View All
            </button>
          </div>
          {data.recentAlerts.length === 0 ? (
            <p className="text-xs text-slate-500">No alerts generated yet. Run ML training to generate anomaly-based alerts.</p>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Timestamp</th>
                  <th className="py-2 pr-3 font-medium">Severity</th>
                  <th className="py-2 pr-3 font-medium">Sensor</th>
                  <th className="py-2 pr-3 font-medium text-right">Score</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentAlerts.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">{a.timestamp}</td>
                    <td className="py-2.5 pr-3"><SeverityText severity={a.severity} /></td>
                    <td className="py-2.5 pr-3 font-mono text-slate-800">{a.sensorParameter}</td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-right text-slate-700">
                      {a.anomalyScore !== null ? a.anomalyScore.toFixed(3) : '—'}
                    </td>
                    <td className="py-2.5 text-slate-600">{a.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
