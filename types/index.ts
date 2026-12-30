export type PageId =
  | 'dashboard'
  | 'dataset'
  | 'analytics'
  | 'ml'
  | 'health'
  | 'alerts'
  | 'maintenance'
  | 'scheduling'
  | 'reports'
  | 'settings';

export interface ColumnProfile {
  name: string;
  dataType: 'timestamp' | 'numeric' | 'binary' | 'string';
  isOriginal: boolean;
  isDerived?: boolean;
  unit: string;
  description: string;
  missingCount: number;
  missingPercent: number;
  uniqueSampleCount: number;
  invalidNumericCount: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  std: number | null;
  variance: number | null;
  skewness: number | null;
  kurtosis: number | null;
}

export interface DataQualityBreakdown {
  overallScore: number;
  completenessScore: number;
  timestampIntegrityScore: number;
  uniquenessScore: number;
  numericIntegrityScore: number;
  rules: Array<{ metric: string; weight: number; score: number; detail: string }>;
}

export interface PreprocessingStep {
  step: string;
  action: string;
  affectedRecords: number;
  notes: string;
  timestamp: string;
}

export interface DatasetMetadata {
  id: number;
  fileName: string;
  originalPath: string;
  processedPath: string | null;
  uploadedAt: string;
  fileSizeBytes: number;
  totalRecords: number;
  processedRecords: number;
  sampledRecords: number;
  columnCount: number;
  sensorColumns: string[];
  hasUnnamedIndex: boolean;
  timestampColumn: string | null;
  startTimestamp: string | null;
  endTimestamp: string | null;
  duplicateRowCount: number;
  duplicateTimestampCount: number;
  invalidTimestampCount: number;
  outOfOrderCount: number;
  totalMissingCells: number;
  qualityScore: number;
  qualityBreakdown: DataQualityBreakdown;
  columns: ColumnProfile[];
  preprocessingLog: PreprocessingStep[];
  isActive: boolean;
}

export interface SensorStatSummary {
  name: string;
  unit: string;
  description: string;
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  std: number | null;
  missingCount: number;
}

export interface DashboardSensorSummary {
  temperatureStats: SensorStatSummary | null;
  pressureStats: SensorStatSummary[];
  motorCurrentStats: SensorStatSummary | null;
  missingValueCount: number;
  timeRange: { start: string | null; end: string | null };
  columnCounts: {
    activeTotal: number;
    rawTotal: number;
    numeric: number;
    binary: number;
    timestamp: number;
    string: number;
  };
}

export interface SensorSeriesPoint {
  rowIdx: number;
  timestamp: string;
  [sensor: string]: number | string | boolean | null;
}

export interface CorrelationMatrix {
  columns: string[];
  matrix: number[][];
}

export interface DistributionBin {
  binLabel: string;
  binStart: number;
  binEnd: number;
  count: number;
  normalCount: number;
  anomalyCount: number;
}

export interface FailureInterval {
  id: number;
  startTimestamp: string;
  endTimestamp: string;
  component: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  sourceDocument: string;
  verificationStatus: 'Documented' | 'User-entered';
  notes: string;
  alignedRowCount?: number;
  createdAt: string;
}

export interface SensorContribution {
  sensor: string;
  value: number;
  mean: number;
  std: number;
  zScore: number;
  direction: 'High' | 'Low' | 'Normal';
  contributionWeight: number;
}

export interface ModelComparisonRow {
  modelKey: 'rule_based' | 'isolation_forest' | 'random_forest';
  modelName: string;
  learningType: 'Statistical Rule-Based' | 'Unsupervised Anomaly Detection' | 'Supervised Classification';
  status: 'trained' | 'insufficient_evidence' | 'not_trained';
  trainingPeriod: string | null;
  testingPeriod: string | null;
  trainingRows: number;
  testingRows: number;
  detectedAnomalies: number;
  alertCount: number;
  precision: number | null;
  recall: number | null;
  f1Score: number | null;
  falseAlarmsPerDay: number | null;
  confusionMatrix?: { tp: number; fp: number; tn: number; fn: number } | null;
  limitations: string;
  explanation: string;
  trainedAt: string | null;
  parameters: Record<string, number | string | boolean | string[]>;
}

export interface PredictionRecord {
  id: number;
  datasetId: number;
  rowIdx: number;
  timestamp: string;
  modelName: string;
  classification: 'Normal' | 'Anomalous' | 'Insufficient Evidence';
  anomalyScore: number;
  ruleFlagged: boolean;
  rfPrediction: number | null;
  rfConfidence: number | null;
  topSensor: string;
  topSensorValue: number | null;
  explanation: string;
  contributions: SensorContribution[];
  sensors: Record<string, number>;
  createdAt: string;
}

export interface AlertRecord {
  id: number;
  datasetId: number;
  predictionId: number | null;
  timestamp: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  sensorParameter: string;
  observedValue: number | null;
  detectedCondition: string;
  anomalyScore: number | null;
  modelSource: string;
  explanation: string;
  recommendedInspection: string;
  status: 'Open' | 'Acknowledged' | 'Resolved';
  technicianComment: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface MaintenanceRecord {
  id: number;
  maintenanceDate: string;
  equipmentName: string;
  category: string;
  workDescription: string;
  technicianNotes: string;
  status: 'Pending' | 'In Progress' | 'Completed';
  dataOrigin: 'User-entered information';
  createdAt: string;
  updatedAt: string;
}

export interface TechnicianAvailability {
  id: number;
  availableTechnicians: number;
  hoursPerTechnician: number;
  inspectionDurationHours: number;
  dailyCapacityTasks: number;
  priorityMode: 'severity_first' | 'score_first' | 'chronological';
  effectiveDate: string;
  updatedAt: string;
}

export interface InspectionTask {
  id: number;
  alertId: number | null;
  title: string;
  timestamp: string;
  sensorParameter: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  anomalyScore: number;
  estimatedHours: number;
  priorityRank: number;
  assignedDay: number;
  assignedSlot: string | null;
  status: 'Scheduled' | 'Completed' | 'Deferred' | 'Missed';
  deferralReason: string | null;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: number;
  action: string;
  entityType: string;
  entityId: string | null;
  details: string;
  actor: string;
  createdAt: string;
}

export interface AppSettings {
  contaminationRate: number;
  ruleStdMultiplier: number;
  nTrees: number;
  maxSamples: number;
  randomSeed: number;
  trainSplitRatio: number;
  minHistoryForPrediction: number;
  criticalScoreThreshold: number;
  highScoreThreshold: number;
  mediumScoreThreshold: number;
  selectedFeatures: string[];
  datasetAttribution: string;
  disclaimerAccepted: boolean;
}

export interface MaintenanceImpactResult {
  maintenanceRecord: MaintenanceRecord;
  windowHours: number;
  preCount: number;
  postCount: number;
  comparisons: Array<{
    sensor: string;
    preMean: number | null;
    postMean: number | null;
    delta: number | null;
    percentChange: number | null;
    preStd: number | null;
    postStd: number | null;
  }>;
  disclaimer: string;
}

export const METROPT3_SENSOR_DICTIONARY: Record<string, { unit: string; description: string; isBinary?: boolean }> = {
  TP2: { unit: 'bar', description: 'Pressure on the compressor' },
  TP3: { unit: 'bar', description: 'Pressure generated at the pneumatic panel' },
  H1: { unit: 'bar', description: 'Pressure generated due to pressure drop when the discharge of the cyclonic separator filter occurs' },
  DV_pressure: { unit: 'bar', description: 'Pressure drop generated when the towers discharge air dryers; zero reading indicates the compressor is operating under load' },
  Reservoirs: { unit: 'bar', description: 'Downstream pressure of the reservoirs; should be close to TP3' },
  Oil_temperature: { unit: '°C', description: 'Temperature of the oil present on the compressor' },
  Motor_current: { unit: 'A', description: 'Measure of the current of one phase of the three-phase motor' },
  COMP: { unit: '0/1', description: 'Electrical signal of the air intake valve on the compressor (active when no air intake)', isBinary: true },
  DV_eletric: { unit: '0/1', description: 'Electrical signal commanding the compressor outlet valve (active when compressor is under load)', isBinary: true },
  Towers: { unit: '0/1', description: 'Electrical signal defining the tower responsible for drying the air', isBinary: true },
  MPG: { unit: '0/1', description: 'Electrical signal responsible for starting the compressor under load', isBinary: true },
  LPS: { unit: '0/1', description: 'Electrical signal detecting and activating when pressure drops below 7 bars', isBinary: true },
  Pressure_switch: { unit: '0/1', description: 'Electrical signal detecting discharge in the air-drying towers', isBinary: true },
  Oil_level: { unit: '0/1', description: 'Electrical signal detecting oil level below expected operating values', isBinary: true },
  Caudal_impulses: { unit: 'pulses', description: 'Electrical signal counting pulse outputs generated by the absolute quantity of air flowing from the APU to the reservoirs' },
};

export const RECOMMENDED_ANALOG_FEATURES = [
  'TP2',
  'TP3',
  'H1',
  'DV_pressure',
  'Reservoirs',
  'Oil_temperature',
  'Motor_current',
  'Caudal_impulses',
];
