import type {
  AlertRecord,
  AppSettings,
  AuditLogEntry,
  CorrelationMatrix,
  DashboardSensorSummary,
  DatasetMetadata,
  DistributionBin,
  FailureInterval,
  InspectionTask,
  MaintenanceImpactResult,
  MaintenanceRecord,
  ModelComparisonRow,
  PredictionRecord,
  SensorContribution,
  SensorSeriesPoint,
  TechnicianAvailability,
} from '../../types/index.ts';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok) {
    if (contentType.includes('application/json')) {
      const data = await res.json();
      throw new Error(data.error ?? `Request failed (${res.status})`);
    }
    throw new Error(`Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export interface DashboardPayload {
  datasetLoaded: boolean;
  dataset: DatasetMetadata | null;
  sensorSummary: DashboardSensorSummary | null;
  latestRecord: {
    timestamp: string;
    rowIdx: number;
    sensors: Record<string, number>;
    anomalyScore: number | null;
    classification: string | null;
  } | null;
  anomalyCount: number;
  failureEventCount: number;
  openAlertCount: number;
  maintenanceCount: number;
  modelComparison: ModelComparisonRow[];
  recentAlerts: AlertRecord[];
  chartSeries: SensorSeriesPoint[];
  healthSummary: {
    status: 'Normal' | 'Anomalous' | 'Insufficient Evidence';
    reason: string;
  };
}

export interface EdaPayload {
  datasetLoaded: boolean;
  sensor?: string;
  sensorY?: string;
  sampledCount?: number;
  series: SensorSeriesPoint[];
  histogram: DistributionBin[];
  scatter: Array<{ x: number; y: number; isAnomaly: boolean; timestamp: string }>;
  correlation: CorrelationMatrix | null;
  comparison: {
    normalCount: number;
    anomalyCount: number;
    normalMean: number | null;
    anomalyMean: number | null;
  } | null;
  columnStats?: DatasetMetadata['columns'];
}

export interface SchedulePayload {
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

export const api = {
  getDashboard(startDate?: string, endDate?: string) {
    const q = new URLSearchParams();
    if (startDate) q.set('startDate', startDate);
    if (endDate) q.set('endDate', endDate);
    const qs = q.toString();
    return request<DashboardPayload>(`/api/dashboard${qs ? `?${qs}` : ''}`);
  },

  getActiveDataset() {
    return request<{ dataset: DatasetMetadata | null; correlation: CorrelationMatrix | null }>('/api/dataset/active');
  },

  async uploadDataset(file: File): Promise<DatasetMetadata> {
    const formData = new FormData();
    formData.append('file', file);
    const data = await request<{ dataset: DatasetMetadata }>('/api/dataset/upload', {
      method: 'POST',
      body: formData,
    });
    return data.dataset;
  },

  previewDataset(page: number, pageSize: number, source: 'processed' | 'raw' = 'processed') {
    const q = new URLSearchParams({ page: String(page), pageSize: String(pageSize), source });
    return request<{
      headers: string[];
      rows: Array<Record<string, string | number>>;
      page: number;
      pageSize: number;
      totalRecords: number;
      source: string;
    }>(`/api/dataset/preview?${q.toString()}`);
  },

  getEda(sensor: string, sensorY: string, startDate?: string, endDate?: string) {
    const q = new URLSearchParams({ sensor, sensorY });
    if (startDate) q.set('startDate', startDate);
    if (endDate) q.set('endDate', endDate);
    return request<EdaPayload>(`/api/analytics/eda?${q.toString()}`);
  },

  getMlSummary() {
    return request<{
      datasetLoaded: boolean;
      datasetId?: number;
      totalRecords?: number;
      sampledRecords?: number;
      sensorColumns?: string[];
      settings: AppSettings;
      failureIntervals: FailureInterval[];
      comparison: ModelComparisonRow[];
      predictions: PredictionRecord[];
    }>('/api/ml/summary');
  },

  trainModels(overrides?: Partial<AppSettings>) {
    return request<{
      comparison: ModelComparisonRow[];
      generatedAlerts: number;
      totalEvaluated: number;
      isoThreshold: number;
    }>('/api/ml/train', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(overrides ?? {}),
    });
  },

  predictSingle(sensors: Record<string, number>, timestamp?: string) {
    return request<{
      classification: 'Normal' | 'Anomalous';
      anomalyScore: number;
      threshold: number;
      topSensor: string;
      explanation: string;
      contributions: SensorContribution[];
      features: string[];
      trainedAt: string;
      disclaimer: string;
    }>('/api/ml/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sensors, timestamp }),
    });
  },

  getFailureIntervals() {
    return request<{ intervals: FailureInterval[] }>('/api/failure-intervals');
  },

  addFailureInterval(payload: {
    startTimestamp: string;
    endTimestamp: string;
    component: string;
    severity: string;
    sourceDocument: string;
    verificationStatus: string;
    notes: string;
  }) {
    return request<{ id: number }>('/api/failure-intervals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  deleteFailureInterval(id: number) {
    return request<{ deleted: boolean }>(`/api/failure-intervals/${id}`, { method: 'DELETE' });
  },

  getHealthMonitor(timestamp?: string) {
    const qs = timestamp ? `?timestamp=${encodeURIComponent(timestamp)}` : '';
    return request<{
      datasetLoaded: boolean;
      datasetName?: string;
      datasetTotalRecords?: number;
      status: 'Normal' | 'Anomalous' | 'Insufficient Evidence';
      unscoredReason: string | null;
      message: string;
      record: {
        timestamp: string;
        rowIdx?: number;
        anomalyScore: number | null;
        classification: string;
        topSensor: string;
        topSensorValue?: number | null;
        explanation: string;
        contributions: SensorContribution[];
        sensors: Record<string, number>;
      } | null;
      modelInfo: {
        modelName: string;
        status: string;
        threshold: number | null;
        nTrees: number;
        maxSamples: number;
        contaminationRate: number;
        features: string[];
        trainingPeriod: string | null;
        trainingRows: number | null;
        testingRows: number | null;
        totalScored: number;
        totalAnomalies: number;
        trainedAt: string | null;
        loadSource: 'auto_trained' | 'loaded_artifact' | 'cached_predictions';
        rfStatus: string;
        failureIntervalCount: number;
      } | null;
      availableTimestamps: string[];
      anomalousTimestamps: Array<{ timestamp: string; score: number; topSensor: string }>;
      history: Array<{
        timestamp: string;
        anomalyScore: number;
        classification: string;
        sensors: Record<string, number>;
      }>;
    }>(`/api/health/monitor${qs}`);
  },

  getAlerts(filters?: { severity?: string; status?: string; startDate?: string; endDate?: string }) {
    const q = new URLSearchParams();
    if (filters?.severity) q.set('severity', filters.severity);
    if (filters?.status) q.set('status', filters.status);
    if (filters?.startDate) q.set('startDate', filters.startDate);
    if (filters?.endDate) q.set('endDate', filters.endDate);
    const qs = q.toString();
    return request<{
      alerts: AlertRecord[];
      counts: { total: number; open: number; acknowledged: number; resolved: number; critical: number; high: number };
    }>(`/api/alerts${qs ? `?${qs}` : ''}`);
  },

  updateAlert(id: number, payload: { status?: string; technicianComment?: string }) {
    return request<{ alert: AlertRecord }>(`/api/alerts/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getMaintenance() {
    return request<{ records: MaintenanceRecord[] }>('/api/maintenance');
  },

  addMaintenance(payload: {
    maintenanceDate: string;
    equipmentName: string;
    category: string;
    workDescription: string;
    technicianNotes: string;
    status: string;
  }) {
    return request<{ record: MaintenanceRecord }>('/api/maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  updateMaintenance(id: number, payload: { status?: string; technicianNotes?: string }) {
    return request<{ record: MaintenanceRecord }>(`/api/maintenance/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  deleteMaintenance(id: number) {
    return request<{ deleted: boolean }>(`/api/maintenance/${id}`, { method: 'DELETE' });
  },

  runAt01(maintenanceId: number, windowHours = 48) {
    return request<MaintenanceImpactResult>(`/api/acceptance/at01/${maintenanceId}?windowHours=${windowHours}`);
  },

  runAt02(machineName: string, historicalRows: number) {
    return request<{
      machineName: string;
      historicalRows: number;
      minimumRequiredRows: number;
      status: string;
      predictionAllowed: boolean;
      confidenceScore: null;
      message: string;
      limitation: string;
    }>('/api/acceptance/at02', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ machineName, historicalRows }),
    });
  },

  getSchedule() {
    return request<SchedulePayload>('/api/scheduling');
  },

  recalculateSchedule(payload: {
    availableTechnicians?: number;
    hoursPerTechnician?: number;
    inspectionDurationHours?: number;
    dailyCapacityTasks?: number;
    priorityMode?: TechnicianAvailability['priorityMode'];
  }) {
    return request<SchedulePayload>('/api/scheduling/recalculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  updateTaskStatus(id: number, status: InspectionTask['status']) {
    return request<SchedulePayload>(`/api/scheduling/task/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
  },

  getReportSummary() {
    return request<{
      generatedAt: string;
      datasetLoaded: boolean;
      dataset: DatasetMetadata | null;
      modelComparison: ModelComparisonRow[];
      failureIntervals: FailureInterval[];
      alertSummary: { total: number; bySeverity: Record<string, number>; byStatus: Record<string, number> };
      maintenance: MaintenanceRecord[];
      schedule: SchedulePayload;
      settings: AppSettings;
    }>('/api/reports/summary');
  },

  getSettings() {
    return request<{
      settings: AppSettings;
      availability: TechnicianAvailability;
      datasetSummary: {
        fileName: string;
        totalRecords: number;
        columnCount: number;
        sensorColumns: string[];
        startTimestamp: string | null;
        endTimestamp: string | null;
      } | null;
    }>('/api/settings');
  },

  saveSettings(patch: Partial<AppSettings>) {
    return request<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  getAuditLogs() {
    return request<{ logs: AuditLogEntry[] }>('/api/audit-logs');
  },
};
