// Vehicle types the YOLOE detector classifies. Keys are what the backend stores
// (vehicle_events.vehicle_class, parking_tickets.vehicle_type); "motorcycle" is
// shown as "Bike". Keep in sync with backend/app/vehicle_classes.py.
//
// detectable: false = the detector never reports this type (buses are counted
// as Van, bicycles are not detected). They stay listed so older events and
// tickets still show and filter correctly.
export const VEHICLE_CLASSES = [
  { key: "car", label: "Car", color: "#34d399", bar: "bg-emerald-500", detectable: true },
  { key: "suv", label: "SUV / Jeep", color: "#22d3ee", bar: "bg-cyan-500", detectable: true },
  { key: "pickup", label: "Pickup", color: "#a3e635", bar: "bg-lime-500", detectable: false },
  { key: "van", label: "Van", color: "#60a5fa", bar: "bg-blue-500", detectable: true },
  { key: "bus", label: "Bus", color: "#fbbf24", bar: "bg-amber-500", detectable: false },
  { key: "truck", label: "Truck", color: "#fb5c83", bar: "bg-rose-500", detectable: false },
  { key: "motorcycle", label: "Bike", color: "#a78bfa", bar: "bg-violet-500", detectable: true },
  { key: "rickshaw", label: "Rickshaw", color: "#fb923c", bar: "bg-orange-500", detectable: true },
  { key: "bicycle", label: "Bicycle", color: "#94a3b8", bar: "bg-slate-400", detectable: false }
];

export const DETECTABLE_CLASSES = VEHICLE_CLASSES.filter(c => c.detectable);
export const DEFAULT_ENABLED_CLASSES = DETECTABLE_CLASSES.map(c => c.key);

const BY_KEY = Object.fromEntries(VEHICLE_CLASSES.map(c => [c.key, c]));

// Display label for a stored class/type; unknown values are shown as entered.
export const vehicleLabel = value => {
  const key = String(value || "").trim().toLowerCase();
  if (!key) return "Car";
  return BY_KEY[key]?.label || String(value);
};

export const emptyClassCounts = () => Object.fromEntries(VEHICLE_CLASSES.map(c => [c.key, 0]));
