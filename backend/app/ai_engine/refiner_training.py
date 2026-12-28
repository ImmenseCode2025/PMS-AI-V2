"""Train the vehicle type refiner from operators' corrections.

Run as a separate process (the camera AI server starts it every
TYPE_REFINER_TRAIN_HOURS):  python -m app.ai_engine.refiner_training [--force]

Steps:
  1. Read data/training/labels.jsonl; the last label per event wins. The type
     the detector reported is the first "previous" recorded for the event.
  2. Use the clean crop saved at count time. Events from before crops were
     saved are skipped: their snapshots have overlays drawn on them, and the
     counted vehicle cannot be told apart from parked ones reliably.
  3. Split by a hash of the event code: about 20% is held out, and stays held
     out in every run, so models are compared on the same kind of examples.
  4. Train a small classifier on the types with enough examples.
  5. Publish it only if, on the held-out examples, it is more accurate than the
     detector alone and at least as accurate as the model in use, and no type is
     recognised notably less often than by the detector (judged only for types
     with at least MIN_RECALL_EXAMPLES held-out examples). Otherwise keep the old one.
Types with few examples are repeated in the training set to balance it.
Every run writes data/models/training_status.json; a check that finds no new
corrections keeps the last run's result there and only adds checked_at.
"""
import argparse
import hashlib
import json
import logging
import os
import shutil
import sys
import time
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional

from ..config import settings, CROPS_DIR, TRAINING_DIR, TYPE_REFINER_DIR
from ..vehicle_classes import normalize_class
from .type_refiner import META_PATH, MODEL_PATH, STATUS_PATH

logger = logging.getLogger("refiner_training")

HOLDOUT_PERCENT = 20
RECALL_SLACK = 0.10       # no type may lose more recall than this vs the detector alone
MIN_HOLDOUT = 10          # fewer held-out examples than this: not enough to judge
MIN_RECALL_EXAMPLES = 5   # a type's recall is judged only with at least this many held-out examples
MAX_OVERSAMPLE = 3        # a type with few examples is repeated up to this many times in training
LABELS_PATH = TRAINING_DIR / "labels.jsonl"
RUNS_DIR = TYPE_REFINER_DIR / "runs"


def _is_holdout(event_code: str) -> bool:
    return int(hashlib.sha1(event_code.encode()).hexdigest(), 16) % 100 < HOLDOUT_PERCENT


def _read_labels() -> Dict[str, dict]:
    latest: Dict[str, dict] = {}
    first_prev: Dict[str, str] = {}
    if not LABELS_PATH.is_file():
        return latest
    with open(LABELS_PATH, encoding="utf-8") as f:
        for line in f:
            try:
                row = json.loads(line)
            except ValueError:
                continue
            code = row.get("event_code")
            label = normalize_class(row.get("label"))
            if not code or not label:
                continue
            first_prev.setdefault(code, normalize_class(row.get("previous") or row.get("detected")) or "")
            latest[code] = dict(row, label=label)
    for code, row in latest.items():
        row["detected"] = first_prev.get(code, "")
    return latest


def _image_for(row: dict) -> Optional[Path]:
    if row.get("crop"):
        p = TRAINING_DIR / row["crop"]
        if p.is_file():
            return p
    p = CROPS_DIR / f"{row['event_code']}.jpg"
    return p if p.is_file() else None


def _evaluate(model, items: List[dict], classes: List[str]) -> dict:
    """Accuracy of a classifier on held-out items whose label is a refined type."""
    correct, per = 0, {c: [0, 0] for c in classes}
    for it in items:
        r = model(str(it["image"]), verbose=False, imgsz=settings.TYPE_REFINER_IMGSZ)[0]
        pred = r.names[int(r.probs.top1)]
        if float(r.probs.top1conf) < settings.TYPE_REFINER_MIN_CONF:
            pred = it["detected"]          # below threshold the detector's type is kept
        per[it["label"]][1] += 1
        if pred == it["label"]:
            correct += 1
            per[it["label"]][0] += 1
    return {"accuracy": correct / max(1, len(items)),
            "recall": {c: (a / b if b else None) for c, (a, b) in per.items()}}


def _baseline(items: List[dict], classes: List[str]) -> dict:
    per = {c: [0, 0] for c in classes}
    for it in items:
        per[it["label"]][1] += 1
        per[it["label"]][0] += it["detected"] == it["label"]
    return {"accuracy": sum(a for a, _ in per.values()) / max(1, len(items)),
            "recall": {c: (a / b if b else None) for c, (a, b) in per.items()}}


def _write_status(status: dict, finished: bool = True) -> dict:
    TYPE_REFINER_DIR.mkdir(parents=True, exist_ok=True)
    if finished:
        status["finished_at"] = datetime.utcnow().isoformat()
    tmp = STATUS_PATH.with_name(STATUS_PATH.name + ".tmp")
    tmp.write_text(json.dumps(status, indent=2), encoding="utf-8")
    os.replace(tmp, STATUS_PATH)
    return status


def run(force: bool = False) -> dict:
    started = time.time()
    status = {"started_at": datetime.utcnow().isoformat(), "published": False}
    labels = _read_labels()
    status["labelled_events"] = len(labels)

    # Skip when nothing was labelled since the last run (unless forced).
    try:
        prev = json.loads(STATUS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        prev = {}
    if not force and prev.get("labelled_events") == len(labels) and prev.get("label_lines") == _line_count():
        # Keep the last real run's result in the file; only note that it was checked.
        prev["checked_at"] = datetime.utcnow().isoformat()
        prev["check_note"] = "No new corrections since this run, so it was not repeated."
        return _write_status(prev, finished=False)
    status["label_lines"] = _line_count()

    # Deduplicated: an older setting may list "suv", which now reads as "car".
    wanted = list(dict.fromkeys(c for c in (normalize_class(x) for x in settings.TYPE_REFINER_CLASSES.split(",")) if c))
    items = []
    for row in labels.values():
        if row["label"] not in wanted:
            continue
        img = _image_for(row)
        if img is not None:
            items.append({"event_code": row["event_code"], "label": row["label"],
                          "detected": row.get("detected") or "", "image": img,
                          "holdout": _is_holdout(row["event_code"])})
    counts = Counter(it["label"] for it in items)
    status["counts"] = dict(counts)
    status["without_clean_image"] = sum(1 for r in labels.values() if r["label"] in wanted) - len(items)
    classes = sorted(c for c in wanted if counts[c] >= settings.TYPE_REFINER_MIN_PER_CLASS)
    status["classes"] = classes
    if len(classes) < 2:
        have = ", ".join(f"{c} {counts[c]}" for c in wanted) or "none"
        status.update(result="waiting", reason=(
            f"Needs {settings.TYPE_REFINER_MIN_PER_CLASS} labelled examples with a clean image for at least "
            f"two types; have {have}."))
        return _write_status(status)

    items = [it for it in items if it["label"] in classes]
    train = [it for it in items if not it["holdout"]]
    test = [it for it in items if it["holdout"]]
    status.update(train_examples=len(train), holdout_examples=len(test))
    if len(test) < MIN_HOLDOUT or any(not any(t["label"] == c for t in test) for c in classes):
        status.update(result="waiting", reason=(
            f"Only {len(test)} held-out examples (needs {MIN_HOLDOUT}, with every type present) "
            "to check a new model fairly."))
        return _write_status(status)

    # Dataset folder: train/<class>/*.jpg, val/<class>/*.jpg (val = held-out set,
    # used only for our own comparison: training runs with val=False).
    stamp = datetime.utcnow().strftime("%Y%m%d-%H%M%S")
    ds = RUNS_DIR / stamp / "dataset"
    for split, group in (("train", train), ("val", test)):
        for c in classes:
            (ds / split / c).mkdir(parents=True, exist_ok=True)
        for it in group:
            shutil.copy2(it["image"], ds / split / it["label"] / f"{it['event_code']}.jpg")

    # Balance the training set: a type with fewer examples is repeated (each copy
    # is augmented differently while training), up to MAX_OVERSAMPLE times, so the
    # model does not lean towards the type that has the most corrections.
    train_counts = Counter(it["label"] for it in train)
    biggest = max(train_counts.values())
    repeats = {}
    for c, n in train_counts.items():
        k = min(MAX_OVERSAMPLE, max(1, round(biggest / n)))
        repeats[c] = k
        for it in (t for t in train if t["label"] == c):
            for i in range(1, k):
                shutil.copy2(it["image"], ds / "train" / c / f"{it['event_code']}_r{i}.jpg")
    status["train_repeats"] = repeats

    from ultralytics import YOLO
    import torch
    device = settings.AI_DEVICE or (0 if torch.cuda.is_available() else "cpu")
    model = YOLO(settings.TYPE_REFINER_BASE_MODEL)
    model.train(data=str(ds), epochs=40, imgsz=settings.TYPE_REFINER_IMGSZ, batch=16, workers=0,
                device=device, project=str(RUNS_DIR / stamp), name="train", exist_ok=True,
                val=False, plots=False, verbose=False, patience=0, seed=0)
    weights = RUNS_DIR / stamp / "train" / "weights" / "last.pt"
    candidate = YOLO(str(weights), task="classify")

    cand = _evaluate(candidate, test, classes)
    base = _baseline(test, classes)
    status.update(candidate=cand, detector_only=base)
    current = None
    try:
        meta = json.loads(META_PATH.read_text(encoding="utf-8"))
        if MODEL_PATH.is_file() and sorted(meta.get("classes", [])) == classes:
            current = _evaluate(YOLO(str(MODEL_PATH), task="classify"), test, classes)
            status["current_model"] = current
    except (OSError, ValueError):
        pass

    # Recall is judged per type only where the holdout has enough of that type:
    # with 3 examples one mistake is a 33% drop, which says little about the model.
    test_counts = Counter(it["label"] for it in test)
    status["holdout_counts"] = dict(test_counts)
    status["recall_not_judged"] = [c for c in classes if test_counts[c] < MIN_RECALL_EXAMPLES]
    low = [c for c, r in cand["recall"].items()
           if test_counts[c] >= MIN_RECALL_EXAMPLES
           and r is not None and base["recall"].get(c) is not None and r < base["recall"][c] - RECALL_SLACK]
    if cand["accuracy"] <= base["accuracy"]:
        status.update(result="kept", reason="New model was not more accurate than the detector alone.")
    elif current and cand["accuracy"] < current["accuracy"]:
        status.update(result="kept", reason="New model was less accurate than the model in use.")
    elif low:
        status.update(result="kept", reason=f"New model recognised fewer of these than the detector: {', '.join(low)}.")
    else:
        TYPE_REFINER_DIR.mkdir(parents=True, exist_ok=True)
        tmp = MODEL_PATH.with_name(MODEL_PATH.name + ".tmp")
        shutil.copy2(weights, tmp)
        meta = {"classes": classes, "trained_at": status["started_at"], "accuracy": cand["accuracy"],
                "recall": cand["recall"], "detector_accuracy": base["accuracy"],
                "train_examples": len(train), "holdout_examples": len(test), "run": stamp}
        meta_tmp = META_PATH.with_name(META_PATH.name + ".tmp")
        meta_tmp.write_text(json.dumps(meta, indent=2), encoding="utf-8")
        os.replace(meta_tmp, META_PATH)
        os.replace(tmp, MODEL_PATH)       # model last: the refiner reloads on its change
        status.update(result="published", published=True,
                      reason=f"Held-out accuracy {cand['accuracy']:.0%} vs detector {base['accuracy']:.0%}.")

    # Keep the last few runs only.
    runs = sorted(p for p in RUNS_DIR.iterdir() if p.is_dir())
    for old in runs[:-3]:
        shutil.rmtree(old, ignore_errors=True)
    status["seconds"] = round(time.time() - started, 1)
    return _write_status(status)


def _line_count() -> int:
    try:
        with open(LABELS_PATH, encoding="utf-8") as f:
            return sum(1 for _ in f)
    except OSError:
        return 0


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="Train the vehicle type refiner from corrections.")
    parser.add_argument("--force", action="store_true", help="train even if no new corrections")
    args = parser.parse_args()
    try:
        result = run(force=args.force)
    except Exception as e:
        logger.exception("Type refiner training failed")
        result = _write_status({"result": "failed", "reason": str(e), "published": False})
    print(json.dumps(result, indent=2, default=str))
    sys.exit(0 if result.get("result") != "failed" else 1)
