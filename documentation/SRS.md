# Software Requirements Specification (SRS)

## 1. Purpose & Scope
The **Workshop Machine Failure Forecaster** analyzes historical industrial air compressor sensor data from the MetroPT-3 CSV dataset to identify abnormal operating patterns, manage inspection alerts, and schedule maintenance inspections under realistic technician capacity limits.

## 2. Functional Requirements
1. **Dashboard**: Historical dataset summary, latest recorded readings, time-series charts (Oil Temperature, Motor Current, TP2, TP3, Reservoirs, Anomaly Score), date filtering, and recent alerts. Explicitly displays `"Historical operational dataset – MetroPT-3"`.
2. **Dataset Management**: Streaming CSV upload (up to 512 MB), unnamed index detection, column schema/type detection, missing-cell audit, duplicate detection, timestamp ordering validation, transparent weighted Data Quality Score, preprocessing log, immutable `/data/raw/` storage, separate `/data/processed/` export, and server-side paginated row browsing.
3. **Sensor Analytics (EDA)**: Individual sensor & comparison selectors, date filters, exact online moments (mean, median, min, max, std, variance, skewness, kurtosis), histogram (normal vs anomalous), scatter relationship plot, and single-pass Pearson correlation matrix.
4. **Machine Learning**:
   - **Rule-Based Statistical Baseline**: Chronological training mean ± k·σ bounds (clearly labeled data-derived, not OEM engineering limits).
   - **Isolation Forest**: Deterministic seeded ensemble producing normalized isolation scores ∈ [0, 1] and per-sensor z-score deviation explanations. Never described as failure probability.
   - **Random Forest Classifier**: Strictly gated on verified documented failure intervals with backward-looking delta features, zero post-failure leakage, and chronological splitting. Displays `"Insufficient documented failure events for reliable supervised failure prediction."` otherwise.
5. **Machine Health Monitoring**: Historical timestamp replay, classification (`Normal`, `Anomalous`, `Insufficient Evidence`), sensor deviation breakdown, and AT-02 verification.
6. **Alert Management**: Severity (`Critical`, `High`, `Medium`, `Low`), status (`Open`, `Acknowledged`, `Resolved`), date/severity filters, technician comments, recommended inspections.
7. **Maintenance Management**: Manual CRUD clearly labelled `"User-entered information"`, never conflated with MetroPT-3 history, plus AT-01 pre/post boundary comparison.
8. **Inspection Scheduling**: Configurable technician count, working hours, inspection duration, daily task cap, priority mode, automatic rescheduling, utilization, deferred/missed trade-offs (**AT-03**).
9. **Reports & Analytics**: Real calculated 14-section project summary with CSV and PDF (`jsPDF`) exports.
10. **Settings & Audit Logs**: Persistent configuration in SQLite, dataset source attribution, and immutable system audit trail.

## 3. Non-Functional Requirements
- Zero synthetic sensor readings or fabricated model metrics.
- Strict chronological splitting; zero post-failure data leakage.
- Parameterized SQL queries across all SQLite operations.
- Path traversal confinement for file reads, exports, and model artifacts.
- Deterministic reproducible ML training via configurable random seed.

## 4. Acceptance Tests
- **AT-01 (Maintenance Reset)**: Marks user-entered maintenance boundary, computes real pre- vs post-maintenance sensor stats without assuming readings reset, logs action to `audit_logs`.
- **AT-02 (New Machine / Insufficient Evidence)**: Rejects confident predictions when history < minimum threshold or asset does not match MetroPT-3.
- **AT-03 (Reduced Technician Capacity)**: Recalculates inspection queue when hours drop, prioritizes high-severity tasks, flags deferred/missed trade-offs, logs change to `audit_logs`.
