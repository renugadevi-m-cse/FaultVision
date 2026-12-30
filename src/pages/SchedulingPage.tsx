import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, type SchedulePayload } from '../services/api.ts';
import { SeverityText } from '../components/SeverityText.tsx';
import type { TechnicianAvailability } from '../../types/index.ts';

export function SchedulingPage() {
  const [data, setData] = useState<SchedulePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [techs, setTechs] = useState(2);
  const [hours, setHours] = useState(6);
  const [duration, setDuration] = useState(1.5);
  const [dailyCap, setDailyCap] = useState(6);
  const [priorityMode, setPriorityMode] = useState<TechnicianAvailability['priorityMode']>('severity_first');
  const [updating, setUpdating] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await api.getSchedule();
      setData(res);
      setTechs(res.availability.availableTechnicians);
      setHours(res.availability.hoursPerTechnician);
      setDuration(res.availability.inspectionDurationHours);
      setDailyCap(res.availability.dailyCapacityTasks);
      setPriorityMode(res.availability.priorityMode);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function recalculate(overrides?: Partial<{ techs: number; hours: number; duration: number; dailyCap: number; priorityMode: TechnicianAvailability['priorityMode'] }>) {
    setUpdating(true);
    try {
      const nextT = overrides?.techs ?? techs;
      const nextH = overrides?.hours ?? hours;
      const nextD = overrides?.duration ?? duration;
      const nextC = overrides?.dailyCap ?? dailyCap;
      const nextP = overrides?.priorityMode ?? priorityMode;
      setTechs(nextT);
      setHours(nextH);
      setDuration(nextD);
      setDailyCap(nextC);
      setPriorityMode(nextP);

      const res = await api.recalculateSchedule({
        availableTechnicians: nextT,
        hoursPerTechnician: nextH,
        inspectionDurationHours: nextD,
        dailyCapacityTasks: nextC,
        priorityMode: nextP,
      });
      setData(res);
    } finally {
      setUpdating(false);
    }
  }

  if (loading && !data) {
    return <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      {/* Capacity Configurator & AT-03 Demo Presets */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Technician Capacity & Priority Controls</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Inspection planning tool driven by active alerts. Recalculating prioritizes high-severity tasks and tracks deferred/missed trade-offs (AT-03).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => recalculate({ techs: 3, hours: 8, dailyCap: 12 })}
              className="px-2.5 py-1.5 text-[11px] font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Normal Shift (24h)
            </button>
            <button
              type="button"
              onClick={() => recalculate({ techs: 1, hours: 3, dailyCap: 2 })}
              className="px-2.5 py-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md cursor-pointer"
            >
              AT-03 Reduced Capacity (3h)
            </button>
            <button
              type="button"
              onClick={() => recalculate({ techs: 0, hours: 0, dailyCap: 0 })}
              className="px-2.5 py-1.5 text-[11px] font-medium text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md cursor-pointer"
            >
              Zero Capacity (0h)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Available Technicians
            <input
              type="number"
              min="0"
              max="50"
              value={techs}
              onChange={(e) => setTechs(Number(e.target.value))}
              className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Hours / Technician
            <input
              type="number"
              step="0.5"
              min="0"
              max="24"
              value={hours}
              onChange={(e) => setHours(Number(e.target.value))}
              className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Inspection Duration (h)
            <input
              type="number"
              step="0.25"
              min="0.25"
              max="12"
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Daily Task Capacity
            <input
              type="number"
              min="0"
              max="100"
              value={dailyCap}
              onChange={(e) => setDailyCap(Number(e.target.value))}
              className="px-2.5 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Priority Mode
            <select
              value={priorityMode}
              onChange={(e) => setPriorityMode(e.target.value as TechnicianAvailability['priorityMode'])}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="severity_first">Severity First</option>
              <option value="score_first">Anomaly Score First</option>
              <option value="chronological">Chronological</option>
            </select>
          </label>
          <button
            type="button"
            disabled={updating}
            onClick={() => recalculate()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Recalculate
          </button>
        </div>
      </div>

      {/* KPI Strip & Utilization */}
      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Available Hours</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
                {data.totalAvailableHours}h
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Utilization</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-blue-700 mt-1">
                {data.utilizationPercent}%
              </div>
              <div className="h-1.5 bg-slate-100 rounded-full mt-2 overflow-hidden">
                <div className="h-full bg-blue-700 rounded-full" style={{ width: `${data.utilizationPercent}%` }} />
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Scheduled Tasks</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-700 mt-1">
                {data.scheduledCount}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Deferred Tasks</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-amber-700 mt-1">
                {data.deferredCount}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Missed / At-Risk</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-red-700 mt-1">
                {data.missedCount}
              </div>
            </div>
          </div>

          {/* Schedule Table */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">Prioritized Inspection Queue</h2>
            {data.tasks.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No inspection tasks queued. Upload a dataset and run ML training to generate prioritized alert inspections.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Rank</th>
                    <th className="py-2 pr-3 font-medium">Task</th>
                    <th className="py-2 pr-3 font-medium">Severity</th>
                    <th className="py-2 pr-3 font-medium text-right">Score</th>
                    <th className="py-2 pr-3 font-medium text-right">Est. Hours</th>
                    <th className="py-2 pr-3 font-medium">Assignment / Reason</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.tasks.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-500">#{t.priorityRank}</td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900">{t.title}</div>
                        <div className="text-[11px] font-mono text-slate-500">{t.timestamp}</div>
                      </td>
                      <td className="py-2.5 pr-3"><SeverityText severity={t.severity} /></td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-right">{t.anomalyScore.toFixed(3)}</td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-right">{t.estimatedHours}h</td>
                      <td className="py-2.5 pr-3 text-slate-600 max-w-xs">
                        {t.assignedSlot ?? t.deferralReason ?? '—'}
                      </td>
                      <td className="py-2.5">
                        <select
                          value={t.status}
                          onChange={async (e) => {
                            const updated = await api.updateTaskStatus(t.id, e.target.value as typeof t.status);
                            setData(updated);
                          }}
                          className={`px-2 py-1 text-xs border rounded bg-white ${
                            t.status === 'Missed'
                              ? 'border-red-300 text-red-700'
                              : t.status === 'Deferred'
                                ? 'border-amber-300 text-amber-800'
                                : t.status === 'Completed'
                                  ? 'border-emerald-300 text-emerald-700'
                                  : 'border-slate-200 text-slate-800'
                          }`}
                        >
                          <option value="Scheduled">Scheduled</option>
                          <option value="Completed">Completed</option>
                          <option value="Deferred">Deferred</option>
                          <option value="Missed">Missed</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
