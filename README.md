# Workshop Machine Failure Forecaster

**Predict Equipment Problems. Monitor Machine Health. Plan Maintenance Smarter.**

An engineering predictive maintenance mini project built around the **MetroPT-3 Industrial Air Compressor** time-series dataset.

> **Important Dataset Status:** No MetroPT-3 CSV file was found in the workspace initially. The application **never generates, simulates, or hardcodes synthetic sensor records**. Upload your actual MetroPT-3 CSV file through **Dataset Management** (or directly from the **Dashboard**) to run real streaming inspection, preprocessing, statistical analytics, Isolation Forest anomaly detection, and alert generation.

## Objectives

1. Monitor historical industrial air compressor operating conditions.
2. Perform streaming CSV validation, missing-value audits, and exact online statistical profiling (handling files up to 1.5M+ rows).
3. Detect statistical and multivariate anomalies using Rule-Based Baseline and Isolation Forest models.
4. Evaluate supervised Random Forest classification strictly when verified documented air-leak failure intervals are provided.
5. Generate explainable maintenance inspection alerts with technician comments and status tracking.
6. Support manual maintenance boundary tracking (clearly labelled *User-entered information*) and **AT-01** pre/post comparison.
7. Enforce honest **AT-02** insufficient-evidence handling for machines lacking sufficient historical records.
8. Recalculate inspection schedules under constrained technician hours (**AT-03**).

## Architecture & Runtime Note

In this hosted container environment, Python 3.11 is installed without `pip`, `Flask`, `pandas`, or `scikit-learn`. To run as a verified live full-stack application, the server, streaming CSV processor, SQLite database (`node:sqlite`), and machine learning algorithms run natively in **Node.js + Express + TypeScript**.

Equivalent reference Python scripts (`requirements.txt`, `preprocess.py`, `train_models.py`) are included in `/machine_learning/python_reference/` for local Python/Flask/scikit-learn reproduction.

## Folder Structure

- `/src/` — React 19 + TypeScript + Tailwind CSS + Recharts + Lucide React frontend (all 10 pages)
- `/server/` — Express REST API routes, streaming CSV ingestion/validation pipeline, and inspection scheduler
- `/machine_learning/` — Online statistics, Rule-Based Baseline, Isolation Forest, guarded Random Forest, and saved model artifacts
- `/machine_learning/python_reference/` — Python/pandas/scikit-learn reference pipeline & `requirements.txt`
- `/database/` — SQLite schema (`node:sqlite`) and persistent database (`forecaster.db`)
- `/data/raw/` — Immutable uploaded CSV datasets (never modified or deleted)
- `/data/processed/` — Separate cleaned CSV exports
- `/tests/` — Automated Node test suite covering CSV pipeline, ML models, SQLite, scheduling, and AT-01/AT-02/AT-03
- `/documentation/` — SRS, dataset & data dictionary, ML methodology, architecture, API reference, testing report

## Dataset Attribution & Limitations

- **Source:** MetroPT-3 Air Compressor Dataset — Veloso, B., Gama, J., Ribeiro, R. P., & Pereira, P. M. (2022). *MetroPT: A Benchmark Dataset for Predictive Maintenance*. UCI Machine Learning Repository / Zenodo. Licensed under **CC BY 4.0**.
- **Scope:** Represents **one** industrial air compressor unit. Do not claim or assume generalization across unrelated workshop machines without machine-specific data.
- **Limitations:** Anomaly scores quantify statistical isolation from training baselines — **never** a confirmed probability of mechanical failure or a guarantee of failure prevention. Documented failure episodes are sparse.

## Running Instructions

```bash
npm install
npm run dev      # Starts Express REST API + Vite frontend on http://localhost:3000
npm test         # Runs automated unit & acceptance tests (AT-01, AT-02, AT-03)
npm run build    # Builds production frontend bundle
npm run lint     # Runs TypeScript type-checking
```

## Reference Python Setup (Optional Local Reproduction)

```bash
pip install -r machine_learning/python_reference/requirements.txt
python machine_learning/python_reference/preprocess.py --input path/to/MetroPT3.csv --output data/processed/metropt3_clean.csv
python machine_learning/python_reference/train_models.py --input data/processed/metropt3_clean.csv
```
