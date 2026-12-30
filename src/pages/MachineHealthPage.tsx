import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { api } from '../services/api.ts';
import { EmptyDatasetBanner } from '../components/EmptyDatasetBanner.tsx';
import { HealthStatusText } from '../components/SeverityText.tsx';
import { METROPT3_SENSOR_DICTIONARY, type SensorContribution } from '../../types/index.ts';

interface MachineHealthPageProps {
  onDatasetChanged: () => void;
}

type HealthPayload = Awaited<ReturnType<typeof api.getHealthMonitor>>;

export function MachineHealthPage({ onDatasetChanged }: MachineHealthPageProps) {
  const [data, setData] = useState<HealthPayload | null>(null);
  const [selectedTs, setSelectedTs] = useState<string>('');
  const [tsFilter, setTsFilter] = useState<'all' | 'anomalous'>('all');
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Custom sensor observation scoring state (pre-filled from selected historical reading)
  const [obsInputs, setObsInputs] = useState<Record<string, string>>({});
  const [obsScoring, setObsScoring] = useState(false);
  const [obsError, setObsError] = useState<string | null>(null);
  const [obsResult, setObsResult] = useState<{
    classification: 'Normal' | 'Anomalous';
    anomalyScore: number;
    threshold: number;
    topSensor: string;
    explanation: string;
    contributions: SensorContribution[];
    disclaimer: string;
  } | null>(null);

  // AT-02: New Machine / Insufficient Evidence verifier state
  const [at02Name, setAt02Name] = useState('Secondary Lathe #2 (New Asset)');
  const [at02Rows, setAt02Rows] = useState(45);
  const [at02Result, setAt02Result] = useState<{
    status: string;
    message: string;
    limitation: string;
    minimumRequiredRows: number;
  } | null>(null);

  function syncObservationInputs(res: HealthPayload) {
    if (!res.record) return;
    const features = res.modelInfo?.features ?? Object.keys(res.record.sensors);
    const next: Record<string, string> = {};
    for (const f of features) {
      const val = res.record.sensors[f];
      next[f] = val !== undefined && Number.isFinite(val) ? String(val) : '';
    }
    setObsInputs(next);
    setObsResult(null);
    setObsError(null);
  }

  async function load(ts?: string) {
    setLoading(true);
    setActionError(null);
    try {
      const res = await api.getHealthMonitor(ts);
      setData(res);
      if (res.record?.timestamp) {
        setSelectedTs(res.record.timestamp);
      }
      syncObservationInputs(res);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load machine health data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRetrain() {
    setRetraining(true);
    setActionError(null);
    try {
      await api.trainModels();
      onDatasetChanged();
      await load(selectedTs || undefined);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to train Isolation Forest model.');
    } finally {
      setRetraining(false);
    }
  }

  async function handleScoreObservation(e: React.FormEvent) {
    e.preventDefault();
    setObsScoring(true);
    setObsError(null);
    try {
      const sensors: Record<string, number> = {};
      for (const [k, raw] of Object.entries(obsInputs)) {
        if (raw.trim() === '') {
          throw new Error(`Enter a valid numeric value for ${k} (missing values are not replaced with 0).`);
        }
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          throw new Error(`Invalid numeric value "${raw}" for ${k}.`);
        }
        sensors[k] = n;
      }
      const res = await api.predictSingle(sensors, `Manual Check (based on ${selectedTs || 'observation'})`);
      setObsResult(res);
    } catch (err) {
      setObsError(err instanceof Error ? err.message : 'Failed to score sensor observation.');
      setObsResult(null);
    } finally {
      setObsScoring(false);
    }
  }

  async function handleRunAt02(e: React.FormEvent) {
    e.preventDefault();
    const res = await api.runAt02(at02Name, at02Rows);
    setAt02Result(res);
  }

  if (loading && !data) {
    return <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />;
  }

  const threshold = data?.modelInfo?.threshold ?? null;
  const score = data?.record?.anomalyScore ?? null;
  const modelFeatures = data?.modelInfo?.features ?? [];
  const anomalousList = data?.anomalousTimestamps ?? [];
  const highestAnomaly = anomalousList[0] ?? null;
  const selectableTimestamps =
    tsFilter === 'anomalous' && anomalousList.length > 0
      ? anomalousList.map((a) => ({
          value: a.timestamp,
          label: `${a.timestamp} (score ${a.score.toFixed(3)} · ${a.topSensor})`,
        }))
      : (data?.availableTimestamps ?? []).map((ts) => ({
          value: ts,
          label: anomalousList.some((a) => a.timestamp === ts) ? `${ts} [Anomalous]` : ts,
        }));

  return (
    <div className="space-y-6">
      {!data?.datasetLoaded ? (
        <EmptyDatasetBanner
          title="Insufficient Historical Evidence"
          description="No MetroPT-3 CSV dataset is loaded yet. Upload your CSV dataset to score historical compressor observations with Isolation Forest."
          onUploaded={() => {
            onDatasetChanged();
            load();
          }}
        />
      ) : (
        <>
          {/* Header: Condition, Anomaly Score, Threshold & Controls */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="text-xs text-slate-500">
                  Historical Compressor Condition · Offline Replay (Not Real-Time)
                  {data.datasetName ? ` · ${data.datasetName}` : ''}
                </div>
                <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5">
                  <HealthStatusText status={data.status} />
                  <span className="text-sm font-mono tabular-nums text-slate-900 font-semibold">
                    Anomaly score:{' '}
                    {score !== null ? score.toFixed(4) : 'Not scored'}
                  </span>
                  {threshold !== null && (
                    <span className="text-xs font-mono tabular-nums text-slate-600">
                      Threshold: {threshold.toFixed(4)}
                    </span>
                  )}
                  <span className="text-xs text-slate-500">
                    Failure probability: Not estimated
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {highestAnomaly && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setTsFilter('anomalous');
                      setSelectedTs(highestAnomaly.timestamp);
                      load(highestAnomaly.timestamp);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-md cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    Inspect Highest Anomaly
                  </button>
                )}
                <button
                  type="button"
                  disabled={retraining || loading}
                  onClick={handleRetrain}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${retraining ? 'animate-spin' : ''}`} />
                  {retraining ? 'Training…' : 'Retrain Isolation Forest'}
                </button>
              </div>
            </div>

            {actionError && (
              <div className="flex items-start gap-2 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md px-3.5 py-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{actionError}</span>
              </div>
            )}

            {/* Filter & Timestamp Selector Row */}
            {data.availableTimestamps.length > 0 && (
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex items-center p-0.5 bg-slate-100 rounded-md text-xs">
                    <button
                      type="button"
                      onClick={() => setTsFilter('all')}
                      className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                        tsFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      All Timestamps ({data.availableTimestamps.length})
                    </button>
                    <button
                      type="button"
                      disabled={anomalousList.length === 0}
                      onClick={() => {
                        setTsFilter('anomalous');
                        if (anomalousList[0]) {
                          setSelectedTs(anomalousList[0].timestamp);
                          load(anomalousList[0].timestamp);
                        }
                      }}
                      className={`px-2.5 py-1 rounded font-medium cursor-pointer disabled:opacity-40 ${
                        tsFilter === 'anomalous' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Anomalous Only ({anomalousList.length})
                    </button>
                  </div>

                  <label className="text-[11px] text-slate-500 flex flex-col gap-1">
                    Historical Timestamp Selector
                    <select
                      value={selectedTs}
                      onChange={(e) => {
                        setSelectedTs(e.target.value);
                        load(e.target.value);
                      }}
                      className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-900 min-w-[230px]"
                    >
                      {selectableTimestamps.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {data.record?.rowIdx !== undefined && (
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Row #{data.record.rowIdx.toLocaleString()} of {(data.datasetTotalRecords ?? 0).toLocaleString()}
                  </div>
                )}
              </div>
            )}

            {/* Score Position vs Decision Threshold */}
            {score !== null && threshold !== null && (
              <div className="pt-3 border-t border-slate-100 space-y-1.5">
                <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500">
                  <span>0.000 (typical / deep path)</span>
                  <span>
                    Decision threshold: <strong className="text-slate-800">{threshold.toFixed(4)}</strong>
                  </span>
                  <span>1.000 (highly isolated)</span>
                </div>
                <div className="relative h-2.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      score >= threshold ? 'bg-red-600' : 'bg-teal-600'
                    }`}
                    style={{ width: `${Math.max(1, Math.min(100, score * 100))}%` }}
                  />
                  <div
                    title={`Threshold ${threshold.toFixed(4)}`}
                    className="absolute inset-y-0 w-0.5 bg-slate-900"
                    style={{ left: `${Math.max(1, Math.min(99, threshold * 100))}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Exact Reason if Unscored OR Explanation + Anomaly vs Failure Distinction */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-2.5">
              <h2 className="text-sm font-semibold text-slate-900">
                {data.unscoredReason ? 'Why No Anomaly Score Was Calculated' : 'Observation Assessment & Score Meaning'}
              </h2>
              {data.unscoredReason ? (
                <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3.5 py-2.5 leading-relaxed">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>{data.unscoredReason}</span>
                </div>
              ) : (
                <>
                  <p className="text-xs text-slate-700 leading-relaxed">{data.message}</p>
                  <p className="text-[11px] text-slate-500 leading-relaxed pt-2 border-t border-slate-100">
                    <strong>What the score means:</strong> Isolation Forest outputs a score from <span className="font-mono">0</span> to{' '}
                    <span className="font-mono">1</span> based on how quickly an observation can be separated from historical training data.
                    Scores <span className="font-mono">≥ {threshold?.toFixed(3) ?? 'threshold'}</span> are classified as <strong>Anomalous</strong>;
                    scores below are classified as <strong>Normal</strong>.
                  </p>
                </>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
              <h2 className="text-sm font-semibold text-slate-900">Anomaly Detection vs. Failure Prediction</h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                An <strong>anomalous</strong> score flags an unusual sensor pattern compared to historical baseline data. It is <strong>not</strong> a confirmed mechanical failure, root-cause proof, or failure probability.
              </p>
              <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 space-y-1 font-mono tabular-nums">
                <div>Verified failure intervals: {data.modelInfo?.failureIntervalCount ?? 0}</div>
                <div>
                  Supervised RF status:{' '}
                  {data.modelInfo?.rfStatus === 'trained' ? 'Trained' : 'Insufficient evidence'}
                </div>
              </div>
            </div>
          </div>

          {/* Model Provenance Summary */}
          {data.modelInfo && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4 text-xs">
              <div>
                <div className="text-slate-500">Model</div>
                <div className="font-medium text-slate-900 mt-0.5">Isolation Forest</div>
              </div>
              <div>
                <div className="text-slate-500">Source</div>
                <div className="text-slate-800 mt-0.5">
                  {data.modelInfo.loadSource === 'auto_trained'
                    ? 'Auto-trained'
                    : data.modelInfo.loadSource === 'loaded_artifact'
                      ? 'Loaded saved artifact'
                      : 'Trained model cache'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Trees / Subsample</div>
                <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                  {data.modelInfo.nTrees} / {data.modelInfo.maxSamples}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Scored / Anomalous</div>
                <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                  {data.modelInfo.totalScored.toLocaleString()} / {data.modelInfo.totalAnomalies.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Contamination Setting</div>
                <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                  {(data.modelInfo.contaminationRate * 100).toFixed(1)}%
                </div>
              </div>
              <div>
                <div className="text-slate-500">Features Used</div>
                <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                  {data.modelInfo.features.length} sensor channels
                </div>
              </div>
            </div>
          )}

          {/* Sensor Readings & Statistical Deviations */}
          {data.record && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <h3 className="text-sm font-semibold text-slate-900 mb-1">
                  Actual Sensor Measurements at <span className="font-mono">{data.record.timestamp}</span>
                </h3>
                <p className="text-[11px] text-slate-500 mb-3">
                  Exact recorded values from the uploaded MetroPT-3 CSV. Pressure and motor current are not vibration.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  {Object.entries(data.record.sensors).map(([k, v]) => {
                    const dict = METROPT3_SENSOR_DICTIONARY[k];
                    const inModel = modelFeatures.includes(k);
                    return (
                      <div
                        key={k}
                        title={dict?.description ?? 'Recorded CSV channel'}
                        className="p-2.5 bg-slate-50 border border-slate-200 rounded-md"
                      >
                        <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
                          <span className="truncate font-mono">{k}</span>
                          {dict?.unit && <span className="shrink-0">{dict.unit}</span>}
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                          {Number.isFinite(Number(v)) ? Number(v).toFixed(3) : 'missing'}
                        </div>
                        {inModel && (
                          <div className="text-[10px] text-teal-700 mt-0.5">Model feature</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <h3 className="text-sm font-semibold text-slate-900 mb-1">
                  Measurement Deviations vs. Training Baseline
                </h3>
                <p className="text-[11px] text-slate-500 mb-3">
                  Highlights sensors furthest from the historical training mean (|z-score|). Statistical deviation shows correlation with isolation, <strong>not</strong> proven physical cause.
                </p>
                {data.record.contributions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {data.unscoredReason ?? 'No deviation breakdown available for this observation.'}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {data.record.contributions.map((c) => (
                      <div key={c.sensor}>
                        <div className="flex flex-wrap justify-between gap-x-2 text-xs font-mono mb-1">
                          <span className="text-slate-900 font-medium">{c.sensor}</span>
                          <span className="tabular-nums text-slate-600 text-[11px]">
                            {c.value} vs mean {c.mean} (σ={c.std}) · {c.zScore > 0 ? '+' : ''}
                            {c.zScore}σ · {c.direction}
                          </span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              c.direction === 'Normal' ? 'bg-teal-600' : 'bg-red-600'
                            }`}
                            style={{ width: `${Math.min(100, Math.round(c.contributionWeight * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Local Anomaly Trend Window */}
          {data.history.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Historical Anomaly Score Window Around Selected Timestamp
                </h3>
                {threshold !== null && (
                  <span className="text-[11px] font-mono text-slate-500">
                    Dashed line = Isolation threshold ({threshold.toFixed(3)})
                  </span>
                )}
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.history} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis
                      dataKey="timestamp"
                      tickFormatter={(v) => (String(v).length >= 16 ? String(v).slice(5, 16) : String(v))}
                      tick={{ fontSize: 10, fill: '#64748b' }}
                      minTickGap={28}
                    />
                    <YAxis domain={[0, 1]} tick={{ fontSize: 10, fill: '#64748b' }} />
                    <Tooltip
                      contentStyle={{ fontSize: 12, borderColor: '#cbd5e1', borderRadius: 6 }}
                      labelClassName="font-mono text-[11px]"
                    />
                    {threshold !== null && (
                      <ReferenceLine
                        y={threshold}
                        stroke="#dc2626"
                        strokeDasharray="4 4"
                        strokeWidth={1.4}
                      />
                    )}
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
            </div>
          )}

          {/* Custom Sensor Observation Scorer */}
          {modelFeatures.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Score a Sensor Observation (Isolation Forest Check)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pre-filled with the selected historical reading. Adjust any measurement to see how the trained Isolation Forest scores it statistically (never treated as a failure probability).
                </p>
              </div>
              <form onSubmit={handleScoreObservation} className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {modelFeatures.map((feat) => {
                    const dict = METROPT3_SENSOR_DICTIONARY[feat];
                    return (
                      <label key={feat} className="text-[11px] text-slate-600 flex flex-col gap-1">
                        <span className="font-mono text-slate-800 truncate">
                          {feat} {dict?.unit ? `(${dict.unit})` : ''}
                        </span>
                        <input
                          type="number"
                          step="any"
                          value={obsInputs[feat] ?? ''}
                          onChange={(e) =>
                            setObsInputs((prev) => ({ ...prev, [feat]: e.target.value }))
                          }
                          className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-900"
                        />
                      </label>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={obsScoring}
                    className="px-4 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    {obsScoring ? 'Scoring…' : 'Calculate Anomaly Score'}
                  </button>
                  <button
                    type="button"
                    onClick={() => data && syncObservationInputs(data)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    Reset to Selected Timestamp
                  </button>
                </div>
              </form>

              {obsError && (
                <div className="flex items-start gap-2 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md px-3.5 py-2.5">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{obsError}</span>
                </div>
              )}

              {obsResult && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <HealthStatusText status={obsResult.classification} />
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      Anomaly score: {obsResult.anomalyScore.toFixed(4)}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600">
                      Threshold: {obsResult.threshold.toFixed(4)}
                    </span>
                    <span className="text-slate-600">
                      Largest deviation: <span className="font-mono font-medium">{obsResult.topSensor}</span>
                    </span>
                  </div>
                  <p className="text-slate-700 leading-relaxed">{obsResult.explanation}</p>
                  <p className="text-[11px] text-slate-500">{obsResult.disclaimer}</p>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* AT-02 Acceptance Test Demonstration */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="mb-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Acceptance Test AT-02: New Machine / Insufficient Evidence Check
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Verify that machines with limited historical records never receive a confident or fabricated failure prediction.
          </p>
        </div>
        <form onSubmit={handleRunAt02} className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-slate-600 flex flex-col gap-1 flex-1 min-w-[200px]">
            Equipment Name
            <input
              type="text"
              value={at02Name}
              onChange={(e) => setAt02Name(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1 w-44">
            Available Historical Rows
            <input
              type="number"
              min="0"
              value={at02Rows}
              onChange={(e) => setAt02Rows(Number(e.target.value))}
              className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
            />
          </label>
          <button
            type="submit"
            className="px-4 py-1.5 text-xs font-medium text-white bg-slate-800 hover:bg-slate-900 rounded-md cursor-pointer whitespace-nowrap"
          >
            Run AT-02 Check
          </button>
        </form>
        {at02Result && (
          <div className="mt-4 bg-slate-50 border border-slate-200 rounded-md p-4 text-xs space-y-1.5">
            <div className="flex items-center gap-3">
              <HealthStatusText status={at02Result.status === 'Insufficient Evidence' ? 'Insufficient Evidence' : 'Normal'} />
              <span className="font-mono text-slate-500">
                Confidence score: Not generated (minimum {at02Result.minimumRequiredRows} rows required)
              </span>
            </div>
            <div className="font-medium text-slate-900">{at02Result.message}</div>
            <div className="text-slate-600">{at02Result.limitation}</div>
          </div>
        )}
      </div>
    </div>
  );
}
