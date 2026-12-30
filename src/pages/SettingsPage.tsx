import { useEffect, useState } from 'react';
import { CheckCircle2, Save } from 'lucide-react';
import { api } from '../services/api.ts';
import type { AppSettings, AuditLogEntry } from '../../types/index.ts';

export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [datasetSummary, setDatasetSummary] = useState<{
    fileName: string;
    totalRecords: number;
    columnCount: number;
    startTimestamp: string | null;
    endTimestamp: string | null;
  } | null>(null);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [saved, setSaved] = useState(false);

  async function load() {
    const [st, lg] = await Promise.all([api.getSettings(), api.getAuditLogs()]);
    setSettings(st.settings);
    setDatasetSummary(st.datasetSummary);
    setLogs(lg.logs);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaved(false);
    await api.saveSettings(settings);
    setSaved(true);
    const lg = await api.getAuditLogs();
    setLogs(lg.logs);
  }

  if (!settings) {
    return <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Model & Alert Threshold Configuration</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Changes persist in SQLite and are applied on subsequent model training runs.
            </p>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            Save Settings
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Contamination Rate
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
            Random Seed (Reproducibility)
            <input
              type="number"
              value={settings.randomSeed}
              onChange={(e) => setSettings({ ...settings, randomSeed: Number(e.target.value) })}
              className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Critical Alert Score Threshold
            <input
              type="number"
              step="0.02"
              min="0.5"
              max="0.99"
              value={settings.criticalScoreThreshold}
              onChange={(e) => setSettings({ ...settings, criticalScoreThreshold: Number(e.target.value) })}
              className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            High Alert Score Threshold
            <input
              type="number"
              step="0.02"
              min="0.45"
              max="0.95"
              value={settings.highScoreThreshold}
              onChange={(e) => setSettings({ ...settings, highScoreThreshold: Number(e.target.value) })}
              className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Medium Alert Score Threshold
            <input
              type="number"
              step="0.02"
              min="0.4"
              max="0.9"
              value={settings.mediumScoreThreshold}
              onChange={(e) => setSettings({ ...settings, mediumScoreThreshold: Number(e.target.value) })}
              className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Min History Rows (AT-02)
            <input
              type="number"
              min="30"
              value={settings.minHistoryForPrediction}
              onChange={(e) => setSettings({ ...settings, minHistoryForPrediction: Number(e.target.value) })}
              className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
        </div>

        {saved && (
          <div className="flex items-center gap-2 text-xs text-emerald-700">
            <CheckCircle2 className="h-4 w-4" />
            Settings saved to SQLite database.
          </div>
        )}
      </form>

      {/* Dataset Source & Runtime Information */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-xs text-slate-600">
          <h3 className="text-sm font-semibold text-slate-900">Dataset Attribution & Licence</h3>
          <p className="leading-relaxed">{settings.datasetAttribution}</p>
          {datasetSummary ? (
            <div className="pt-2 border-t border-slate-100 font-mono text-[11px] text-slate-500">
              Active file: {datasetSummary.fileName} · {datasetSummary.totalRecords.toLocaleString()} rows ·{' '}
              {datasetSummary.columnCount} cols
            </div>
          ) : (
            <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500">No dataset currently uploaded.</div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-xs text-slate-600">
          <h3 className="text-sm font-semibold text-slate-900">Execution Architecture Note</h3>
          <p className="leading-relaxed">
            In this hosted container environment, Python 3.11 is present without pip, Flask, pandas, or scikit-learn. To ensure real end-to-end execution, the live REST API, streaming CSV pipeline, SQLite database (<span className="font-mono">node:sqlite</span>), and ML algorithms run natively in Node.js / Express / TypeScript. Reference Python/Flask/scikit-learn scripts are included in <span className="font-mono">/machine_learning/python_reference/</span> for local Python reproduction.
          </p>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
        <h3 className="text-sm font-semibold text-slate-900 mb-3">System Audit Log</h3>
        {logs.length === 0 ? (
          <p className="text-xs text-slate-500">No audit events recorded yet.</p>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-medium">Timestamp</th>
                <th className="py-2 pr-3 font-medium">Action</th>
                <th className="py-2 pr-3 font-medium">Entity</th>
                <th className="py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2 pr-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {l.createdAt.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="py-2 pr-3 font-mono font-medium text-slate-800 whitespace-nowrap">{l.action}</td>
                  <td className="py-2 pr-3 text-slate-600 whitespace-nowrap">
                    {l.entityType} {l.entityId ? `#${l.entityId}` : ''}
                  </td>
                  <td className="py-2 text-slate-700">{l.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
