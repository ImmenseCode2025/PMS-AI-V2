"""Vehicle class taxonomy shared by the detector, tracker, reports and API filters.

YOLOE is an open-vocabulary detector: it finds whatever it is told to look for as
text prompts. Each canonical class below lists the prompts that map to it, so
"sedan", "taxi" and "car" all become "car". Keys are what is stored in
vehicle_events.vehicle_class and parking_tickets.vehicle_type, so existing keys
(notably "motorcycle", shown as "Bike") must not be renamed.

Keep VEHICLE_CLASSES in sync with frontend/src/lib/vehicleClasses.js.
"""
from typing import Dict, Iterable, List, Optional

# key -> (display label, YOLOE text prompts)
#
# The prompts were chosen by measuring against labeled snapshots from the site's
# own gate cameras (yoloe-26l-seg: 42/51 correct, vans 6/8, cars 23/27, bikes
# 11/12). Findings that shaped them; re-measure before changing them:
#   - "bus" fires on Suzuki Bolan/Every, Daihatsu Hijet and Hiace vans seen up
#     close; real buses rarely enter. The "bus" prompt therefore counts as Van.
#   - "bicycle" takes most motorbikes, so it is not prompted at all.
#   - Pickups (mostly double-cab Isuzu D-Max / Toyota Hilux) are billed as cars,
#     so the "pickup truck" prompt counts as Car (site decision, 2026-12-14).
#   - "truck" fires on small cab-over box delivery vans (Shehzore-type), which the
#     site bills and records as Van, so it counts as Van (site decision, 2026-12-14).
#   - "minibus", "taxi", "tuk tuk" and brand names (e.g. "suzuki every") turned
#     boxy small cars (Alto, Wagon R, Mira) into vans or rickshaws.
# A class with no prompts is never detected; it stays listed so older events,
# tickets and filters that use it still display.
VEHICLE_CLASSES: Dict[str, Dict] = {
    "car":        {"label": "Car",      "prompts": ["car", "sedan", "hatchback", "pickup truck"]},
    "suv":        {"label": "SUV / Jeep", "prompts": ["suv"]},
    "pickup":     {"label": "Pickup",   "prompts": []},
    "van":        {"label": "Van",      "prompts": ["van", "minivan", "bus", "truck"]},
    "bus":        {"label": "Bus",      "prompts": []},
    "truck":      {"label": "Truck",    "prompts": []},
    "motorcycle": {"label": "Bike",     "prompts": ["motorcycle", "motorbike"]},
    "rickshaw":   {"label": "Rickshaw", "prompts": ["auto rickshaw", "loader rickshaw"]},
    "bicycle":    {"label": "Bicycle",  "prompts": []},
}

ALL_CLASS_KEYS: List[str] = list(VEHICLE_CLASSES)
DETECTABLE_CLASSES: List[str] = [k for k, v in VEHICLE_CLASSES.items() if v["prompts"]]

DEFAULT_ENABLED_CLASSES: List[str] = list(DETECTABLE_CLASSES)
DEFAULT_ENABLED_CLASSES_CSV = ",".join(DEFAULT_ENABLED_CLASSES)

# What every configuration saved before YOLOE had, because these were the only
# classes the COCO model could see. Such a config (its model_name is not a YOLOE
# model) never chose to exclude the new classes, so it gets the new default.
LEGACY_DEFAULT_CLASSES = frozenset({"car", "motorcycle", "bus", "truck", "van"})


def is_legacy_config(model_name: Optional[str]) -> bool:
    return "yoloe" not in (model_name or "").lower()

# Flat prompt list in model order, and prompt index -> canonical class key.
YOLOE_PROMPTS: List[str] = [p for spec in VEHICLE_CLASSES.values() for p in spec["prompts"]]
PROMPT_TO_CLASS: List[str] = [k for k, spec in VEHICLE_CLASSES.items() for _ in spec["prompts"]]

# Fallback when YOLOE cannot be loaded: COCO class id -> canonical key. COCO
# "bus" and "truck" are Van for the same reasons as above; COCO "bicycle" is left out.
COCO_CLASS_MAP: Dict[int, str] = {2: "car", 3: "motorcycle", 5: "van", 7: "van"}

# Older or external names that should be read as a canonical key.
_SYNONYMS = {"bike": "motorcycle", "motorbike": "motorcycle", "scooter": "motorcycle",
             "jeep": "suv", "minibus": "van", "lorry": "truck", "tuk tuk": "rickshaw",
             "auto rickshaw": "rickshaw", "rikshaw": "rickshaw"}


def normalize_class(name: Optional[str]) -> Optional[str]:
    """Canonical key for a class name, or None if it is not a known vehicle class."""
    key = (name or "").strip().lower()
    key = _SYNONYMS.get(key, key)
    return key if key in VEHICLE_CLASSES else None


def parse_enabled_classes(value, legacy_config: bool = False) -> List[str]:
    """Enabled class keys from a stored CSV string or list; blank means the default set.

    legacy_config: the value comes from a configuration saved before YOLOE (see
    is_legacy_config); its old five-class default is widened to the new default.
    """
    if isinstance(value, str):
        items: Iterable[str] = value.split(",")
    else:
        items = value or []
    keys = [k for k in (normalize_class(i) for i in items) if k]
    keys = list(dict.fromkeys(keys))
    if not keys or (legacy_config and set(keys) == LEGACY_DEFAULT_CLASSES):
        return list(DEFAULT_ENABLED_CLASSES)
    return keys


def filter_values(raw: Optional[str]) -> List[str]:
    """Lowercase values for a vehicle-type query filter: "car,bike" -> ["car", "motorcycle"].

    Unknown names are kept as given, so manually entered ticket types still filter.
    """
    values = []
    for item in (raw or "").split(","):
        item = item.strip().lower()
        if item:
            values.append(normalize_class(item) or item)
    return list(dict.fromkeys(values))


def empty_counts() -> Dict[str, int]:
    return {k: 0 for k in ALL_CLASS_KEYS}


def class_catalog() -> List[Dict]:
    """Class list for API clients."""
    return [{"key": k, "label": v["label"], "prompts": list(v["prompts"]),
             "detectable": k in DETECTABLE_CLASSES,
             "default_enabled": k in DEFAULT_ENABLED_CLASSES} for k, v in VEHICLE_CLASSES.items()]
