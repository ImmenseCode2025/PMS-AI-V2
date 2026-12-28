// Vehicle types the YOLOE detector classifies. Keys are what the backend stores
// (vehicle_events.vehicle_class, parking_tickets.vehicle_type); "motorcycle" is
// shown as "Bike". Keep in sync with backend/app/vehicle_classes.py.
//
// detectable: false = the detector never reports this type (bicycles are not
// detected). Buses are counted as Van; older Bus tickets show and count as Van. They stay listed so older events and
// tickets still show and filter correctly.
//
// Cars, SUVs, jeeps and pickups are one type, "Car". Older events
// and tickets stored as "suv" or "pickup" are shown and counted as Car.
export const VEHICLE_CLASSES = [
  { key: "car", label: "Car", color: "#34d399", bar: "bg-emerald-500", detectable: true },
  { key: "van", label: "Van", color: "#60a5fa", bar: "bg-blue-500", detectable: true },
  { key: "truck", label: "Truck", color: "#fb5c83", bar: "bg-rose-500", detectable: true },
  { key: "motorcycle", label: "Bike", color: "#a78bfa", bar: "bg-violet-500", detectable: true },
  { key: "rickshaw", label: "Rickshaw", color: "#fb923c", bar: "bg-orange-500", detectable: true },
  { key: "bicycle", label: "Bicycle", color: "#94a3b8", bar: "bg-slate-400", detectable: false }
];

export const DETECTABLE_CLASSES = VEHICLE_CLASSES.filter(c => c.detectable);
// Types an operator can pick when correcting a vehicle.
export const CORRECTABLE_CLASSES = DETECTABLE_CLASSES;
export const DEFAULT_ENABLED_CLASSES = DETECTABLE_CLASSES.map(c => c.key);

const BY_KEY = Object.fromEntries(VEHICLE_CLASSES.map(c => [c.key, c]));

// Keys that were merged into another type (mirrors LEGACY_KEYS in the backend).
const LEGACY_KEYS = { suv: "car", jeep: "car", pickup: "car", bus: "van" };

// Key a stored type is shown and counted under: the current key for a merged
// type, otherwise the value itself (lowercase).
export const canonicalClass = value => {
  const key = String(value || "").trim().toLowerCase();
  return LEGACY_KEYS[key] || key;
};

// Display label for a stored class/type; unknown values are shown as entered.
export const vehicleLabel = value => {
  const key = canonicalClass(value);
  if (!key) return BY_KEY.car.label;
  return BY_KEY[key]?.label || String(value);
};

export const emptyClassCounts = () => Object.fromEntries(VEHICLE_CLASSES.map(c => [c.key, 0]));
