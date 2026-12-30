/**
 * Online single-pass statistical accumulators (Pébay / Welford formulas)
 * Enables exact mean, variance, std, skewness, kurtosis, min, max, and
 * pairwise Pearson correlations over multi-million-row CSV streams with O(p^2) memory.
 */
export class OnlineMoments {
  n = 0;
  mean = 0;
  m2 = 0;
  m3 = 0;
  m4 = 0;
  min = Infinity;
  max = -Infinity;

  push(x: number): void {
    if (!Number.isFinite(x)) return;
    const n1 = this.n;
    this.n += 1;
    const n = this.n;
    const delta = x - this.mean;
    const deltaN = delta / n;
    const deltaN2 = deltaN * deltaN;
    const term1 = delta * deltaN * n1;
    this.mean += deltaN;
    this.m4 += term1 * deltaN2 * (n * n - 3 * n + 3) + 6 * deltaN2 * this.m2 - 4 * deltaN * this.m3;
    this.m3 += term1 * deltaN * (n - 2) - 3 * deltaN * this.m2;
    this.m2 += term1;
    if (x < this.min) this.min = x;
    if (x > this.max) this.max = x;
  }

  get variance(): number | null {
    return this.n > 1 ? this.m2 / (this.n - 1) : null;
  }

  get std(): number | null {
    const v = this.variance;
    return v !== null ? Math.sqrt(Math.max(0, v)) : null;
  }

  get skewness(): number | null {
    if (this.n < 3 || this.m2 === 0) return null;
    const raw = (Math.sqrt(this.n) * this.m3) / Math.pow(this.m2, 1.5);
    return Number.isFinite(raw) ? raw : null;
  }

  /** Excess kurtosis (normal distribution = 0) */
  get kurtosis(): number | null {
    if (this.n < 4 || this.m2 === 0) return null;
    const raw = (this.n * this.m4) / (this.m2 * this.m2) - 3;
    return Number.isFinite(raw) ? raw : null;
  }
}

export class OnlineCovarianceMatrix {
  readonly columns: string[];
  readonly p: number;
  readonly n: Float64Array;
  readonly sumX: Float64Array;
  readonly sumY: Float64Array;
  readonly sumX2: Float64Array;
  readonly sumY2: Float64Array;
  readonly sumXY: Float64Array;

  constructor(columns: string[]) {
    this.columns = columns;
    this.p = columns.length;
    const size = this.p * this.p;
    this.n = new Float64Array(size);
    this.sumX = new Float64Array(size);
    this.sumY = new Float64Array(size);
    this.sumX2 = new Float64Array(size);
    this.sumY2 = new Float64Array(size);
    this.sumXY = new Float64Array(size);
  }

  push(values: Array<number | null>): void {
    const p = this.p;
    for (let i = 0; i < p; i++) {
      const xi = values[i];
      if (xi === null || !Number.isFinite(xi)) continue;
      for (let j = i; j < p; j++) {
        const yj = values[j];
        if (yj === null || !Number.isFinite(yj)) continue;
        const idx = i * p + j;
        this.n[idx] += 1;
        this.sumX[idx] += xi;
        this.sumY[idx] += yj;
        this.sumX2[idx] += xi * xi;
        this.sumY2[idx] += yj * yj;
        this.sumXY[idx] += xi * yj;
      }
    }
  }

  toCorrelationMatrix(): { columns: string[]; matrix: number[][] } {
    const p = this.p;
    const matrix: number[][] = Array.from({ length: p }, () => Array(p).fill(0));
    for (let i = 0; i < p; i++) {
      matrix[i][i] = 1;
      for (let j = i + 1; j < p; j++) {
        const idx = i * p + j;
        const count = this.n[idx];
        let r = 0;
        if (count > 1) {
          const sx = this.sumX[idx];
          const sy = this.sumY[idx];
          const num = count * this.sumXY[idx] - sx * sy;
          const denX = count * this.sumX2[idx] - sx * sx;
          const denY = count * this.sumY2[idx] - sy * sy;
          const den = Math.sqrt(Math.max(0, denX * denY));
          r = den > 1e-12 ? Math.max(-1, Math.min(1, num / den)) : 0;
        }
        const rounded = Math.round(r * 1000) / 1000;
        matrix[i][j] = rounded;
        matrix[j][i] = rounded;
      }
    }
    return { columns: this.columns, matrix };
  }
}

export function computeMedian(values: number[]): number | null {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 0 ? (valid[mid - 1] + valid[mid]) / 2 : valid[mid];
}

export function computeQuantile(sortedValues: number[], q: number): number | null {
  if (sortedValues.length === 0) return null;
  const pos = (sortedValues.length - 1) * Math.max(0, Math.min(1, q));
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sortedValues[base + 1] !== undefined) {
    return sortedValues[base] + rest * (sortedValues[base + 1] - sortedValues[base]);
  }
  return sortedValues[base];
}

export function buildHistogram(
  values: Array<{ value: number; isAnomaly: boolean }>,
  bins = 20
): Array<{ binLabel: string; binStart: number; binEnd: number; count: number; normalCount: number; anomalyCount: number }> {
  const valid = values.filter((v) => Number.isFinite(v.value));
  if (valid.length === 0) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const v of valid) {
    if (v.value < min) min = v.value;
    if (v.value > max) max = v.value;
  }
  if (min === max) {
    const anomalies = valid.filter((v) => v.isAnomaly).length;
    return [
      {
        binLabel: min.toFixed(2),
        binStart: min,
        binEnd: max,
        count: valid.length,
        normalCount: valid.length - anomalies,
        anomalyCount: anomalies,
      },
    ];
  }
  const width = (max - min) / bins;
  const result = Array.from({ length: bins }, (_, i) => {
    const binStart = min + i * width;
    const binEnd = min + (i + 1) * width;
    return {
      binLabel: `${binStart.toFixed(2)}`,
      binStart: Number(binStart.toFixed(4)),
      binEnd: Number(binEnd.toFixed(4)),
      count: 0,
      normalCount: 0,
      anomalyCount: 0,
    };
  });
  for (const item of valid) {
    let idx = Math.floor((item.value - min) / width);
    if (idx >= bins) idx = bins - 1;
    if (idx < 0) idx = 0;
    result[idx].count += 1;
    if (item.isAnomaly) result[idx].anomalyCount += 1;
    else result[idx].normalCount += 1;
  }
  return result;
}
