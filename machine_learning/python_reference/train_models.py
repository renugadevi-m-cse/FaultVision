"""
Reference Python ML Training Script (Rule-Based Baseline + Isolation Forest).
Chronological split ensures zero future-to-past data leakage.
"""
import argparse
import joblib
import pandas as pd
from pathlib import Path
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler

ANALOG_FEATURES = [
    "TP2", "TP3", "H1", "DV_pressure",
    "Reservoirs", "Oil_temperature", "Motor_current", "Caudal_impulses"
]


def train(input_csv: str, out_dir: str = "machine_learning/saved_models"):
    df = pd.read_csv(input_csv)
    if "timestamp" in df.columns:
        df["timestamp"] = pd.to_datetime(df["timestamp"], errors="coerce")
        df = df.sort_values("timestamp").reset_index(drop=True)

    features = [c for c in ANALOG_FEATURES if c in df.columns]
    clean = df[features].dropna()
    split_idx = int(len(clean) * 0.7)
    train_df, test_df = clean.iloc[:split_idx], clean.iloc[split_idx:]

    scaler = StandardScaler().fit(train_df)
    X_train = scaler.transform(train_df)
    X_test = scaler.transform(test_df)

    iso = IsolationForest(n_estimators=100, contamination=0.03, random_state=42)
    iso.fit(X_train)
    preds = iso.predict(X_test)
    anomaly_count = int((preds == -1).sum())

    target = Path(out_dir)
    target.mkdir(parents=True, exist_ok=True)
    joblib.dump({"scaler": scaler, "model": iso, "features": features}, target / "isolation_forest.joblib")
    print(f"Trained Isolation Forest on {len(train_df)} rows; {anomaly_count} anomalies on {len(test_df)} held-out rows.")
    print("Note: Random Forest supervised training requires verified documented failure intervals.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    args = parser.parse_args()
    train(args.input)
