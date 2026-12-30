# System Architecture, API Documentation & Testing Guide

## 1. System Architecture
```text
React 19 + TypeScript + Tailwind CSS + Recharts (SPA)
                    │  REST / JSON & multipart CSV
                    ▼
          Express REST API (server.ts)
     ┌──────────────┼──────────────┐
     ▼              ▼              ▼
CSV Streaming   ML Engine      Inspection
Pipeline        (Stats, Rule,  Scheduler
(/data/raw,     IF, guarded    (AT-03)
/processed)     RF)
                    │
                    ▼
         SQLite (node:sqlite)
        database/forecaster.db
```

## 2. Database Tables
- `dataset_metadata` — File metadata, exact quality score, preprocessing log, correlation matrix
- `sensor_samples` — Indexed chronological sample rows for fast EDA & ML training
- `failure_intervals` — Verified documented air-leak intervals with source citation
- `model_runs` — Reproducible training run summaries, splits, parameters, real metrics
- `prediction_history` — Scored records with z-score sensor contribution explanations
- `alerts` — Triage alerts with severity, status, comments, timestamps
- `maintenance_records` — Manual entries explicitly tagged `'User-entered information'`
- `technician_availability` — Capacity planning parameters
- `inspection_schedule` — Prioritized scheduled, deferred, missed, and completed tasks
- `audit_logs` — Immutable operator/system action trail
- `application_settings` — Persisted ML and threshold configuration

## 3. REST API Endpoints
| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/api/health` | Engine status & active dataset info |
| GET | `/api/dashboard` | KPIs, latest reading, chart series, alerts, model summary |
| GET | `/api/dataset/active` | Active dataset metadata & correlation matrix |
| POST | `/api/dataset/upload` | Streaming multipart CSV ingestion & validation |
| GET | `/api/dataset/preview` | Paginated preview (`page`, `pageSize`, `source=processed\|raw`) |
| GET | `/api/dataset/export/processed` | Download cleaned processed CSV |
| GET | `/api/analytics/eda` | Sensor time-series, histogram, scatter, stats, correlations |
| GET/POST/DELETE | `/api/failure-intervals` | Verified documented failure intervals CRUD |
| GET | `/api/ml/summary` | Model comparison, settings, top predictions |
| POST | `/api/ml/train` | Run chronological training pipeline & generate alerts |
| POST | `/api/ml/predict` | Score a single sensor vector against saved Isolation Forest |
| GET | `/api/health/monitor` | Historical timestamp health inspector |
| GET / PATCH | `/api/alerts`, `/api/alerts/:id` | Filter, acknowledge, resolve, comment alerts |
| GET/POST/PATCH/DELETE | `/api/maintenance` | User-entered maintenance logs |
| GET | `/api/acceptance/at01/:id` | AT-01 pre/post maintenance boundary comparison |
| POST | `/api/acceptance/at02` | AT-02 insufficient historical evidence check |
| GET/POST/PATCH | `/api/scheduling`, `/api/scheduling/recalculate`, `/api/scheduling/task/:id` | Priority scheduler & AT-03 capacity trade-offs |
| GET | `/api/reports/summary`, `/api/reports/export/csv` | Report payload & CSV download |
| GET/PUT | `/api/settings` | Persistent settings |
| GET | `/api/audit-logs` | Recent system audit logs |
