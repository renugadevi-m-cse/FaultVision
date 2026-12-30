# Dataset Documentation, Data Dictionary & ML Methodology

## 1. MetroPT-3 Dataset Source & Attribution
- **Dataset:** MetroPT-3 Industrial Air Compressor Dataset
- **Creators:** Bruno Veloso, João Gama, Rita P. Ribeiro, Pedro M. Pereira (University of Porto / INESC TEC)
- **Reference:** Veloso et al. (2022), *MetroPT: A Benchmark Dataset for Predictive Maintenance*; Davari et al. (2021).
- **License:** Creative Commons Attribution 4.0 International (CC BY 4.0).

## 2. Data Dictionary (Original Columns)

| Column | Type | Unit | Description |
| --- | --- | --- | --- |
| `timestamp` | datetime | UTC | Measurement recording timestamp |
| `TP2` | numeric | bar | Pressure on the compressor |
| `TP3` | numeric | bar | Pressure generated at the pneumatic panel |
| `H1` | numeric | bar | Pressure drop during cyclonic separator filter discharge |
| `DV_pressure` | numeric | bar | Pressure drop when air-dryer towers discharge (0 under load) |
| `Reservoirs` | numeric | bar | Downstream pressure of the reservoirs |
| `Oil_temperature` | numeric | °C | Compressor oil temperature |
| `Motor_current` | numeric | A | Phase current of the three-phase motor |
| `COMP` | binary | 0/1 | Air intake valve electrical signal |
| `DV_eletric` | binary | 0/1 | Compressor outlet valve electrical signal |
| `Towers` | binary | 0/1 | Active drying tower selector signal |
| `MPG` | binary | 0/1 | Start compressor under load signal |
| `LPS` | binary | 0/1 | Low pressure drop (< 7 bar) signal |
| `Pressure_switch` | binary | 0/1 | Drying tower discharge detector signal |
| `Oil_level` | binary | 0/1 | Oil level below expected operating value signal |
| `Caudal_impulses` | numeric | pulses | Airflow pulse count from APU to reservoirs |

## 3. Data Quality Score Formula
```text
Overall = 0.40 * Completeness
        + 0.25 * TimestampIntegrity
        + 0.20 * Uniqueness
        + 0.15 * NumericIntegrity
```
Missing cells are preserved transparently as empty values without fabricated imputation.

## 4. Machine Learning Methodology
1. **Chronological Split**: Data is strictly sorted by `timestamp` before splitting into `[0, r·N)` (train) and `[r·N, N)` (test), preventing future-to-past data leakage.
2. **Rule-Based Statistical Baseline**: Computes `mean ± k·σ` on the training slice only. These are statistical reference bounds, not official OEM engineering thresholds.
3. **Isolation Forest**: Standardized features feed a deterministic seeded ensemble of binary isolation trees. Scores follow `s(x, n) = 2^(-E(h(x))/c(n))`. Threshold is set at the `(1 - contamination)` quantile of training scores. Per-sensor z-scores explain why a point was isolated.
4. **Random Forest Classifier (Conditional)**: Trains only when verified documented failure intervals produce ≥ 5 aligned positive records in the training split. Features include current readings plus backward-looking previous-step deltas (`x_t - x_{t-1}`), excluding any post-failure information.
