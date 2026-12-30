"""
Reference Python Preprocessing Pipeline for MetroPT-3 CSV Dataset.
Handles large (~1.5M row) CSV files via pandas chunking without modifying the raw input file.
"""
import argparse
import json
from pathlib import Path
import pandas as pd


def preprocess_metropt3(input_csv: str, output_csv: str, chunksize: int = 100_000) -> dict:
    src = Path(input_csv)
    dst = Path(output_csv)
    dst.parent.mkdir(parents=True, exist_ok=True)

    total_rows = 0
    missing_counts = {}
    first_chunk = True
    start_ts, end_ts = None, None

    for chunk in pd.read_csv(src, chunksize=chunksize):
        if chunk.columns[0].startswith("Unnamed") or chunk.columns[0] == "":
            chunk = chunk.drop(columns=[chunk.columns[0]])

        if "timestamp" in chunk.columns:
            chunk["timestamp"] = pd.to_datetime(chunk["timestamp"], errors="coerce")
            c_min, c_max = chunk["timestamp"].min(), chunk["timestamp"].max()
            if pd.notna(c_min) and (start_ts is None or c_min < start_ts):
                start_ts = c_min
            if pd.notna(c_max) and (end_ts is None or c_max > end_ts):
                end_ts = c_max

        for col in chunk.columns:
            missing_counts[col] = missing_counts.get(col, 0) + int(chunk[col].isna().sum())

        chunk.to_csv(dst, mode="w" if first_chunk else "a", header=first_chunk, index=False)
        first_chunk = False
        total_rows += len(chunk)

    return {
        "total_rows": total_rows,
        "start_timestamp": str(start_ts) if start_ts is not None else None,
        "end_timestamp": str(end_ts) if end_ts is not None else None,
        "missing_counts": missing_counts,
        "note": "Original CSV untouched; missing values preserved without fabrication.",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    summary = preprocess_metropt3(args.input, args.output)
    print(json.dumps(summary, indent=2))
