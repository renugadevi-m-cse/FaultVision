import { useEffect, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { api, type SchedulePayload } from '../services/api.ts';
import type {
  AppSettings,
  DatasetMetadata,
  FailureInterval,
  MaintenanceRecord,
  ModelComparisonRow,
} from '../../types/index.ts';

interface ReportPayload {
  generatedAt: string;
  datasetLoaded: boolean;
  dataset: DatasetMetadata | null;
  modelComparison: ModelComparisonRow[];
  failureIntervals: FailureInterval[];
  alertSummary: { total: number; bySeverity: Record<string, number>; byStatus: Record<string, number> };
  maintenance: MaintenanceRecord[];
  schedule: SchedulePayload;
  settings: AppSettings;
}

export function ReportsPage() {
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .getReportSummary()
      .then((res) => setReport(res))
      .finally(() => setLoading(false));
  }, []);

  function exportPdf() {
    if (!report) return;
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text('Workshop Machine Failure Forecaster', 14, 18);
    doc.setFontSize(10);
    doc.text('Predictive Maintenance Analytical Report · MetroPT-3', 14, 25);
    doc.text(`Generated: ${report.generatedAt.slice(0, 19).replace('T', ' ')} UTC`, 14, 31);

    let y = 40;
    doc.setFontSize(12);
    doc.text('1. Dataset Summary', 14, y);
    y += 5;
    if (report.dataset) {
      autoTable(doc, {
        startY: y,
        head: [['Metric', 'Value']],
        body: [
          ['File Name', report.dataset.fileName],
          ['Total Records', report.dataset.totalRecords.toLocaleString()],
          ['Columns', String(report.dataset.columnCount)],
          ['Date Range', `${report.dataset.startTimestamp ?? 'N/A'} to ${report.dataset.endTimestamp ?? 'N/A'}`],
          ['Data Quality Score', `${report.dataset.qualityScore}%`],
          ['Missing Cells', report.dataset.totalMissingCells.toLocaleString()],
          ['Duplicate Rows', report.dataset.duplicateRowCount.toLocaleString()],
        ],
        theme: 'grid',
        styles: { fontSize: 9 },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
    } else {
      doc.setFontSize(9);
      doc.text('No MetroPT-3 CSV dataset uploaded yet.', 14, y + 4);
      y += 12;
    }

    if (report.modelComparison.length > 0) {
      doc.setFontSize(12);
      doc.text('2. Machine Learning Model Comparison', 14, y);
      autoTable(doc, {
        startY: y + 4,
        head: [['Model', 'Status', 'Anomalies', 'Precision', 'Recall', 'F1']],
        body: report.modelComparison.map((m) => [
          m.modelName,
          m.status,
          String(m.detectedAnomalies),
          m.precision !== null ? m.precision.toFixed(3) : 'N/A',
          m.recall !== null ? m.recall.toFixed(3) : 'N/A',
          m.f1Score !== null ? m.f1Score.toFixed(3) : 'N/A',
        ]),
        theme: 'grid',
        styles: { fontSize: 8.5 },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
    }

    doc.setFontSize(12);
    doc.text('3. Alerts & Inspection Scheduling', 14, y);
    autoTable(doc, {
      startY: y + 4,
      head: [['Item', 'Value']],
      body: [
        ['Total Generated Alerts', String(report.alertSummary.total)],
        ['Critical / High Alerts', `${report.alertSummary.bySeverity.Critical ?? 0} / ${report.alertSummary.bySeverity.High ?? 0}`],
        ['Available Technician Hours', `${report.schedule.totalAvailableHours}h`],
        ['Scheduled / Deferred / Missed', `${report.schedule.scheduledCount} / ${report.schedule.deferredCount} / ${report.schedule.missedCount}`],
        ['User-Entered Maintenance Records', String(report.maintenance.length)],
      ],
      theme: 'grid',
      styles: { fontSize: 9 },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;

    doc.setFontSize(10);
    doc.text('Limitations:', 14, y);
    doc.setFontSize(8.5);
    const lines = doc.splitTextToSize(
      'MetroPT-3 covers a single industrial air compressor only. Anomaly detection scores measure statistical isolation and are not probabilities of mechanical failure. Manual maintenance entries are user-entered and not original dataset records.',
      180
    );
    doc.text(lines, 14, y + 6);

    doc.save('workshop_machine_failure_forecaster_report.pdf');
  }

  if (loading || !report) {
    return <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />;
  }

  const ds = report.dataset;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Engineering Project Report</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Generated from live calculated backend metrics on {report.generatedAt.slice(0, 19).replace('T', ' ')} UTC.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <a
            href="/api/reports/export/csv"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV Report
          </a>
          <button
            type="button"
            onClick={exportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileText className="h-3.5 w-3.5" />
            Export PDF Report
          </button>
        </div>
      </div>

      {/* Report Sections */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 md:p-8 space-y-6 text-sm text-slate-700">
        <div className="border-b border-slate-200 pb-4">
          <h1 className="text-xl font-bold text-slate-900">Workshop Machine Failure Forecaster</h1>
          <p className="text-xs text-slate-500 mt-1">
            Predict Equipment Problems. Monitor Machine Health. Plan Maintenance Smarter. · Historical operational dataset – MetroPT-3
          </p>
        </div>

        <section>
          <h3 className="text-sm font-semibold text-slate-900 mb-1.5">1. Project Overview</h3>
          <p className="text-xs leading-relaxed">
            An engineering predictive maintenance system designed to analyze historical industrial air compressor sensor data (MetroPT-3), detect statistical and multivariate anomalies without fabricating missing telemetry, manage inspection alerts, and schedule maintenance under constrained technician capacity.
          </p>
        </section>

        <section>
          <h3 className="text-sm font-semibold text-slate-900 mb-1.5">2. Dataset Details & Data Quality</h3>
          {!ds ? (
            <p className="text-xs text-slate-500">No CSV dataset uploaded yet. Upload your MetroPT-3 CSV to populate exact record counts and sensor statistics.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md p-4">
              <div><span className="text-slate-500 block font-sans">File</span>{ds.fileName}</div>
              <div><span className="text-slate-500 block font-sans">Total Records</span>{ds.totalRecords.toLocaleString()}</div>
              <div><span className="text-slate-500 block font-sans">Quality Score</span>{ds.qualityScore}%</div>
              <div><span className="text-slate-500 block font-sans">Missing Cells</span>{ds.totalMissingCells.toLocaleString()}</div>
              <div className="col-span-2"><span className="text-slate-500 block font-sans">Start Timestamp</span>{ds.startTimestamp ?? 'N/A'}</div>
              <div className="col-span-2"><span className="text-slate-500 block font-sans">End Timestamp</span>{ds.endTimestamp ?? 'N/A'}</div>
            </div>
          )}
        </section>

        {ds && (
          <section className="overflow-x-auto">
            <h3 className="text-sm font-semibold text-slate-900 mb-2">3. Sensor Statistics Summary</h3>
            <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-sans">
                  <th className="py-1.5 pr-3">Sensor</th>
                  <th className="py-1.5 pr-3 text-right">Min</th>
                  <th className="py-1.5 pr-3 text-right">Max</th>
                  <th className="py-1.5 pr-3 text-right">Mean</th>
                  <th className="py-1.5 pr-3 text-right">Std</th>
                  <th className="py-1.5 pr-3 text-right">Skew</th>
                  <th className="py-1.5 text-right">Kurtosis</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ds.columns
                  .filter((c) => c.dataType === 'numeric' || c.dataType === 'binary')
                  .map((c) => (
                    <tr key={c.name}>
                      <td className="py-1.5 pr-3 font-medium text-slate-900">{c.name}</td>
                      <td className="py-1.5 pr-3 text-right">{c.min ?? '—'}</td>
                      <td className="py-1.5 pr-3 text-right">{c.max ?? '—'}</td>
                      <td className="py-1.5 pr-3 text-right">{c.mean ?? '—'}</td>
                      <td className="py-1.5 pr-3 text-right">{c.std ?? '—'}</td>
                      <td className="py-1.5 pr-3 text-right">{c.skewness ?? '—'}</td>
                      <td className="py-1.5 text-right">{c.kurtosis ?? '—'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        )}

        <section>
          <h3 className="text-sm font-semibold text-slate-900 mb-2">4. Machine Learning Methodology & Model Comparison</h3>
          {report.modelComparison.length === 0 ? (
            <p className="text-xs text-slate-500">Models have not been trained yet.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {report.modelComparison.map((m) => (
                <div key={m.modelKey} className="border border-slate-200 rounded-md p-3">
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>{m.modelName} ({m.learningType})</span>
                    <span className="font-mono tabular-nums">
                      {m.status === 'trained' ? `${m.detectedAnomalies} anomalies` : 'Insufficient evidence'}
                    </span>
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-600 mt-1">
                    Precision: {m.precision ?? 'N/A'} · Recall: {m.recall ?? 'N/A'} · F1: {m.f1Score ?? 'N/A'} · False Alarms/Day: {m.falseAlarmsPerDay ?? 'N/A'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">{m.limitations}</div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="border border-slate-200 rounded-md p-4">
            <h4 className="font-semibold text-slate-900 mb-1">5. Alert Summary</h4>
            <div className="font-mono tabular-nums text-slate-700 space-y-0.5">
              <div>Total: {report.alertSummary.total}</div>
              <div>Critical: {report.alertSummary.bySeverity.Critical ?? 0}</div>
              <div>High: {report.alertSummary.bySeverity.High ?? 0}</div>
              <div>Resolved: {report.alertSummary.byStatus.Resolved ?? 0}</div>
            </div>
          </div>
          <div className="border border-slate-200 rounded-md p-4">
            <h4 className="font-semibold text-slate-900 mb-1">6. Maintenance Summary</h4>
            <div className="text-slate-700 space-y-0.5">
              <div className="font-mono tabular-nums">User-entered records: {report.maintenance.length}</div>
              <div className="text-[11px] text-slate-500">Not original MetroPT-3 maintenance logs.</div>
            </div>
          </div>
          <div className="border border-slate-200 rounded-md p-4">
            <h4 className="font-semibold text-slate-900 mb-1">7. Inspection Scheduling</h4>
            <div className="font-mono tabular-nums text-slate-700 space-y-0.5">
              <div>Available: {report.schedule.totalAvailableHours}h</div>
              <div>Scheduled: {report.schedule.scheduledCount}</div>
              <div>Deferred / Missed: {report.schedule.deferredCount} / {report.schedule.missedCount}</div>
            </div>
          </div>
        </section>

        <section>
          <h3 className="text-sm font-semibold text-slate-900 mb-1.5">8. Limitations & Future Improvements</h3>
          <ul className="list-disc pl-5 text-xs space-y-1 text-slate-600 leading-relaxed">
            <li>MetroPT-3 represents a single industrial air compressor; findings cannot be assumed to generalize across other workshop machine types.</li>
            <li>Supervised failure prediction requires verified documented air-leak intervals; few failure episodes limit statistical generalization.</li>
            <li>Anomaly scores reflect statistical isolation rather than exact failure probabilities or guaranteed remaining useful life (RUL).</li>
            <li>Future work: integrate multi-asset fleets, vibration/acoustic sensors, verified CMMS work-order history, and automated drift monitoring.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
