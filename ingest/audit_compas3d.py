"""
Audit ELAN annotation (.txt) labels across Pairs 1-5 of Rosie-Lab/compas3d
without downloading large .npz motion-capture files.

Usage:
    python3 ingest/audit_compas3d.py
    python3 ingest/audit_compas3d.py --check-mapping
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request
from collections import Counter
from typing import Dict, List, Tuple

# Allow running from repo root
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ingest.import_compas3d import normalize_move_label, overlaps_error, parse_annotations

HF_API_BASE = "https://huggingface.co/api/datasets/Rosie-Lab/compas3d/tree/main"
HF_RAW_BASE = "https://huggingface.co/datasets/Rosie-Lab/compas3d/raw/main"
PAIRS = ["Pair1", "Pair2", "Pair3", "Pair4", "Pair5"]


def fetch_json(url: str) -> List[Dict]:
    with urllib.request.urlopen(url, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def collect_txt_files(cache_dir: str, offline: bool = False) -> List[Tuple[str, str, str]]:
    """Returns list of (pair, take_name, local_txt_path) for every annotated take."""
    os.makedirs(cache_dir, exist_ok=True)
    results: List[Tuple[str, str, str]] = []

    if offline:
        for fname in sorted(os.listdir(cache_dir)):
            if fname.endswith(".txt"):
                take_name = fname[:-4]
                pair = take_name.split("_")[0]
                results.append((pair, take_name, os.path.join(cache_dir, fname)))
        return results

    for pair in PAIRS:
        entries = fetch_json(f"{HF_API_BASE}/{pair}")
        takes = [e["path"] for e in entries if e.get("type") == "directory"]
        for take_path in sorted(takes):
            take_name = os.path.basename(take_path)
            local_txt = os.path.join(cache_dir, f"{take_name}.txt")
            if os.path.exists(local_txt):
                results.append((pair, take_name, local_txt))
                continue

            take_files = fetch_json(f"{HF_API_BASE}/{take_path}")
            txt_entry = next(
                (f["path"] for f in take_files if f.get("path", "").endswith(".txt")),
                None,
            )
            if not txt_entry:
                continue

            urllib.request.urlretrieve(f"{HF_RAW_BASE}/{txt_entry}", local_txt)
            results.append((pair, take_name, local_txt))

    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Audit CoMPAS3D ELAN annotation labels.")
    parser.add_argument("--cache-dir", default="/tmp/compas3d_txt", help="Local cache for .txt files")
    parser.add_argument(
        "--check-mapping",
        action="store_true",
        help="Apply normalize_move_label() and report canonical distribution + unmapped fallbacks",
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Read already-cached .txt files from --cache-dir without network calls",
    )
    args = parser.parse_args()

    txt_items = collect_txt_files(args.cache_dir, offline=args.offline)
    print(f"Found {len(txt_items)} annotated takes across {', '.join(PAIRS)}.")
    per_pair = Counter(p for p, _, _ in txt_items)
    print("Takes per pair:", dict(sorted(per_pair.items())))

    raw_counts: Counter = Counter()
    clean_raw_counts: Counter = Counter()
    canonical_counts: Counter = Counter()
    unmapped: Counter = Counter()
    durations: List[float] = []
    total_together = 0
    error_filtered = 0
    duration_filtered = 0

    for _pair, _take, path in txt_items:
        segments, errors = parse_annotations(path)
        for t0, t1, desc in segments:
            total_together += 1
            raw_counts[desc] += 1
            dur = t1 - t0
            if dur < 1.5 or dur > 4.0:
                duration_filtered += 1
                continue
            if overlaps_error(t0, t1, errors):
                error_filtered += 1
                continue
            durations.append(dur)
            clean_raw_counts[desc] += 1

            if args.check_mapping:
                mapped = normalize_move_label(desc)
                if mapped is None:
                    canonical_counts["<DROPPED>"] += 1
                else:
                    canonical_counts[mapped] += 1
                    if mapped.endswith("(Unmapped)") or "(Other)" in mapped:
                        unmapped[desc] += 1

    print(
        f"\nTogether segments: {total_together} total | "
        f"{duration_filtered} out-of-range duration | "
        f"{error_filtered} error-overlapping | "
        f"{len(durations)} clean"
    )
    if durations:
        print(f"Clean duration range: {min(durations):.2f}s .. {max(durations):.2f}s")

    print(f"\nUnique raw labels (all): {len(raw_counts)} | (clean): {len(clean_raw_counts)}")
    print("\nTop 60 clean raw labels:")
    for label, cnt in clean_raw_counts.most_common(60):
        print(f"  {cnt:4d}  {label}")

    if len(clean_raw_counts) > 60:
        print(f"\nRemaining {len(clean_raw_counts) - 60} clean raw labels:")
        for label, cnt in clean_raw_counts.most_common()[60:]:
            print(f"  {cnt:4d}  {label}")

    if args.check_mapping:
        print(f"\nCanonical move distribution ({len(canonical_counts)} buckets):")
        for label, cnt in canonical_counts.most_common():
            print(f"  {cnt:4d}  {label}")
        if unmapped:
            print("\nUnmapped clean raw labels:")
            for label, cnt in unmapped.most_common():
                print(f"  {cnt:4d}  {label}")


if __name__ == "__main__":
    main()
