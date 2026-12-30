import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Play, Plus, Trash2 } from 'lucide-react';
import { api } from '../services/api.ts';
import { EmptyDatasetBanner } from '../components/EmptyDatasetBanner.tsx';
import type {
  AppSettings,
  FailureInterval,
  ModelComparisonRow,
  PredictionRecord,
} from '../../types/index.ts';

interface MlPredictionPageProps {
  onDatasetChanged: () => void;
}

export function MlPredictionPage({ onDatasetChanged }: MlPredictionPageProps) {
  const [loading, setLoading] = useState(true);
  const [training, setTraining] = useState(false);
  const [datasetLoaded, setDatasetLoaded] = useState(false);
  const [sensorColumns, setSensorColumns] = useState<string[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [comparison, setComparison] = useState<ModelComparisonRow[]>([]);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [intervals, setIntervals] = useState<FailureInterval[]>([]);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Add failure interval form
  const [ivStart, setIvStart] = useState('');
  const [ivEnd, setIvEnd] = useState('');
  const [ivComponent, setIvComponent] = useState('APU Air Leak');
  const [ivSeverity, setIvSeverity] = useState('Critical');
  const [ivSource, setIvSource] = useState('');
  const [ivNotes, setIvNotes] = useState('');

  // Single-record tester
  const [selectedPred, setSelectedPred] = useState<PredictionRecord | null>(null);

  async function loadSummary() {
    setLoading(true);
    try {
      const res = await api.getMlSummary();
      setDatasetLoaded(res.datasetLoaded);
      setSensorColumns(res.sensorColumns ?? []);
      setSettings(res.settings);
      setComparison(res.comparison);
      setPredictions(res.predictions);
      setIntervals(res.failureIntervals);
      if (res.predictions.length > 0 && !selectedPred) {
        setSelectedPred(res.predictions[0]);
      }
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : 'Failed to load ML summary.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSummary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleTrain() {
    if (!settings) return;
    setTraining(true);
    setStatusMsg(null);
    try {
      const res = await api.trainModels({
        contaminationRate: settings.contaminationRate,
        ruleStdMultiplier: settings.ruleStdMultiplier,
        nTrees: settings.nTrees,
        trainSplitRatio: settings.trainSplitRatio,
        selectedFeatures: settings.selectedFeatures,
      });
      setStatusMsg({
        type: 'success',
        text: `Training complete on ${res.totalEvaluated.toLocaleString()} chronological records. Isolation Forest threshold: ${res.isoThreshold.toFixed(3)}. Generated ${res.generatedAlerts} inspection alert(s).`,
      });
      await loadSummary();
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : 'Model training failed.' });
    } finally {
      setTraining(false);
    }
  }

  async function handleAddInterval(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    try {
      await api.addFailureInterval({
        startTimestamp: ivStart,
        endTimestamp: ivEnd,
        component: ivComponent,
        severity: ivSeverity,
        sourceDocument: ivSource,
        verificationStatus: 'Documented',
        notes: ivNotes,
      });
      setIvStart('');
      setIvEnd('');
      setIvSource('');
      setIvNotes('');
      setStatusMsg({
        type: 'success',
        text: 'Documented failure interval added. Retrain models to align timestamps chronologically.',
      });
      await loadSummary();
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : 'Failed to add interval.' });
    }
  }

  async function handleDeleteInterval(id: number) {
    await api.deleteFailureInterval(id);
    await loadSummary();
  }

  if (loading && !settings) {
    return <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />;
  }

  if (!datasetLoaded) {
    return (
      <EmptyDatasetBanner
        title="Upload MetroPT-3 CSV to Train ML Models"
        description="Rule-Based Baseline, Isolation Forest anomaly detection, and guarded Random Forest evaluation run strictly on your uploaded historical dataset with chronological splitting."
        onUploaded={() => {
          onDatasetChanged();
          loadSummary();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Training Config & Run */}
      {settings && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Train & Compare Models</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Strict chronological split prevents future data leakage. Deterministic seed ensures reproducible training.
              </p>
            </div>
            <button
              type="button"
              disabled={training}
              onClick={handleTrain}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              {training ? 'Training Pipeline…' : 'Run Training Pipeline'}
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
            <label className="text-xs text-slate-600 flex flex-col gap-1">
              Rule Std Multiplier (±k·σ)
              <input
                type="number"
                step="0.25"
                min="1.5"
                max="6"
                value={settings.ruleStdMultiplier}
                onChange={(e) => setSettings({ ...settings, ruleStdMultiplier: Number(e.target.value) })}
                className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
              />
            </label>
            <label className="text-xs text-slate-600 flex flex-col gap-1">
              Isolation Forest Trees
              <input
                type="number"
                step="10"
                min="20"
                max="200"
                value={settings.nTrees}
                onChange={(e) => setSettings({ ...settings, nTrees: Number(e.target.value) })}
                className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
              />
            </label>
            <label className="text-xs text-slate-600 flex flex-col gap-1">
              Contamination Rate (0.01–0.20)
              <input
                type="number"
                step="0.005"
                min="0.005"
                max="0.25"
                value={settings.contaminationRate}
                onChange={(e) => setSettings({ ...settings, contaminationRate: Number(e.target.value) })}
                className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
              />
            </label>
            <label className="text-xs text-slate-600 flex flex-col gap-1">
              Chronological Train Split Ratio
              <input
                type="number"
                step="0.05"
                min="0.5"
                max="0.85"
                value={settings.trainSplitRatio}
                onChange={(e) => setSettings({ ...settings, trainSplitRatio: Number(e.target.value) })}
                className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
              />
            </label>
          </div>

          <div>
            <div className="text-[11px] text-slate-500 mb-2">Selected Sensor Features</div>
            <div className="flex flex-wrap gap-2">
              {sensorColumns.map((col) => {
                const checked = settings.selectedFeatures.includes(col);
                return (
                  <label
                    key={col}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border rounded-md cursor-pointer ${
                      checked
                        ? 'bg-blue-50 border-blue-300 text-blue-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = checked
                          ? settings.selectedFeatures.filter((f) => f !== col)
                          : [...settings.selectedFeatures, col];
                        if (next.length > 0) setSettings({ ...settings, selectedFeatures: next });
                      }}
                    />
                    {col}
                  </label>
                );
              })}
            </div>
          </div>

          {statusMsg && (
            <div
              className={`mt-4 flex items-start gap-2 text-xs rounded-md px-3.5 py-2.5 border ${
                statusMsg.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {statusMsg.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}
        </div>
      )}

      {/* Model Comparison Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Model Comparison Table</h2>
        {comparison.length === 0 ? (
          <p className="text-xs text-slate-500">Click "Run Training Pipeline" above to train and compare models.</p>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-medium">Model</th>
                <th className="py-2 pr-3 font-medium">Learning Type</th>
                <th className="py-2 pr-3 font-medium">Training / Testing Split</th>
                <th className="py-2 pr-3 font-medium text-right">Precision</th>
                <th className="py-2 pr-3 font-medium text-right">Recall</th>
                <th className="py-2 pr-3 font-medium text-right">F1</th>
                <th className="py-2 pr-3 font-medium text-right">False Alarms/Day</th>
                <th className="py-2 font-medium">Limitations</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {comparison.map((m) => (
                <tr key={m.modelKey}>
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-slate-900">{m.modelName}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                      {m.status === 'trained'
                        ? `${m.detectedAnomalies} anomalies flagged`
                        : 'Insufficient evidence'}
                    </div>
                  </td>
                  <td className="py-3 pr-3 text-slate-700 whitespace-nowrap">{m.learningType}</td>
                  <td className="py-3 pr-3 font-mono text-[11px] text-slate-600">
                    <div>Train ({m.trainingRows}): {m.trainingPeriod ?? '—'}</div>
                    <div>Test ({m.testingRows}): {m.testingPeriod ?? '—'}</div>
                  </td>
                  <td className="py-3 pr-3 font-mono tabular-nums text-right">
                    {m.precision !== null ? m.precision.toFixed(3) : 'N/A'}
                  </td>
                  <td className="py-3 pr-3 font-mono tabular-nums text-right">
                    {m.recall !== null ? m.recall.toFixed(3) : 'N/A'}
                  </td>
                  <td className="py-3 pr-3 font-mono tabular-nums text-right">
                    {m.f1Score !== null ? m.f1Score.toFixed(3) : 'N/A'}
                  </td>
                  <td className="py-3 pr-3 font-mono tabular-nums text-right">
                    {m.falseAlarmsPerDay !== null ? m.falseAlarmsPerDay.toFixed(2) : 'N/A'}
                  </td>
                  <td className="py-3 text-[11px] text-slate-600 max-w-xs leading-relaxed">
                    {m.limitations}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Documented Failure Event Intervals */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-1">
          Documented Failure-Event Intervals
        </h2>
        <p className="text-xs text-slate-500 mb-4">
          Align verified air-leak failure intervals strictly from published MetroPT-3 documentation (e.g., Veloso et al., 2022 / UCI Machine Learning Repository). No synthetic failure labels are generated automatically.
        </p>

        <form onSubmit={handleAddInterval} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 mb-5">
          <input
            type="text"
            required
            placeholder="Start (YYYY-MM-DD HH:mm:ss)"
            value={ivStart}
            onChange={(e) => setIvStart(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
          />
          <input
            type="text"
            required
            placeholder="End (YYYY-MM-DD HH:mm:ss)"
            value={ivEnd}
            onChange={(e) => setIvEnd(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
          />
          <input
            type="text"
            required
            placeholder="Component / Failure mode"
            value={ivComponent}
            onChange={(e) => setIvComponent(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
          />
          <select
            value={ivSeverity}
            onChange={(e) => setIvSeverity(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
          <input
            type="text"
            required
            placeholder="Source citation / document"
            value={ivSource}
            onChange={(e) => setIvSource(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Interval
          </button>
        </form>

        {intervals.length === 0 ? (
          <div className="text-xs text-slate-500 border border-dashed border-slate-200 rounded-md px-4 py-4">
            Zero documented failure intervals registered. Supervised Random Forest remains paused until verified intervals are added.
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-medium">Start</th>
                <th className="py-2 pr-3 font-medium">End</th>
                <th className="py-2 pr-3 font-medium">Component</th>
                <th className="py-2 pr-3 font-medium">Source Document</th>
                <th className="py-2 pr-3 font-medium text-right">Aligned Rows</th>
                <th className="py-2 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {intervals.map((iv) => (
                <tr key={iv.id}>
                  <td className="py-2 pr-3 font-mono tabular-nums">{iv.startTimestamp}</td>
                  <td className="py-2 pr-3 font-mono tabular-nums">{iv.endTimestamp}</td>
                  <td className="py-2 pr-3 text-slate-800">{iv.component}</td>
                  <td className="py-2 pr-3 text-slate-600">{iv.sourceDocument}</td>
                  <td className="py-2 pr-3 font-mono tabular-nums text-right">{iv.alignedRowCount ?? '—'}</td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleDeleteInterval(iv.id)}
                      className="text-red-600 hover:text-red-800 cursor-pointer"
                      aria-label="Delete failure interval"
                    >
                      <Trash2 className="h-3.5 w-3.5 inline" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Top Anomalous Predictions & Explanation */}
      {predictions.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
          <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">Highest Anomaly Score Records</h2>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Timestamp</th>
                  <th className="py-2 pr-3 font-medium">Class</th>
                  <th className="py-2 pr-3 font-medium text-right">Iso Score</th>
                  <th className="py-2 pr-3 font-medium">Rule Flag</th>
                  <th className="py-2 font-medium">Top Sensor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {predictions.slice(0, 15).map((p) => {
                  const active = selectedPred?.id === p.id;
                  return (
                    <tr
                      key={p.id}
                      onClick={() => setSelectedPred(p)}
                      className={`cursor-pointer ${active ? 'bg-blue-50' : 'hover:bg-slate-50'}`}
                    >
                      <td className="py-2 pr-3 font-mono tabular-nums whitespace-nowrap">{p.timestamp}</td>
                      <td
                        className={`py-2 pr-3 font-medium ${
                          p.classification === 'Anomalous' ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {p.classification}
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-right font-semibold">
                        {p.anomalyScore.toFixed(4)}
                      </td>
                      <td className="py-2 pr-3 text-slate-600">{p.ruleFlagged ? 'Flagged' : 'Clear'}</td>
                      <td className="py-2 font-mono text-slate-800">{p.topSensor}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-2">Sensor Deviation Explanation</h2>
            {selectedPred ? (
              <div className="space-y-4">
                <div className="text-xs text-slate-600 leading-relaxed">{selectedPred.explanation}</div>
                <div className="space-y-2.5">
                  {selectedPred.contributions.slice(0, 6).map((c) => (
                    <div key={c.sensor}>
                      <div className="flex justify-between text-[11px] font-mono mb-1">
                        <span className="text-slate-800 font-medium">{c.sensor}</span>
                        <span className="tabular-nums text-slate-600">
                          {c.value} ({c.zScore > 0 ? '+' : ''}
                          {c.zScore}σ)
                        </span>
                      </div>
                      <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            Math.abs(c.zScore) >= 2.5 ? 'bg-red-600' : Math.abs(c.zScore) >= 1.5 ? 'bg-amber-500' : 'bg-teal-600'
                          }`}
                          style={{ width: `${Math.min(100, Math.round(c.contributionWeight * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Select a row to inspect per-sensor deviations.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
