import { useEffect, useState } from 'react';
import { api } from '../services/api.ts';
import { SeverityText } from '../components/SeverityText.tsx';
import type { AlertRecord } from '../../types/index.ts';

interface AlertsPageProps {
  onAlertsChanged: () => void;
}

export function AlertsPage({ onAlertsChanged }: AlertsPageProps) {
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [counts, setCounts] = useState({ total: 0, open: 0, acknowledged: 0, resolved: 0, critical: 0, high: 0 });
  const [severity, setSeverity] = useState('All');
  const [status, setStatus] = useState('All');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selected, setSelected] = useState<AlertRecord | null>(null);
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  async function loadAlerts(sv = severity, st = status, sd = startDate, ed = endDate) {
    setLoading(true);
    try {
      const res = await api.getAlerts({
        severity: sv,
        status: st,
        startDate: sd || undefined,
        endDate: ed || undefined,
      });
      setAlerts(res.alerts);
      setCounts(res.counts);
      if (selected) {
        const refreshed = res.alerts.find((a) => a.id === selected.id) ?? null;
        setSelected(refreshed);
        setComment(refreshed?.technicianComment ?? '');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAlerts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function updateAlert(id: number, nextStatus: AlertRecord['status'], nextComment?: string) {
    setSaving(true);
    try {
      const res = await api.updateAlert(id, {
        status: nextStatus,
        technicianComment: nextComment,
      });
      setSelected(res.alert);
      setComment(res.alert.technicianComment);
      await loadAlerts();
      onAlertsChanged();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Alert KPI Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          ['Total Alerts', counts.total, 'text-slate-900'],
          ['Open', counts.open, 'text-amber-700'],
          ['Acknowledged', counts.acknowledged, 'text-blue-700'],
          ['Resolved', counts.resolved, 'text-emerald-700'],
          ['Critical', counts.critical, 'text-red-700'],
          ['High', counts.high, 'text-amber-700'],
        ].map(([label, val, cls]) => (
          <div key={String(label)} className="bg-white border border-slate-200 rounded-lg px-4 py-3.5">
            <div className="text-[11px] text-slate-500">{label}</div>
            <div className={`font-mono tabular-nums text-xl font-semibold mt-0.5 ${cls}`}>{val}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-slate-500">Severity</span>
          <div className="flex items-center p-0.5 bg-slate-100 rounded-md">
            {['All', 'Critical', 'High', 'Medium', 'Low'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setSeverity(s);
                  loadAlerts(s, status, startDate, endDate);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                  severity === s ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <label className="text-[11px] text-slate-500 flex flex-col gap-1">
          Status
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              loadAlerts(severity, e.target.value, startDate, endDate);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
          >
            <option value="All">All</option>
            <option value="Open">Open</option>
            <option value="Acknowledged">Acknowledged</option>
            <option value="Resolved">Resolved</option>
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
          onClick={() => loadAlerts(severity, status, startDate, endDate)}
          className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
        >
          Filter
        </button>
      </div>

      {/* Disclaimer */}
      <div className="text-[11px] text-slate-500">
        Alerts are generated strictly from rule-based statistical deviations and Isolation Forest anomaly outputs. Alerts support inspection prioritization and never guarantee failure prevention.
      </div>

      {/* Master-Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Inspection Alerts</h2>
          {loading ? (
            <div className="h-40 animate-pulse bg-slate-50 rounded" />
          ) : alerts.length === 0 ? (
            <p className="text-xs text-slate-500 py-6">
              No alerts match the current filter. Upload a dataset and run ML training to generate anomaly-based alerts.
            </p>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">ID</th>
                  <th className="py-2 pr-3 font-medium">Timestamp</th>
                  <th className="py-2 pr-3 font-medium">Severity</th>
                  <th className="py-2 pr-3 font-medium">Sensor</th>
                  <th className="py-2 pr-3 font-medium text-right">Score</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {alerts.map((a) => (
                  <tr
                    key={a.id}
                    onClick={() => {
                      setSelected(a);
                      setComment(a.technicianComment);
                    }}
                    className={`cursor-pointer ${selected?.id === a.id ? 'bg-blue-50' : 'hover:bg-slate-50'}`}
                  >
                    <td className="py-2 pr-3 font-mono tabular-nums text-slate-500">#{a.id}</td>
                    <td className="py-2 pr-3 font-mono tabular-nums whitespace-nowrap">{a.timestamp}</td>
                    <td className="py-2 pr-3"><SeverityText severity={a.severity} /></td>
                    <td className="py-2 pr-3 font-mono text-slate-900">{a.sensorParameter}</td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-right">
                      {a.anomalyScore !== null ? a.anomalyScore.toFixed(3) : '—'}
                    </td>
                    <td className="py-2 text-slate-700">{a.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Alert Details & Technician Review</h2>
          {!selected ? (
            <p className="text-xs text-slate-500">Select an alert row to inspect details, acknowledge, resolve, or record technician comments.</p>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono text-slate-500">Alert #{selected.id}</span>
                <SeverityText severity={selected.severity} />
              </div>

              <div className="grid grid-cols-2 gap-3 border-y border-slate-100 py-3">
                <div>
                  <div className="text-slate-500">Sensor Parameter</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">{selected.sensorParameter}</div>
                </div>
                <div>
                  <div className="text-slate-500">Observed Value</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {selected.observedValue ?? '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Anomaly Score</div>
                  <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                    {selected.anomalyScore !== null ? selected.anomalyScore.toFixed(4) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Model Source</div>
                  <div className="text-slate-800 mt-0.5">{selected.modelSource}</div>
                </div>
              </div>

              <div>
                <div className="font-semibold text-slate-800 mb-1">Detected Condition</div>
                <div className="text-slate-600">{selected.detectedCondition}</div>
              </div>

              <div>
                <div className="font-semibold text-slate-800 mb-1">Explanation</div>
                <div className="text-slate-600 leading-relaxed">{selected.explanation}</div>
              </div>

              <div>
                <div className="font-semibold text-slate-800 mb-1">Recommended Inspection</div>
                <div className="text-slate-600 leading-relaxed">{selected.recommendedInspection}</div>
              </div>

              <label className="block">
                <span className="font-semibold text-slate-800 block mb-1">Technician Comment</span>
                <textarea
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Enter inspection findings or override notes…"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                />
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => updateAlert(selected.id, 'Acknowledged', comment)}
                  className="px-3 py-1.5 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
                >
                  Acknowledge
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => updateAlert(selected.id, 'Resolved', comment)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                >
                  Mark Resolved
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => updateAlert(selected.id, selected.status, comment)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  Save Comment
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
