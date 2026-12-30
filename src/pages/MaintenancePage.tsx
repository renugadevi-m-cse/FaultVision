import { useEffect, useState } from 'react';
import { GitCompare, Plus, Trash2 } from 'lucide-react';
import { api } from '../services/api.ts';
import type { MaintenanceImpactResult, MaintenanceRecord } from '../../types/index.ts';

export function MaintenancePage() {
  const [records, setRecords] = useState<MaintenanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [maintenanceDate, setMaintenanceDate] = useState('');
  const [equipmentName, setEquipmentName] = useState('Air Compressor Unit (MetroPT-3)');
  const [category, setCategory] = useState('Preventive Inspection');
  const [workDescription, setWorkDescription] = useState('');
  const [technicianNotes, setTechnicianNotes] = useState('');
  const [status, setStatus] = useState<'Pending' | 'In Progress' | 'Completed'>('Pending');
  const [impact, setImpact] = useState<MaintenanceImpactResult | null>(null);
  const [windowHours, setWindowHours] = useState(48);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await api.getMaintenance();
      setRecords(res.records);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.addMaintenance({
        maintenanceDate,
        equipmentName,
        category,
        workDescription,
        technicianNotes,
        status,
      });
      setWorkDescription('');
      setTechnicianNotes('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to log maintenance record.');
    }
  }

  async function handleRunAt01(id: number) {
    const res = await api.runAt01(id, windowHours);
    setImpact(res);
  }

  const pendingCount = records.filter((r) => r.status === 'Pending' || r.status === 'In Progress').length;
  const completedCount = records.filter((r) => r.status === 'Completed').length;

  return (
    <div className="space-y-6">
      {/* Summary Counts */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Manual Entries</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">{records.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Pending / In Progress</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-amber-700 mt-1">{pendingCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Completed</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-700 mt-1">{completedCount}</div>
        </div>
      </div>

      {/* Entry Form */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Log Maintenance Event (User-Entered)</h2>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Maintenance Date / Timestamp
            <input
              type="text"
              required
              placeholder="YYYY-MM-DD HH:mm:ss"
              value={maintenanceDate}
              onChange={(e) => setMaintenanceDate(e.target.value)}
              className="px-3 py-1.5 font-mono text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Equipment Name
            <input
              type="text"
              required
              value={equipmentName}
              onChange={(e) => setEquipmentName(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option>Preventive Inspection</option>
              <option>Air Leak Repair</option>
              <option>Oil Change & Filter</option>
              <option>Valve Replacement</option>
              <option>Electrical Check</option>
            </select>
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1 lg:col-span-2">
            Work Description
            <input
              type="text"
              required
              placeholder="Describe the maintenance work performed or scheduled…"
              value={workDescription}
              onChange={(e) => setWorkDescription(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md"
            />
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Status
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as MaintenanceRecord['status'])}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="Pending">Pending</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
            </select>
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1 md:col-span-2">
            Technician Notes
            <input
              type="text"
              placeholder="Optional technician notes or part numbers…"
              value={technicianNotes}
              onChange={(e) => setTechnicianNotes(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Save Record
            </button>
          </div>
        </form>
        {error && <div className="mt-3 text-xs text-red-700">{error}</div>}
      </div>

      {/* Maintenance History Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Maintenance History</h2>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            AT-01 Window (hours):
            <input
              type="number"
              min="1"
              max="720"
              value={windowHours}
              onChange={(e) => setWindowHours(Number(e.target.value))}
              className="w-20 px-2 py-1 font-mono text-xs border border-slate-300 rounded"
            />
          </label>
        </div>

        {loading ? (
          <div className="h-32 animate-pulse bg-slate-50 rounded" />
        ) : records.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            No user-entered maintenance records logged yet. Add a record above to track maintenance and run Acceptance Test AT-01 (pre/post sensor comparison).
          </p>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Equipment & Origin</th>
                <th className="py-2 pr-3 font-medium">Category</th>
                <th className="py-2 pr-3 font-medium">Description</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {records.map((rec) => (
                <tr key={rec.id} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-3 font-mono tabular-nums whitespace-nowrap">{rec.maintenanceDate}</td>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-900">{rec.equipmentName}</div>
                    <div className="text-[11px] text-amber-800">{rec.dataOrigin}</div>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-700">{rec.category}</td>
                  <td className="py-2.5 pr-3 text-slate-600 max-w-xs">{rec.workDescription}</td>
                  <td className="py-2.5 pr-3">
                    <select
                      value={rec.status}
                      onChange={async (e) => {
                        await api.updateMaintenance(rec.id, { status: e.target.value });
                        load();
                      }}
                      className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                    >
                      <option value="Pending">Pending</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                    </select>
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap space-x-2">
                    <button
                      type="button"
                      onClick={() => handleRunAt01(rec.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded cursor-pointer"
                    >
                      <GitCompare className="h-3 w-3" />
                      AT-01 Compare
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteMaintenance(rec.id);
                        load();
                      }}
                      aria-label="Delete maintenance record"
                      className="text-red-600 hover:text-red-800 cursor-pointer align-middle"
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

      {/* AT-01 Results Panel */}
      {impact && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">
            AT-01 Maintenance Boundary Comparison — {impact.maintenanceRecord.maintenanceDate}
          </h3>
          <p className="text-xs text-slate-600 mb-4 leading-relaxed">
            {impact.disclaimer} Window: ±{impact.windowHours}h · Pre-maintenance records:{' '}
            <span className="font-mono font-semibold">{impact.preCount}</span> · Post-maintenance records:{' '}
            <span className="font-mono font-semibold">{impact.postCount}</span>.
          </p>
          {impact.comparisons.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Sensor</th>
                    <th className="py-2 pr-3 font-medium text-right">Pre Mean</th>
                    <th className="py-2 pr-3 font-medium text-right">Post Mean</th>
                    <th className="py-2 pr-3 font-medium text-right">Delta</th>
                    <th className="py-2 font-medium text-right">% Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {impact.comparisons.map((c) => (
                    <tr key={c.sensor}>
                      <td className="py-2 pr-3 text-slate-900 font-medium">{c.sensor}</td>
                      <td className="py-2 pr-3 text-right">{c.preMean ?? '—'}</td>
                      <td className="py-2 pr-3 text-right">{c.postMean ?? '—'}</td>
                      <td className="py-2 pr-3 text-right">{c.delta !== null ? (c.delta > 0 ? `+${c.delta}` : c.delta) : '—'}</td>
                      <td className="py-2 text-right">
                        {c.percentChange !== null ? `${c.percentChange > 0 ? '+' : ''}${c.percentChange}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
