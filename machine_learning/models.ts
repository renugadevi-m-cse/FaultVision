import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettings,
  FailureInterval,
  ModelComparisonRow,
  SensorContribution,
} from '../types/index.ts';
import { computeQuantile } from './stats.ts';

/** Deterministic PRNG (Mulberry32) for reproducible ML training */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Harmonic number approximation for Isolation Forest average path length c(n) */
function cFactor(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  const eulerMascheroni = 0.5772156649;
  return 2 * (Math.log(n - 1) + eulerMascheroni) - (2 * (n - 1)) / n;
}

export interface SampleRow {
  rowIdx: number;
  timestamp: string;
  tsMs: number;
  sensors: Record<string, number>;
}

export interface FeatureStats {
  sensor: string;
  mean: number;
  std: number;
  min: number;
  max: number;
  q01: number;
  q99: number;
  lowerBound: number;
  upperBound: number;
}

interface IsoNode {
  leaf: boolean;
  size: number;
  featureIdx?: number;
  splitValue?: number;
  left?: IsoNode;
  right?: IsoNode;
}

export interface IsolationForestModel {
  type: 'isolation_forest';
  features: string[];
  nTrees: number;
  maxSamples: number;
  seed: number;
  threshold: number;
  featureStats: FeatureStats[];
  trees: IsoNode[];
  trainedAt: string;
}

export interface RuleBaselineModel {
  type: 'rule_based';
  features: string[];
  stdMultiplier: number;
  featureStats: FeatureStats[];
  trainedAt: string;
}

interface CartNode {
  leaf: boolean;
  prob?: number;
  featureIdx?: number;
  threshold?: number;
  left?: CartNode;
  right?: CartNode;
}

export interface RandomForestModel {
  type: 'random_forest';
  features: string[];
  featureNamesExtended: string[];
  nTrees: number;
  maxDepth: number;
  seed: number;
  trees: CartNode[];
  trainedAt: string;
}

function fitFeatureStats(rows: SampleRow[], features: string[], stdMultiplier: number): FeatureStats[] {
  return features.map((sensor) => {
    const vals: number[] = [];
    let sum = 0;
    for (const r of rows) {
      const v = r.sensors[sensor];
      if (Number.isFinite(v)) {
        vals.push(v);
        sum += v;
      }
    }
    const n = vals.length;
    const mean = n > 0 ? sum / n : 0;
    let sq = 0;
    for (const v of vals) {
      const d = v - mean;
      sq += d * d;
    }
    const std = n > 1 ? Math.sqrt(sq / (n - 1)) : 0;
    vals.sort((a, b) => a - b);
    const min = n > 0 ? vals[0] : 0;
    const max = n > 0 ? vals[n - 1] : 0;
    const q01 = computeQuantile(vals, 0.01) ?? min;
    const q99 = computeQuantile(vals, 0.99) ?? max;
    const safeStd = std > 1e-9 ? std : 0;
    return {
      sensor,
      mean,
      std: safeStd,
      min,
      max,
      q01,
      q99,
      // Transparent data-derived statistical bounds (NOT official OEM engineering limits)
      lowerBound: safeStd > 0 ? mean - stdMultiplier * safeStd : min,
      upperBound: safeStd > 0 ? mean + stdMultiplier * safeStd : max,
    };
  });
}

function buildIsoTree(
  indices: number[],
  data: number[][],
  depth: number,
  maxDepth: number,
  nFeatures: number,
  rng: () => number
): IsoNode {
  if (depth >= maxDepth || indices.length <= 1) {
    return { leaf: true, size: indices.length };
  }

  // Pick a random feature that has spread > 0
  let chosenFeature = -1;
  let minVal = Infinity;
  let maxVal = -Infinity;

  for (let attempt = 0; attempt < nFeatures; attempt++) {
    const f = Math.floor(rng() * nFeatures);
    let fMin = Infinity;
    let fMax = -Infinity;
    for (const idx of indices) {
      const val = data[idx][f];
      if (val < fMin) fMin = val;
      if (val > fMax) fMax = val;
    }
    if (fMax > fMin) {
      chosenFeature = f;
      minVal = fMin;
      maxVal = fMax;
      break;
    }
  }

  if (chosenFeature === -1) {
    return { leaf: true, size: indices.length };
  }

  const splitValue = minVal + rng() * (maxVal - minVal);
  const leftIdx: number[] = [];
  const rightIdx: number[] = [];
  for (const idx of indices) {
    if (data[idx][chosenFeature] < splitValue) leftIdx.push(idx);
    else rightIdx.push(idx);
  }

  if (leftIdx.length === 0 || rightIdx.length === 0) {
    return { leaf: true, size: indices.length };
  }

  return {
    leaf: false,
    size: indices.length,
    featureIdx: chosenFeature,
    splitValue,
    left: buildIsoTree(leftIdx, data, depth + 1, maxDepth, nFeatures, rng),
    right: buildIsoTree(rightIdx, data, depth + 1, maxDepth, nFeatures, rng),
  };
}

function isoPathLength(point: number[], node: IsoNode, currentDepth: number): number {
  if (node.leaf || node.featureIdx === undefined || node.splitValue === undefined) {
    return currentDepth + cFactor(node.size);
  }
  if (point[node.featureIdx] < node.splitValue) {
    return node.left ? isoPathLength(point, node.left, currentDepth + 1) : currentDepth;
  }
  return node.right ? isoPathLength(point, node.right, currentDepth + 1) : currentDepth;
}

export function trainRuleBaseline(
  trainRows: SampleRow[],
  features: string[],
  stdMultiplier: number
): RuleBaselineModel {
  return {
    type: 'rule_based',
    features,
    stdMultiplier,
    featureStats: fitFeatureStats(trainRows, features, stdMultiplier),
    trainedAt: new Date().toISOString(),
  };
}

export function predictRuleBaseline(
  model: RuleBaselineModel,
  row: SampleRow
): { flagged: boolean; breachedSensors: string[]; maxZ: number } {
  const breachedSensors: string[] = [];
  let maxZ = 0;
  for (const st of model.featureStats) {
    const val = row.sensors[st.sensor];
    if (!Number.isFinite(val)) continue;
    const z = st.std > 1e-9 ? Math.abs(val - st.mean) / st.std : 0;
    if (z > maxZ) maxZ = z;
    if (st.std > 1e-9 && (val < st.lowerBound || val > st.upperBound)) {
      breachedSensors.push(st.sensor);
    }
  }
  return { flagged: breachedSensors.length > 0, breachedSensors, maxZ };
}

function toStandardizedMatrix(rows: SampleRow[], stats: FeatureStats[]): number[][] {
  return rows.map((row) =>
    stats.map((st) => {
      const v = row.sensors[st.sensor];
      if (!Number.isFinite(v)) return 0;
      return st.std > 1e-9 ? (v - st.mean) / st.std : 0;
    })
  );
}

export function trainIsolationForest(
  trainRows: SampleRow[],
  features: string[],
  options: { nTrees: number; maxSamples: number; contaminationRate: number; seed: number; stdMultiplier: number }
): IsolationForestModel {
  const featureStats = fitFeatureStats(trainRows, features, options.stdMultiplier);
  const data = toStandardizedMatrix(trainRows, featureStats);
  const rng = createRng(options.seed);
  const sampleSize = Math.max(8, Math.min(options.maxSamples, data.length));
  const maxDepth = Math.ceil(Math.log2(sampleSize));
  const trees: IsoNode[] = [];

  for (let t = 0; t < options.nTrees; t++) {
    const indices: number[] = [];
    // Sample without replacement when feasible using Fisher-Yates partial shuffle
    const pool = Array.from({ length: data.length }, (_, i) => i);
    for (let i = 0; i < sampleSize; i++) {
      const pick = i + Math.floor(rng() * (pool.length - i));
      const tmp = pool[i];
      pool[i] = pool[pick];
      pool[pick] = tmp;
      indices.push(pool[i]);
    }
    trees.push(buildIsoTree(indices, data, 0, maxDepth, features.length, rng));
  }

  const cNorm = cFactor(sampleSize);
  const trainScores = data.map((point) => {
    let sumPath = 0;
    for (const tree of trees) sumPath += isoPathLength(point, tree, 0);
    const avgPath = sumPath / trees.length;
    return cNorm > 0 ? Math.pow(2, -avgPath / cNorm) : 0.5;
  });
  trainScores.sort((a, b) => a - b);
  const contam = Math.max(0.001, Math.min(0.3, options.contaminationRate));
  const threshold = computeQuantile(trainScores, 1 - contam) ?? 0.6;

  return {
    type: 'isolation_forest',
    features,
    nTrees: options.nTrees,
    maxSamples: sampleSize,
    seed: options.seed,
    threshold: Math.max(0.5, Math.min(0.95, Number(threshold.toFixed(4)))),
    featureStats,
    trees,
    trainedAt: new Date().toISOString(),
  };
}

export function scoreIsolationForest(
  model: IsolationForestModel,
  row: SampleRow
): { score: number; isAnomaly: boolean; contributions: SensorContribution[]; topSensor: string; explanation: string } {
  const point = model.featureStats.map((st) => {
    const v = row.sensors[st.sensor];
    if (!Number.isFinite(v)) return 0;
    return st.std > 1e-9 ? (v - st.mean) / st.std : 0;
  });
  const cNorm = cFactor(model.maxSamples);
  let sumPath = 0;
  for (const tree of model.trees) sumPath += isoPathLength(point, tree, 0);
  const avgPath = sumPath / model.trees.length;
  const score = cNorm > 0 ? Math.pow(2, -avgPath / cNorm) : 0.5;
  const roundedScore = Math.round(score * 10000) / 10000;

  // Sensor deviation explanation from training baseline distribution
  const rawContribs = model.featureStats.map((st, idx) => {
    const value = row.sensors[st.sensor] ?? st.mean;
    const zScore = point[idx];
    const absZ = Math.abs(zScore);
    const direction: SensorContribution['direction'] =
      absZ < 1.5 ? 'Normal' : zScore > 0 ? 'High' : 'Low';
    return {
      sensor: st.sensor,
      value: Number(value.toFixed(4)),
      mean: Number(st.mean.toFixed(4)),
      std: Number(st.std.toFixed(4)),
      zScore: Number(zScore.toFixed(2)),
      direction,
      absZ,
    };
  });
  const totalAbsZ = rawContribs.reduce((acc, c) => acc + c.absZ, 0) || 1;
  const contributions: SensorContribution[] = rawContribs
    .map((c) => ({
      sensor: c.sensor,
      value: c.value,
      mean: c.mean,
      std: c.std,
      zScore: c.zScore,
      direction: c.direction,
      contributionWeight: Math.round((c.absZ / totalAbsZ) * 1000) / 1000,
    }))
    .sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));

  const top = contributions[0];
  const isAnomaly = roundedScore >= model.threshold;
  let explanation: string;
  if (isAnomaly) {
    const notable = contributions.slice(0, 2).filter((c) => Math.abs(c.zScore) >= 1.5);
    if (notable.length > 0) {
      const desc = notable
        .map(
          (c) =>
            `${c.sensor} is ${c.value} (${c.zScore > 0 ? '+' : ''}${c.zScore}σ vs training mean ${c.mean})`
        )
        .join('; ');
      explanation = `Anomalous multivariate isolation pattern (score ${roundedScore.toFixed(3)} ≥ threshold ${model.threshold.toFixed(3)}). Primary deviations: ${desc}. Note: anomaly score measures statistical isolation, not failure probability.`;
    } else {
      explanation = `Multivariate combination isolated quickly (score ${roundedScore.toFixed(3)} ≥ threshold ${model.threshold.toFixed(3)}) across ${model.features.length} sensors even without a single extreme univariate spike. Note: anomaly score is not a failure probability.`;
    }
  } else {
    explanation = `Within normal training manifold (score ${roundedScore.toFixed(3)} < threshold ${model.threshold.toFixed(3)}). Largest deviation is ${top?.sensor ?? 'N/A'} (${top?.zScore ?? 0}σ).`;
  }

  return {
    score: roundedScore,
    isAnomaly,
    contributions,
    topSensor: top?.sensor ?? model.features[0] ?? 'N/A',
    explanation,
  };
}

/** Label rows strictly from verified documented failure intervals */
export function buildGroundTruthLabels(
  rows: SampleRow[],
  intervals: FailureInterval[]
): { labels: number[]; positiveCount: number; alignedByInterval: Record<number, number> } {
  const parsed = intervals
    .map((iv) => ({
      id: iv.id,
      start: Date.parse(iv.startTimestamp),
      end: Date.parse(iv.endTimestamp),
    }))
    .filter((iv) => Number.isFinite(iv.start) && Number.isFinite(iv.end) && iv.end >= iv.start);

  const alignedByInterval: Record<number, number> = {};
  for (const iv of intervals) alignedByInterval[iv.id] = 0;

  let positiveCount = 0;
  const labels = rows.map((row) => {
    for (const iv of parsed) {
      if (row.tsMs >= iv.start && row.tsMs <= iv.end) {
        alignedByInterval[iv.id] = (alignedByInterval[iv.id] ?? 0) + 1;
        positiveCount += 1;
        return 1;
      }
    }
    return 0;
  });

  return { labels, positiveCount, alignedByInterval };
}

/** Backward-looking lag features only — strictly zero post-failure data leakage */
function buildLeakFreeFeatures(rows: SampleRow[], baseFeatures: string[]): { X: number[][]; names: string[] } {
  const names = [
    ...baseFeatures,
    ...baseFeatures.map((f) => `${f}_delta_prev`),
  ];
  const X: number[][] = rows.map((row, idx) => {
    const prev = idx > 0 ? rows[idx - 1] : row;
    const base = baseFeatures.map((f) => (Number.isFinite(row.sensors[f]) ? row.sensors[f] : 0));
    const deltas = baseFeatures.map((f) => {
      const cur = Number.isFinite(row.sensors[f]) ? row.sensors[f] : 0;
      const prv = Number.isFinite(prev.sensors[f]) ? prev.sensors[f] : cur;
      return cur - prv;
    });
    return [...base, ...deltas];
  });
  return { X, names };
}

function gini(y: number[], indices: number[]): number {
  const n = indices.length;
  if (n === 0) return 0;
  let ones = 0;
  for (const i of indices) ones += y[i];
  const p = ones / n;
  return 2 * p * (1 - p);
}

function buildCartTree(
  indices: number[],
  X: number[][],
  y: number[],
  depth: number,
  maxDepth: number,
  mTry: number,
  nFeatures: number,
  rng: () => number
): CartNode {
  let ones = 0;
  for (const i of indices) ones += y[i];
  const prob = indices.length > 0 ? ones / indices.length : 0;

  if (depth >= maxDepth || indices.length < 10 || ones === 0 || ones === indices.length) {
    return { leaf: true, prob };
  }

  let bestGain = 0;
  let bestFeature = -1;
  let bestThreshold = 0;
  const parentGini = gini(y, indices);

  for (let m = 0; m < mTry; m++) {
    const f = Math.floor(rng() * nFeatures);
    const vals = indices.map((i) => X[i][f]).sort((a, b) => a - b);
    // Test 6 quantile candidate split thresholds for fast accurate training
    for (let k = 1; k <= 6; k++) {
      const qVal = vals[Math.floor((vals.length * k) / 7)];
      if (qVal === undefined) continue;
      let leftCount = 0;
      let leftOnes = 0;
      let rightCount = 0;
      let rightOnes = 0;
      for (const i of indices) {
        if (X[i][f] <= qVal) {
          leftCount++;
          leftOnes += y[i];
        } else {
          rightCount++;
          rightOnes += y[i];
        }
      }
      if (leftCount === 0 || rightCount === 0) continue;
      const lp = leftOnes / leftCount;
      const rp = rightOnes / rightCount;
      const weighted =
        (leftCount / indices.length) * (2 * lp * (1 - lp)) +
        (rightCount / indices.length) * (2 * rp * (1 - rp));
      const gain = parentGini - weighted;
      if (gain > bestGain) {
        bestGain = gain;
        bestFeature = f;
        bestThreshold = qVal;
      }
    }
  }

  if (bestFeature === -1 || bestGain <= 1e-6) {
    return { leaf: true, prob };
  }

  const leftIdx: number[] = [];
  const rightIdx: number[] = [];
  for (const i of indices) {
    if (X[i][bestFeature] <= bestThreshold) leftIdx.push(i);
    else rightIdx.push(i);
  }
  return {
    leaf: false,
    featureIdx: bestFeature,
    threshold: bestThreshold,
    left: buildCartTree(leftIdx, X, y, depth + 1, maxDepth, mTry, nFeatures, rng),
    right: buildCartTree(rightIdx, X, y, depth + 1, maxDepth, mTry, nFeatures, rng),
  };
}

function predictCart(node: CartNode, x: number[]): number {
  if (node.leaf || node.featureIdx === undefined || node.threshold === undefined) {
    return node.prob ?? 0;
  }
  return x[node.featureIdx] <= node.threshold
    ? node.left
      ? predictCart(node.left, x)
      : 0
    : node.right
      ? predictCart(node.right, x)
      : 0;
}

export function trainRandomForestIfEligible(
  trainRows: SampleRow[],
  testRows: SampleRow[],
  features: string[],
  intervals: FailureInterval[],
  seed: number
): {
  status: 'trained' | 'insufficient_evidence';
  model: RandomForestModel | null;
  testProbs: number[];
  testLabels: number[];
  metrics: {
    precision: number | null;
    recall: number | null;
    f1Score: number | null;
    falseAlarmsPerDay: number | null;
    confusionMatrix: { tp: number; fp: number; tn: number; fn: number } | null;
  };
  reason: string;
} {
  const trainTruth = buildGroundTruthLabels(trainRows, intervals);
  const testTruth = buildGroundTruthLabels(testRows, intervals);

  if (intervals.length === 0) {
    return {
      status: 'insufficient_evidence',
      model: null,
      testProbs: [],
      testLabels: testTruth.labels,
      metrics: { precision: null, recall: null, f1Score: null, falseAlarmsPerDay: null, confusionMatrix: null },
      reason: 'Insufficient documented failure events for reliable supervised failure prediction. Add verified MetroPT-3 failure intervals first.',
    };
  }

  if (trainTruth.positiveCount < 5 || trainTruth.positiveCount === trainRows.length) {
    return {
      status: 'insufficient_evidence',
      model: null,
      testProbs: [],
      testLabels: testTruth.labels,
      metrics: { precision: null, recall: null, f1Score: null, falseAlarmsPerDay: null, confusionMatrix: null },
      reason: `Insufficient documented failure events for reliable supervised failure prediction. Only ${trainTruth.positiveCount} aligned failure record(s) found in the chronological training period (minimum 5 positive examples required).`,
    };
  }

  const trainFeats = buildLeakFreeFeatures(trainRows, features);
  const testFeats = buildLeakFreeFeatures(testRows, features);
  const rng = createRng(seed + 101);
  const nTrees = 25;
  const maxDepth = 7;
  const nFeatures = trainFeats.names.length;
  const mTry = Math.max(2, Math.floor(Math.sqrt(nFeatures)));

  // Balanced bootstrap sampling when failures are rare
  const posIndices = trainTruth.labels.map((l, i) => (l === 1 ? i : -1)).filter((i) => i >= 0);
  const negIndices = trainTruth.labels.map((l, i) => (l === 0 ? i : -1)).filter((i) => i >= 0);

  const trees: CartNode[] = [];
  for (let t = 0; t < nTrees; t++) {
    const sampleIdx: number[] = [];
    const targetPerClass = Math.min(Math.max(posIndices.length, 60), 300);
    for (let i = 0; i < targetPerClass; i++) {
      sampleIdx.push(posIndices[Math.floor(rng() * posIndices.length)]);
      sampleIdx.push(negIndices[Math.floor(rng() * negIndices.length)]);
    }
    trees.push(buildCartTree(sampleIdx, trainFeats.X, trainTruth.labels, 0, maxDepth, mTry, nFeatures, rng));
  }

  const model: RandomForestModel = {
    type: 'random_forest',
    features,
    featureNamesExtended: trainFeats.names,
    nTrees,
    maxDepth,
    seed,
    trees,
    trainedAt: new Date().toISOString(),
  };

  const testProbs = testFeats.X.map((x) => {
    let sum = 0;
    for (const tree of trees) sum += predictCart(tree, x);
    return Number((sum / trees.length).toFixed(4));
  });

  const testDays = computeSpanDays(testRows);
  const metrics = evaluateBinaryPredictions(
    testTruth.labels,
    testProbs.map((p) => (p >= 0.5 ? 1 : 0)),
    testDays
  );

  return {
    status: 'trained',
    model,
    testProbs,
    testLabels: testTruth.labels,
    metrics,
    reason:
      testTruth.positiveCount === 0
        ? 'Model trained on documented intervals, but the chronological test split contains 0 documented failure records; Recall/F1 cannot be validated reliably on this split.'
        : `Trained chronologically using ${trainTruth.positiveCount} positive failure records and backward-looking delta features (zero post-failure leakage). Evaluated on ${testTruth.positiveCount} held-out failure record(s).`,
  };
}

export function computeSpanDays(rows: SampleRow[]): number {
  if (rows.length < 2) return 1;
  const first = rows[0].tsMs;
  const last = rows[rows.length - 1].tsMs;
  if (!Number.isFinite(first) || !Number.isFinite(last) || last <= first) return 1;
  return Math.max(1 / 24, (last - first) / (1000 * 60 * 60 * 24));
}

export function evaluateBinaryPredictions(
  yTrue: number[],
  yPred: number[],
  spanDays: number
): {
  precision: number | null;
  recall: number | null;
  f1Score: number | null;
  falseAlarmsPerDay: number | null;
  confusionMatrix: { tp: number; fp: number; tn: number; fn: number };
} {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (let i = 0; i < yTrue.length; i++) {
    const t = yTrue[i];
    const p = yPred[i];
    if (t === 1 && p === 1) tp++;
    else if (t === 0 && p === 1) fp++;
    else if (t === 0 && p === 0) tn++;
    else fn++;
  }
  const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(4)) : null;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : null;
  const f1Score =
    precision !== null && recall !== null && precision + recall > 0
      ? Number(((2 * precision * recall) / (precision + recall)).toFixed(4))
      : null;
  const falseAlarmsPerDay = spanDays > 0 ? Number((fp / spanDays).toFixed(2)) : null;
  return { precision, recall, f1Score, falseAlarmsPerDay, confusionMatrix: { tp, fp, tn, fn } };
}

export function saveModelArtifact(modelsDir: string, fileName: string, model: object): string {
  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const fullPath = path.resolve(modelsDir, safeName);
  if (!fullPath.startsWith(path.resolve(modelsDir) + path.sep)) {
    throw new Error('Invalid model artifact path');
  }
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.writeFileSync(fullPath, JSON.stringify(model));
  return fullPath;
}

export function loadModelArtifact<T>(modelsDir: string, fileName: string): T | null {
  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const fullPath = path.resolve(modelsDir, safeName);
  if (!fullPath.startsWith(path.resolve(modelsDir) + path.sep)) return null;
  if (!fs.existsSync(fullPath)) return null;
  return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as T;
}

export interface TrainingPipelineResult {
  ruleModel: RuleBaselineModel;
  isoModel: IsolationForestModel;
  rfModel: RandomForestModel | null;
  comparison: ModelComparisonRow[];
  predictions: Array<{
    rowIdx: number;
    timestamp: string;
    classification: 'Normal' | 'Anomalous';
    anomalyScore: number;
    ruleFlagged: boolean;
    ruleBreachedSensors: string[];
    rfPrediction: number | null;
    rfConfidence: number | null;
    topSensor: string;
    topSensorValue: number | null;
    explanation: string;
    contributions: SensorContribution[];
    sensors: Record<string, number>;
  }>;
  modelFiles: { rule?: string; iso?: string; rf?: string };
}

export function runTrainingPipeline(
  rows: SampleRow[],
  availableFeatures: string[],
  settings: AppSettings,
  failureIntervals: FailureInterval[],
  modelsDir: string,
  datasetId: number
): TrainingPipelineResult {
  // Strictly sort chronologically before splitting to prevent future data leakage
  const ordered = [...rows].sort((a, b) => a.tsMs - b.tsMs);
  const splitIdx = Math.max(10, Math.min(ordered.length - 5, Math.floor(ordered.length * settings.trainSplitRatio)));
  const trainRows = ordered.slice(0, splitIdx);
  const testRows = ordered.slice(splitIdx);
  const trainPeriod = `${trainRows[0].timestamp} → ${trainRows[trainRows.length - 1].timestamp}`;
  const testPeriod = `${testRows[0].timestamp} → ${testRows[testRows.length - 1].timestamp}`;
  const testSpanDays = computeSpanDays(testRows);

  const features = settings.selectedFeatures.filter((f) => availableFeatures.includes(f));
  const activeFeatures = features.length > 0 ? features : availableFeatures.slice(0, 8);

  // 1. Rule-Based Baseline
  const ruleModel = trainRuleBaseline(trainRows, activeFeatures, settings.ruleStdMultiplier);
  const ruleTestPreds = testRows.map((r) => (predictRuleBaseline(ruleModel, r).flagged ? 1 : 0));
  const ruleAllCount = ordered.filter((r) => predictRuleBaseline(ruleModel, r).flagged).length;

  // 2. Isolation Forest
  const isoModel = trainIsolationForest(trainRows, activeFeatures, {
    nTrees: settings.nTrees,
    maxSamples: settings.maxSamples,
    contaminationRate: settings.contaminationRate,
    seed: settings.randomSeed,
    stdMultiplier: settings.ruleStdMultiplier,
  });

  const allIsoScores = ordered.map((r) => scoreIsolationForest(isoModel, r));
  const isoTestPreds = allIsoScores.slice(splitIdx).map((s) => (s.isAnomaly ? 1 : 0));
  const isoAllCount = allIsoScores.filter((s) => s.isAnomaly).length;

  // Ground truth evaluation ONLY if documented intervals exist
  const hasIntervals = failureIntervals.length > 0;
  const testTruth = hasIntervals ? buildGroundTruthLabels(testRows, failureIntervals) : null;
  const ruleEval =
    testTruth && testTruth.positiveCount > 0
      ? evaluateBinaryPredictions(testTruth.labels, ruleTestPreds, testSpanDays)
      : null;
  const isoEval =
    testTruth && testTruth.positiveCount > 0
      ? evaluateBinaryPredictions(testTruth.labels, isoTestPreds, testSpanDays)
      : null;

  // 3. Random Forest Classifier (strictly conditional on verified failure labels)
  const rfResult = trainRandomForestIfEligible(
    trainRows,
    testRows,
    activeFeatures,
    failureIntervals,
    settings.randomSeed
  );

  // Save artifacts
  const ruleFile = saveModelArtifact(modelsDir, `dataset_${datasetId}_rule_baseline.json`, ruleModel);
  const isoFile = saveModelArtifact(modelsDir, `dataset_${datasetId}_isolation_forest.json`, isoModel);
  const rfFile = rfResult.model
    ? saveModelArtifact(modelsDir, `dataset_${datasetId}_random_forest.json`, rfResult.model)
    : undefined;

  // Build comparison table (NEVER hardcode metrics)
  const comparison: ModelComparisonRow[] = [
    {
      modelKey: 'rule_based',
      modelName: 'Rule-Based Statistical Baseline',
      learningType: 'Statistical Rule-Based',
      status: 'trained',
      trainingPeriod: trainPeriod,
      testingPeriod: testPeriod,
      trainingRows: trainRows.length,
      testingRows: testRows.length,
      detectedAnomalies: ruleAllCount,
      alertCount: ruleTestPreds.filter((v) => v === 1).length,
      precision: ruleEval?.precision ?? null,
      recall: ruleEval?.recall ?? null,
      f1Score: ruleEval?.f1Score ?? null,
      falseAlarmsPerDay: ruleEval?.falseAlarmsPerDay ?? null,
      confusionMatrix: ruleEval?.confusionMatrix ?? null,
      limitations:
        'Thresholds are statistically derived from the training slice (mean ± k·σ), NOT official OEM engineering limits. Misses subtle multivariate interactions.',
      explanation: `Flags any record where at least one selected sensor exceeds ±${settings.ruleStdMultiplier}σ from its chronological training mean.`,
      trainedAt: ruleModel.trainedAt,
      parameters: { stdMultiplier: settings.ruleStdMultiplier, features: activeFeatures },
    },
    {
      modelKey: 'isolation_forest',
      modelName: 'Isolation Forest',
      learningType: 'Unsupervised Anomaly Detection',
      status: 'trained',
      trainingPeriod: trainPeriod,
      testingPeriod: testPeriod,
      trainingRows: trainRows.length,
      testingRows: testRows.length,
      detectedAnomalies: isoAllCount,
      alertCount: isoTestPreds.filter((v) => v === 1).length,
      precision: isoEval?.precision ?? null,
      recall: isoEval?.recall ?? null,
      f1Score: isoEval?.f1Score ?? null,
      falseAlarmsPerDay: isoEval?.falseAlarmsPerDay ?? null,
      confusionMatrix: isoEval?.confusionMatrix ?? null,
      limitations:
        'Unsupervised anomaly scores quantify statistical isolation, NOT confirmed probability of mechanical failure. Ground-truth Precision/Recall require documented failure intervals.',
      explanation: `Ensemble of ${isoModel.nTrees} deterministic isolation trees (subsample ${isoModel.maxSamples}, contamination ${(settings.contaminationRate * 100).toFixed(1)}%, threshold ${isoModel.threshold.toFixed(3)}).`,
      trainedAt: isoModel.trainedAt,
      parameters: {
        nTrees: isoModel.nTrees,
        maxSamples: isoModel.maxSamples,
        contaminationRate: settings.contaminationRate,
        threshold: isoModel.threshold,
        seed: isoModel.seed,
        features: activeFeatures,
      },
    },
    {
      modelKey: 'random_forest',
      modelName: 'Random Forest Classifier',
      learningType: 'Supervised Classification',
      status: rfResult.status,
      trainingPeriod: trainPeriod,
      testingPeriod: testPeriod,
      trainingRows: trainRows.length,
      testingRows: testRows.length,
      detectedAnomalies: rfResult.testProbs.filter((p) => p >= 0.5).length,
      alertCount: rfResult.testProbs.filter((p) => p >= 0.5).length,
      precision: rfResult.metrics.precision,
      recall: rfResult.metrics.recall,
      f1Score: rfResult.metrics.f1Score,
      falseAlarmsPerDay: rfResult.metrics.falseAlarmsPerDay,
      confusionMatrix: rfResult.metrics.confusionMatrix,
      limitations:
        'MetroPT-3 covers a single industrial compressor with only a handful of documented air-leak failure episodes; supervised generalization to unseen failure modes is severely limited.',
      explanation: rfResult.reason,
      trainedAt: rfResult.model?.trainedAt ?? null,
      parameters: rfResult.model
        ? { nTrees: rfResult.model.nTrees, maxDepth: rfResult.model.maxDepth, features: rfResult.model.featureNamesExtended }
        : { requiredPositiveExamples: 5 },
    },
  ];

  // Combine predictions across the ordered sample window
  const predictions = ordered.map((row, i) => {
    const ruleRes = predictRuleBaseline(ruleModel, row);
    const isoRes = allIsoScores[i];
    const testOffset = i - splitIdx;
    const rfConf = testOffset >= 0 && testOffset < rfResult.testProbs.length ? rfResult.testProbs[testOffset] : null;
    const rfPred = rfConf !== null ? (rfConf >= 0.5 ? 1 : 0) : null;
    const topSensorValue = Number.isFinite(row.sensors[isoRes.topSensor]) ? row.sensors[isoRes.topSensor] : null;

    return {
      rowIdx: row.rowIdx,
      timestamp: row.timestamp,
      classification: (isoRes.isAnomaly ? 'Anomalous' : 'Normal') as 'Normal' | 'Anomalous',
      anomalyScore: isoRes.score,
      ruleFlagged: ruleRes.flagged,
      ruleBreachedSensors: ruleRes.breachedSensors,
      rfPrediction: rfPred,
      rfConfidence: rfConf,
      topSensor: isoRes.topSensor,
      topSensorValue,
      explanation: isoRes.explanation,
      contributions: isoRes.contributions,
      sensors: row.sensors,
    };
  });

  return {
    ruleModel,
    isoModel,
    rfModel: rfResult.model,
    comparison,
    predictions,
    modelFiles: { rule: ruleFile, iso: isoFile, rf: rfFile },
  };
}
