import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { api, type EdaPayload } from '../services/api.ts';
import { EmptyDatasetBanner } from '../components/EmptyDatasetBanner.tsx';

interface AnalyticsPageProps {
  onDatasetChanged: () => void;
}

function corrColor(val: number): string {
  if (val >= 0.7) return 'bg-blue-700 text-white';
  if (val >= 0.35) return 'bg-blue-200 text-blue-950';
  if (val > -0.35) return 'bg-slate-50 text-slate-700';
  if (val > -0.7) return 'bg-teal-100 text-teal-950';
  return 'bg-teal-700 text-white';
}

export function AnalyticsPage({ onDatasetChanged }: AnalyticsPageProps) {
  const [sensor, setSensor] = useState('Oil_temperature');
  const [sensorY, setSensorY] = useState('Motor_current');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sensorList, setSensorList] = useState<string[]>([]);
  const [eda, setEda] = useState<EdaPayload | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadEda(s = sensor, sy = sensorY, sd = startDate, ed = endDate) {
    setLoading(true);
    try {
      const payload = await api.getEda(s, sy, sd || undefined, ed || undefined);
      setEda(payload);
      if (payload.columnStats && payload.columnStats.length > 0) {
        const names = payload.columnStats.map((c) => c.name);
        setSensorList(names);
        if (!names.includes(s)) setSensor(names[0]);
        if (!names.includes(sy)) setSensorY(names[Math.min(1, names.length - 1)]);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadEda();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading && !eda) {
    return <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />;
  }

  if (!eda?.datasetLoaded) {
    return (
      <EmptyDatasetBanner
        title="No Sensor Data Available for Analytics"
        description="Upload your MetroPT-3 CSV dataset to explore real time-series trends, exact statistical moments (mean, median, std, variance, skewness, kurtosis), distributions, scatter relationships, and Pearson correlation matrices."
        onUploaded={() => {
          onDatasetChanged();
          loadEda();
        }}
      />
    );
  }

  const activeColStats = eda.columnStats?.find((c) => c.name === (eda.sensor ?? sensor));
  const normalScatter = eda.scatter.filter((pt) => !pt.isAnomaly);
  const anomalyScatter = eda.scatter.filter((pt) => pt.isAnomaly);

  return (
    <div className="space-y-6">
      {/* Controls */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-end gap-3">
        <label className="text-[11px] text-slate-500 flex flex-col gap-1">
          Primary Sensor (X)
          <select
            value={sensor}
            onChange={(e) => {
              setSensor(e.target.value);
              loadEda(e.target.value, sensorY, startDate, endDate);
            }}
            className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-900"
          >
            {sensorList.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>

        <label className="text-[11px] text-slate-500 flex flex-col gap-1">
          Compare Sensor (Y)
          <select
            value={sensorY}
            onChange={(e) => {
              setSensorY(e.target.value);
              loadEda(sensor, e.target.value, startDate, endDate);
            }}
            className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-900"
          >
            {sensorList.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>

        <label className="text-[11px] text-slate-500 flex flex-col gap-1">
          Start Date
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
          />
        </label>

        <label className="text-[11px] text-slate-500 flex flex-col gap-1">
          End Date
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
          />
        </label>

        <button
          type="button"
          onClick={() => loadEda(sensor, sensorY, startDate, endDate)}
          className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
        >
          Update Analysis
        </button>
      </div>

      {/* Exact Statistical Summary */}
      {activeColStats && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Statistical Moments — <span className="font-mono">{activeColStats.name}</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">{activeColStats.description}</p>
            </div>
            <span className="text-xs font-mono text-slate-500">Unit: {activeColStats.unit}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-4 pt-3 border-t border-slate-100 text-xs">
            {[
              ['Mean', activeColStats.mean],
              ['Median', activeColStats.median],
              ['Min', activeColStats.min],
              ['Max', activeColStats.max],
              ['Std Dev', activeColStats.std],
              ['Variance', activeColStats.variance],
              ['Skewness', activeColStats.skewness],
              ['Kurtosis', activeColStats.kurtosis],
            ].map(([label, val]) => (
              <div key={String(label)}>
                <div className="text-slate-500">{label}</div>
                <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 mt-0.5">
                  {val !== null && val !== undefined ? Number(val).toFixed(4) : '—'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Time-Series + Normal vs Abnormal */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">
            Time-Series: <span className="font-mono">{sensor}</span> vs Time
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={eda.series} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(v) => (String(v).length >= 16 ? String(v).slice(5, 16) : String(v))}
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  minTickGap={30}
                />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} domain={['auto', 'auto']} />
                <Tooltip contentStyle={{ fontSize: 12, borderColor: '#cbd5e1', borderRadius: 6 }} />
                <Line type="monotone" dataKey="value" name={sensor} stroke="#1d4ed8" strokeWidth={1.6} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-2">Normal vs Anomalous Comparison</h3>
            <p className="text-xs text-slate-500 mb-4">
              Computed across {eda.sampledCount?.toLocaleString() ?? 0} chronological sample records in the selected range.
            </p>
            <div className="space-y-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                <div className="text-slate-500">Normal Observations</div>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="font-mono tabular-nums text-base font-semibold text-emerald-700">
                    {eda.comparison?.normalMean ?? '—'}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    n = {eda.comparison?.normalCount.toLocaleString() ?? 0}
                  </span>
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                <div className="text-slate-500">Anomalous Observations</div>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="font-mono tabular-nums text-base font-semibold text-red-700">
                    {eda.comparison?.anomalyMean ?? '—'}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    n = {eda.comparison?.anomalyCount.toLocaleString() ?? 0}
                  </span>
                </div>
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 mt-4 leading-relaxed">
            Anomalous labels appear after running Isolation Forest training in ML Prediction.
          </p>
        </div>
      </div>

      {/* Distribution Histogram + Scatter Plot */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">
            Distribution Histogram: <span className="font-mono">{sensor}</span>
          </h3>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={eda.histogram} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="binLabel" tick={{ fontSize: 10, fill: '#64748b' }} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                <Tooltip contentStyle={{ fontSize: 12, borderColor: '#cbd5e1', borderRadius: 6 }} />
                <Bar dataKey="normalCount" stackId="a" name="Normal" fill="#0d9488" isAnimationActive={false} />
                <Bar dataKey="anomalyCount" stackId="a" name="Anomalous" fill="#dc2626" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">
            Scatter Relationship: <span className="font-mono">{sensor}</span> vs <span className="font-mono">{sensorY}</span>
          </h3>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 4, right: 12, bottom: 0, left: -12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" dataKey="x" name={sensor} tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis type="number" dataKey="y" name={sensorY} tick={{ fontSize: 10, fill: '#64748b' }} />
                <ZAxis range={[22, 22]} />
                <Tooltip cursor={{ strokeDasharray: '3 3' }} contentStyle={{ fontSize: 12, borderColor: '#cbd5e1', borderRadius: 6 }} />
                <Scatter name="Normal" data={normalScatter} fill="#1d4ed8" fillOpacity={0.55} isAnimationActive={false} />
                <Scatter name="Anomalous" data={anomalyScatter} fill="#dc2626" fillOpacity={0.85} isAnimationActive={false} />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Sensor Correlation Heatmap */}
      {eda.correlation && eda.correlation.columns.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Pearson Sensor Correlation Matrix</h3>
            <span className="text-[11px] text-slate-500">Computed single-pass across the entire uploaded CSV</span>
          </div>
          <table className="border-collapse text-[11px] font-mono tabular-nums">
            <thead>
              <tr>
                <th className="p-1.5 text-left text-slate-500 font-medium" />
                {eda.correlation.columns.map((col) => (
                  <th key={col} className="p-1.5 text-slate-600 font-medium whitespace-nowrap text-center">
                    {col.length > 10 ? col.slice(0, 10) : col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {eda.correlation.columns.map((rowCol, rIdx) => (
                <tr key={rowCol}>
                  <td className="p-1.5 pr-3 text-slate-700 font-medium whitespace-nowrap">{rowCol}</td>
                  {eda.correlation!.matrix[rIdx].map((val, cIdx) => (
                    <td
                      key={cIdx}
                      title={`${rowCol} vs ${eda.correlation!.columns[cIdx]}: ${val.toFixed(3)}`}
                      className={`p-1.5 text-center border border-white min-w-[52px] ${corrColor(val)}`}
                    >
                      {val.toFixed(2)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
