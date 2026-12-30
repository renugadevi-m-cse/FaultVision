import type { DatabaseSync } from 'node:sqlite';
import type { AlertRecord, InspectionTask, TechnicianAvailability } from '../types/index.ts';
import { getTechnicianAvailability, logAudit } from '../database/db.ts';

const SEVERITY_RANK: Record<string, number> = {
  Critical: 4,
  High: 3,
  Medium: 2,
  Low: 1,
};

export interface ScheduleSummary {
  availability: TechnicianAvailability;
  totalAvailableHours: number;
  dailyCapacityTasks: number;
  scheduledHours: number;
  utilizationPercent: number;
  scheduledCount: number;
  deferredCount: number;
  missedCount: number;
  completedCount: number;
  tradeOffMessage: string;
  tasks: InspectionTask[];
}

export function recalculateInspectionSchedule(
  db: DatabaseSync,
  override?: Partial<{
    availableTechnicians: number;
    hoursPerTechnician: number;
    inspectionDurationHours: number;
    dailyCapacityTasks: number;
    priorityMode: TechnicianAvailability['priorityMode'];
  }>,
  actor = 'Operator'
): ScheduleSummary {
  const now = new Date().toISOString();
  const current = getTechnicianAvailability(db);

  const avail: TechnicianAvailability = {
    ...current,
    availableTechnicians:
      override?.availableTechnicians !== undefined
        ? Math.max(0, Math.min(50, Math.floor(override.availableTechnicians)))
        : current.availableTechnicians,
    hoursPerTechnician:
      override?.hoursPerTechnician !== undefined
        ? Math.max(0, Math.min(24, Number(override.hoursPerTechnician)))
        : current.hoursPerTechnician,
    inspectionDurationHours:
      override?.inspectionDurationHours !== undefined
        ? Math.max(0.25, Math.min(12, Number(override.inspectionDurationHours)))
        : current.inspectionDurationHours,
    dailyCapacityTasks:
      override?.dailyCapacityTasks !== undefined
        ? Math.max(0, Math.min(100, Math.floor(override.dailyCapacityTasks)))
        : current.dailyCapacityTasks,
    priorityMode: override?.priorityMode ?? current.priorityMode,
    updatedAt: now,
  };

  if (override) {
    db.prepare(
      `INSERT INTO technician_availability
       (available_technicians, hours_per_technician, inspection_duration_hours, daily_capacity_tasks, priority_mode, effective_date, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      avail.availableTechnicians,
      avail.hoursPerTechnician,
      avail.inspectionDurationHours,
      avail.dailyCapacityTasks,
      avail.priorityMode,
      now.slice(0, 10),
      now
    );
  }

  // Pull open / acknowledged alerts for active dataset
  const activeDs = db
    .prepare('SELECT id FROM dataset_metadata WHERE is_active = 1 ORDER BY id DESC LIMIT 1')
    .get() as { id: number } | undefined;

  const alertRows = activeDs
    ? (db
        .prepare(
          `SELECT * FROM alerts
           WHERE dataset_id = ? AND status IN ('Open', 'Acknowledged')
           ORDER BY timestamp DESC LIMIT 100`
        )
        .all(activeDs.id) as Array<Record<string, unknown>>)
    : [];

  const alerts: AlertRecord[] = alertRows.map((r) => ({
    id: Number(r.id),
    datasetId: Number(r.dataset_id),
    predictionId: r.prediction_id !== null ? Number(r.prediction_id) : null,
    timestamp: String(r.timestamp),
    severity: String(r.severity) as AlertRecord['severity'],
    sensorParameter: String(r.sensor_parameter),
    observedValue: r.observed_value !== null ? Number(r.observed_value) : null,
    detectedCondition: String(r.detected_condition),
    anomalyScore: r.anomaly_score !== null ? Number(r.anomaly_score) : null,
    modelSource: String(r.model_source),
    explanation: String(r.explanation),
    recommendedInspection: String(r.recommended_inspection),
    status: String(r.status) as AlertRecord['status'],
    technicianComment: String(r.technician_comment ?? ''),
    acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    createdAt: String(r.created_at),
  }));

  // Preserve any already completed tasks
  const completedRows = db
    .prepare(`SELECT alert_id FROM inspection_schedule WHERE status = 'Completed' AND alert_id IS NOT NULL`)
    .all() as Array<{ alert_id: number }>;
  const completedAlertIds = new Set(completedRows.map((r) => Number(r.alert_id)));

  // Sort alerts according to selected priority rule
  const sorted = [...alerts].sort((a, b) => {
    if (avail.priorityMode === 'severity_first') {
      const sDiff = (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0);
      if (sDiff !== 0) return sDiff;
      return (b.anomalyScore ?? 0) - (a.anomalyScore ?? 0);
    }
    if (avail.priorityMode === 'score_first') {
      return (b.anomalyScore ?? 0) - (a.anomalyScore ?? 0);
    }
    return a.timestamp.localeCompare(b.timestamp);
  });

  const totalAvailableHours = Math.round(avail.availableTechnicians * avail.hoursPerTechnician * 100) / 100;
  const duration = avail.inspectionDurationHours;
  const maxByHours = duration > 0 ? Math.floor(totalAvailableHours / duration) : 0;
  const effectiveDailyCap = Math.min(avail.dailyCapacityTasks, maxByHours);

  // Rebuild active schedule (retaining completed alert IDs)
  db.exec(`DELETE FROM inspection_schedule WHERE status != 'Completed';`);

  const insertTask = db.prepare(`
    INSERT INTO inspection_schedule (
      alert_id, title, timestamp, sensor_parameter, severity, anomaly_score,
      estimated_hours, priority_rank, assigned_day, assigned_slot, status, deferral_reason, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let usedHours = 0;
  let scheduledCount = 0;
  let deferredCount = 0;
  let missedCount = 0;

  sorted.forEach((alert, idx) => {
    if (completedAlertIds.has(alert.id)) return;
    const rank = idx + 1;
    let status: InspectionTask['status'];
    let assignedDay = 1;
    let assignedSlot: string | null = null;
    let deferralReason: string | null = null;

    if (scheduledCount < effectiveDailyCap && usedHours + duration <= totalAvailableHours + 1e-9) {
      status = 'Scheduled';
      const slotStartHour = 8 + (scheduledCount * duration) % Math.max(1, avail.hoursPerTechnician);
      const techIdx = (scheduledCount % Math.max(1, avail.availableTechnicians)) + 1;
      const startH = Math.floor(slotStartHour);
      const startM = Math.round((slotStartHour - startH) * 60);
      assignedSlot = `Tech #${techIdx} · ${String(startH).padStart(2, '0')}:${String(startM).padStart(2, '0')}`;
      usedHours += duration;
      scheduledCount += 1;
    } else if (alert.severity === 'Critical' && totalAvailableHours === 0) {
      status = 'Missed';
      assignedDay = 0;
      deferralReason = 'Zero technician hours available for a Critical inspection alert.';
      missedCount += 1;
    } else if (alert.severity === 'Critical' || alert.severity === 'High') {
      // High-priority overflow beyond daily capacity is tracked explicitly as Missed/At-Risk
      status = totalAvailableHours < duration || scheduledCount === 0 ? 'Missed' : 'Deferred';
      assignedDay = 2;
      deferralReason =
        totalAvailableHours < duration
          ? `Insufficient capacity (${totalAvailableHours}h available vs ${duration}h required).`
          : `Exceeded daily capacity (${effectiveDailyCap} tasks / ${totalAvailableHours}h). Prioritized higher-ranked tasks first.`;
      if (status === 'Missed') missedCount += 1;
      else deferredCount += 1;
    } else {
      status = 'Deferred';
      assignedDay = 2 + Math.floor(deferredCount / Math.max(1, effectiveDailyCap || 1));
      deferralReason = `Deferred due to limited daily inspection capacity (${effectiveDailyCap} task(s)/day, ${totalAvailableHours}h total).`;
      deferredCount += 1;
    }

    insertTask.run(
      alert.id,
      `Inspect ${alert.sensorParameter} (${alert.severity})`,
      alert.timestamp,
      alert.sensorParameter,
      alert.severity,
      alert.anomalyScore ?? 0,
      duration,
      rank,
      assignedDay,
      assignedSlot,
      status,
      deferralReason,
      now
    );
  });

  if (override) {
    logAudit(
      db,
      'SCHEDULE_RECALCULATED',
      'inspection_schedule',
      'auto',
      `Technicians: ${avail.availableTechnicians}, Hours/tech: ${avail.hoursPerTechnician}h, Total: ${totalAvailableHours}h, Scheduled: ${scheduledCount}, Deferred: ${deferredCount}, Missed: ${missedCount}`,
      actor
    );
  }

  return getCurrentScheduleSummary(db);
}

export function getCurrentScheduleSummary(db: DatabaseSync): ScheduleSummary {
  const avail = getTechnicianAvailability(db);
  const rows = db
    .prepare('SELECT * FROM inspection_schedule ORDER BY priority_rank ASC, id ASC')
    .all() as Array<Record<string, unknown>>;

  const tasks: InspectionTask[] = rows.map((r) => ({
    id: Number(r.id),
    alertId: r.alert_id !== null ? Number(r.alert_id) : null,
    title: String(r.title),
    timestamp: String(r.timestamp),
    sensorParameter: String(r.sensor_parameter),
    severity: String(r.severity) as InspectionTask['severity'],
    anomalyScore: Number(r.anomaly_score),
    estimatedHours: Number(r.estimated_hours),
    priorityRank: Number(r.priority_rank),
    assignedDay: Number(r.assigned_day),
    assignedSlot: r.assigned_slot ? String(r.assigned_slot) : null,
    status: String(r.status) as InspectionTask['status'],
    deferralReason: r.deferral_reason ? String(r.deferral_reason) : null,
    updatedAt: String(r.updated_at),
  }));

  const totalAvailableHours = Math.round(avail.availableTechnicians * avail.hoursPerTechnician * 100) / 100;
  const scheduled = tasks.filter((t) => t.status === 'Scheduled');
  const deferred = tasks.filter((t) => t.status === 'Deferred');
  const missed = tasks.filter((t) => t.status === 'Missed');
  const completed = tasks.filter((t) => t.status === 'Completed');

  const scheduledHours = Math.round(scheduled.reduce((acc, t) => acc + t.estimatedHours, 0) * 100) / 100;
  const utilizationPercent =
    totalAvailableHours > 0 ? Math.min(100, Math.round((scheduledHours / totalAvailableHours) * 1000) / 10) : 0;

  let tradeOffMessage: string;
  if (tasks.length === 0) {
    tradeOffMessage = 'No open alerts require inspection scheduling. Upload a dataset and run ML anomaly detection to populate alert-driven tasks.';
  } else if (missed.length > 0) {
    tradeOffMessage = `${missed.length} high-priority task(s) could not be scheduled with ${totalAvailableHours}h available technician capacity (${deferred.length} additional task(s) deferred). Inspection planning does not guarantee failure prevention.`;
  } else if (deferred.length > 0) {
    tradeOffMessage = `Scheduled ${scheduled.length} highest-priority inspection(s) (${scheduledHours}h / ${totalAvailableHours}h used). ${deferred.length} lower-priority task(s) deferred to subsequent shift(s).`;
  } else {
    tradeOffMessage = `All ${scheduled.length} active alert inspection(s) fit within today's ${totalAvailableHours}h technician capacity (${utilizationPercent}% utilized).`;
  }

  return {
    availability: avail,
    totalAvailableHours,
    dailyCapacityTasks: avail.dailyCapacityTasks,
    scheduledHours,
    utilizationPercent,
    scheduledCount: scheduled.length,
    deferredCount: deferred.length,
    missedCount: missed.length,
    completedCount: completed.length,
    tradeOffMessage,
    tasks,
  };
}
