import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Layers,
  MousePointer2,
  RotateCcw,
  CheckCircle2,
  Save,
  Send,
  History,
  SlidersHorizontal,
  Trash2,
  Sparkles,
  Info,
  Eye,
  Video,
  Camera,
  Plus,
  Minus,
  RefreshCw,
  AlertTriangle,
  X,
  Loader2,
  ChevronDown,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Compass
} from "lucide-react";
import { DETECTABLE_CLASSES, DEFAULT_ENABLED_CLASSES, canonicalClass } from "../lib/vehicleClasses";

// Detection zones get 8 handles (corners + edge midpoints) so they can follow a
// curved or angled driveway. A 4-point zone is given midpoints, which keeps its
// shape; zones with any other point count (hand-drawn) and ignore areas are left as-is.
const withEdgeMidpoints = points => (points?.length === 4
  ? points.flatMap((p, i) => {
      const next = points[(i + 1) % 4];
      return [p, { x: (p.x + next.x) / 2, y: (p.y + next.y) / 2 }];
    })
  : points);
const toEightPointZone = region => (region.type === "exclusion"
  ? region
  : { ...region, points: withEdgeMidpoints(region.points) });

// Mirrors parse_enabled_classes in backend/app/vehicle_classes.py: a config saved
// before YOLOE (non-YOLOE model_name) with the old five-class default runs with
// the new default set, so show that.
// The old default set, as it reads today (bus is read as van), sorted.
const LEGACY_DEFAULT_CLASSES = ["car", "motorcycle", "truck", "van"];
const loadEnabledClasses = config => {
  const known = new Set(DETECTABLE_CLASSES.map(c => c.key));
  const keys = [...new Set(String(config.enabled_classes || "").split(",").map(canonicalClass).filter(k => known.has(k)))];
  const isLegacy = !String(config.model_name || "").toLowerCase().includes("yoloe");
  if (!keys.length || (isLegacy && [...keys].sort().join() === LEGACY_DEFAULT_CLASSES.join())) return DEFAULT_ENABLED_CLASSES;
  // Mirrors with_bus_truck: Van used to detect trucks too.
  if (keys.includes("van") && !keys.includes("truck") && !keys.includes("bus")) return [...keys, "truck"];
  return keys;
};
import confetti from "canvas-confetti";
import {
  getCameras,
  getCameraConfigs,
  createConfigDraft,
  publishConfig,
  rollbackConfig,
  CAMERA_BASE,
  mediaUrl
} from "../api";

// Logical drawing space of the calibration canvas. Geometry is stored
// normalized (0..1); the backing bitmap is scaled for crisp HiDPI rendering.
const CANVAS_W = 960;
const CANVAS_H = 540;

const CARDINAL_GATE_DIRECTIONS = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

const clamp01 = value => Math.max(0, Math.min(1, value));

// Radius (canvas px) of a gate's 180° coverage semicircle; shared by drawing
// and hit-testing so the rotation handles are grabbed where they are drawn.
function getGateCoverageRadius(gateLengthPx) {
  return Math.min(64, Math.max(24, gateLengthPx * 0.14));
}

function getGateCoverageDirections(line, width, height) {
  const hasSavedAngle = line.direction_angle !== undefined &&
    line.direction_angle !== null && line.direction_angle !== "";
  const savedAngle = Number(line.direction_angle);
  if (hasSavedAngle && Number.isFinite(savedAngle)) {
    const radians = savedAngle * Math.PI / 180;
    const directionX = Math.cos(radians) * width;
    const directionY = Math.sin(radians) * height;
    const length = Math.hypot(directionX, directionY) || 1;
    return [[directionX / length, directionY / length]];
  }

  const mode = String(line.direction_mode || "up").toLowerCase();
  if (CARDINAL_GATE_DIRECTIONS[mode]) return [CARDINAL_GATE_DIRECTIONS[mode]];

  const dx = (line.p2.x - line.p1.x) * width;
  const dy = (line.p2.y - line.p1.y) * height;
  const length = Math.hypot(dx, dy);
  if (!length) return [[0, -1]];
  const normal = [-dy / length, dx / length];

  if (mode === "both" || mode === "any") return [normal, [-normal[0], -normal[1]]];
  const sign = mode === "backward" ? -1 : 1;
  return [[normal[0] * sign, normal[1] * sign]];
}

const DIRECTION_GLYPHS = { Up: "↑", Down: "↓", Left: "←", Right: "→", Both: "⇅" };

// Human-readable counting direction of a gate, derived from its geometry.
function describeGateDirection(line) {
  const mode = String(line.direction_mode || "Forward").toLowerCase();
  if (mode === "both" || mode === "any") return { key: "Both", label: "Both" };
  const angle = Number(line.direction_angle);
  if (line.direction_angle !== undefined && line.direction_angle !== null &&
      line.direction_angle !== "" && Number.isFinite(angle)) {
    return { key: "Custom", label: `${Math.round(angle)}°` };
  }
  const [dx, dy] = getGateCoverageDirections(line, CANVAS_W, CANVAS_H)[0];
  const key = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? "Right" : "Left") : (dy > 0 ? "Down" : "Up");
  return { key, label: key };
}

function pointInPolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// A negation gate takes a count back: a vehicle crossing it in its direction
// cancels that vehicle's count (e.g. a car that entered and reversed out).
const isNegationGate = line => line?.gate_type === "negation";

// Gates are crossing regions: a vehicle counts as soon as it is anywhere in the
// region and has moved a short distance in the gate's direction (backend:
// tracker._region_motion_direction). Each gate keeps p1 -> p2 as a hidden axis
// through the region's centre; it anchors the direction arrow and gives
// Forward/Backward their meaning, exactly as for the old line gates.
const GATE_HALF_DEPTH_PX = 34;
const isRegionGate = line => Array.isArray(line?.points) && line.points.length >= 3;

// 8-point band (corners + edge midpoints) around a p1 -> p2 axis, in canvas pixels.
function gateBandPoints(p1, p2) {
  const ax = p1.x * CANVAS_W, ay = p1.y * CANVAS_H;
  const bx = p2.x * CANVAS_W, by = p2.y * CANVAS_H;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const nx = -(by - ay) / len * GATE_HALF_DEPTH_PX;
  const ny = (bx - ax) / len * GATE_HALF_DEPTH_PX;
  const mx = (ax + bx) / 2, my = (ay + by) / 2;
  const pt = (x, y) => ({ x: clamp01(x / CANVAS_W), y: clamp01(y / CANVAS_H) });
  return [
    pt(ax - nx, ay - ny), pt(mx - nx, my - ny), pt(bx - nx, by - ny), pt(bx, by),
    pt(bx + nx, by + ny), pt(mx + nx, my + ny), pt(ax + nx, ay + ny), pt(ax, ay)
  ];
}

// Old line gates (and newly created ones) become a band of the same position and direction.
const toRegionGate = line => (isRegionGate(line) ? line : { ...line, points: gateBandPoints(line.p1, line.p2) });

// Re-centre the hidden axis on the region after it is reshaped, keeping its
// orientation (so the counting direction does not change) and spanning the region.
function syncGateAxis(line) {
  if (!isRegionGate(line)) return line;
  const ax = line.p1.x * CANVAS_W, ay = line.p1.y * CANVAS_H;
  const bx = line.p2.x * CANVAS_W, by = line.p2.y * CANVAS_H;
  const len = Math.hypot(bx - ax, by - ay);
  const [tx, ty] = len ? [(bx - ax) / len, (by - ay) / len] : [1, 0];
  const pts = line.points.map(p => [p.x * CANVAS_W, p.y * CANVAS_H]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const proj = pts.map(([x, y]) => (x - cx) * tx + (y - cy) * ty);
  const lo = Math.min(...proj), hi = Math.max(...proj);
  if (hi - lo < 1) return line;
  const at = d => ({ x: clamp01((cx + tx * d) / CANVAS_W), y: clamp01((cy + ty * d) / CANVAS_H) });
  return { ...line, p1: at(lo), p2: at(hi) };
}

const GATE_DIRECTION_OPTIONS = [
  { key: "Up", Icon: ArrowUp },
  { key: "Down", Icon: ArrowDown },
  { key: "Left", Icon: ArrowLeft },
  { key: "Right", Icon: ArrowRight },
  { key: "Both", Icon: ArrowUpDown }
];

export default function AIConfigStudioView({ initialCameraId = null, onConfigPublished, currentTheme = "dark" }) {
  const isLight = currentTheme === "light";

  const [cameras, setCameras] = useState([]);
  const [selectedCamId, setSelectedCamId] = useState(initialCameraId);
  const [loading, setLoading] = useState(true);

  // View Mode: 'clean' (clean camera frame for calibration) vs 'live' (with AI detection boxes)
  const [viewMode, setViewMode] = useState("clean");

  // Calibration Config state
  const [configName, setConfigName] = useState("Gate Flow & Turn Calibration");
  const [changeReason, setChangeReason] = useState("Calibrated directional gates and booth exclusion");
  const [confidence, setConfidence] = useState(0.45);
  const [iouThreshold, setIouThreshold] = useState(0.50);
  const [dedupSeconds, setDedupSeconds] = useState(3.0);
  const [enabledClasses, setEnabledClasses] = useState(DEFAULT_ENABLED_CLASSES);

  // Geometric entities in normalized coordinates (0-1)
  const [regions, setRegions] = useState([]);
  const [countingLines, setCountingLines] = useState([]);
  const [countingRules, setCountingRules] = useState([]);

  // Active Tool: 'select', 'roi', 'exclusion', 'line'
  const [activeTool, setActiveTool] = useState("select");
  const [currentPolygonPoints, setCurrentPolygonPoints] = useState([]);
  const [currentLinePoints, setCurrentLinePoints] = useState([]);
  const [selectedEntity, setSelectedEntity] = useState(null); // { type: 'region'|'line', id: string }

  // Version History Modal
  const [versions, setVersions] = useState([]);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);
  const [snapshotKey, setSnapshotKey] = useState(() => Date.now());

  // Save / publish dialog ("draft" | "publish" | null) and in-flight flag
  const [saveDialog, setSaveDialog] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  const canvasRef = useRef(null);
  const imageRef = useRef(new Image());
  const [imageLoaded, setImageLoaded] = useState(false);
  const [frameError, setFrameError] = useState(false);

  // Unsaved-change tracking: the signature of the last loaded/saved setup.
  const [savedSignature, setSavedSignature] = useState(null);
  const captureBaselineRef = useRef(false);
  const currentSignature = useMemo(() => JSON.stringify({
    regions, countingLines, countingRules, confidence, dedupSeconds, enabledClasses
  }), [regions, countingLines, countingRules, confidence, dedupSeconds, enabledClasses]);
  useEffect(() => {
    if (captureBaselineRef.current) {
      captureBaselineRef.current = false;
      setSavedSignature(currentSignature);
    }
  }, [currentSignature]);
  const isDirty = savedSignature !== null && savedSignature !== currentSignature;

  // Load cameras
  useEffect(() => {
    async function loadCams() {
      try {
        const cams = await getCameras();
        setCameras(cams);
        if (cams.length > 0 && !selectedCamId) {
          setSelectedCamId(cams[0].id);
        }
      } catch (err) {
        console.error("Failed to load cameras", err);
      } finally {
        setLoading(false);
      }
    }
    loadCams();
  }, []);

  // Fetch the background frame when the camera, view mode or refresh key
  // changes. This must NOT reload the configuration, or unsaved edits are lost.
  useEffect(() => {
    if (!selectedCamId) return undefined;
    let cancelled = false;
    setImageLoaded(false);
    setFrameError(false);
    const img = new Image();
    img.crossOrigin = "anonymous";
    let triedFallback = false;
    img.onload = () => {
      if (cancelled) return;
      imageRef.current = img;
      setImageLoaded(true);
    };
    img.onerror = () => {
      if (cancelled) return;
      // Retry once with the annotated frame, then give up (no request loop).
      if (!triedFallback && viewMode === "clean") {
        triedFallback = true;
        img.src = mediaUrl(`${CAMERA_BASE}/stream/${selectedCamId}/frame?t=${Date.now()}`);
        return;
      }
      setFrameError(true);
    };
    const rawParam = viewMode === "clean" ? "&raw=true" : "";
    img.src = mediaUrl(`${CAMERA_BASE}/stream/${selectedCamId}/frame?t=${snapshotKey}${rawParam}`);
    return () => {
      cancelled = true;
      img.onload = null;
      img.onerror = null;
    };
  }, [selectedCamId, viewMode, snapshotKey]);

  // Load the published configuration only when the camera changes.
  useEffect(() => {
    if (selectedCamId) loadCameraConfigurations(selectedCamId);
    setSelectedEntity(null);
  }, [selectedCamId]);

  const refreshVersions = async (camId) => {
    try {
      setVersions(await getCameraConfigs(camId));
    } catch (e) {
      console.error("Failed to load configuration history", e);
    }
  };

  const loadCameraConfigurations = async (camId) => {
    try {
      const confs = await getCameraConfigs(camId);
      setVersions(confs);
      captureBaselineRef.current = true;
      if (confs.length > 0) {
        const published = confs.find(c => c.status === "Published") || confs[0];
        setConfigName(published.name);
        setChangeReason(published.change_reason || "Calibrated directional gates and booth exclusion");
        setConfidence(published.confidence_threshold);
        setIouThreshold(published.iou_threshold);
        setDedupSeconds(published.deduplication_seconds);
        setEnabledClasses(loadEnabledClasses(published));

        try {
          setRegions(JSON.parse(published.regions_json || "[]").map(toEightPointZone));
          setCountingLines(JSON.parse(published.counting_lines_json || "[]").map(toRegionGate));
          setCountingRules(JSON.parse(published.counting_rules_json || "[]"));
        } catch (e) {
          console.error("Config JSON parse error", e);
        }
      } else {
        setRegions([]);
        setCountingLines([]);
        setCountingRules([]);
      }
    } catch (e) {
      console.error("Failed to load configs", e);
      setStatusMessage(`Error loading configuration: ${e.message}`);
    }
  };

  const handleSelectCamera = (camId) => {
    if (camId === selectedCamId) return;
    if (isDirty && !window.confirm("You have unsaved changes on this camera. Discard them and switch cameras?")) return;
    setSelectedCamId(camId);
  };

  // Success messages dismiss themselves; errors stay until closed.
  useEffect(() => {
    if (!statusMessage || statusMessage.toLowerCase().startsWith("error")) return undefined;
    const timer = window.setTimeout(() => setStatusMessage(null), 4500);
    return () => window.clearTimeout(timer);
  }, [statusMessage]);

  // -------------------------------------------------------------
  // 1-CLICK SMART PRESETS (USER-FRIENDLY ZERO-EFFORT CALIBRATION)
  // -------------------------------------------------------------
  const applyPresetEntryGate = () => {
    // 1-Click: Sets up entrance detection area and inbound counting gate across lane
    const entryZone = {
      id: `reg_${Date.now()}_roi`,
      name: "Entrance Gateway Zone",
      type: "polygon",
      role: "entrance",
      points: [
        { x: 0.24, y: 0.35 },
        { x: 0.76, y: 0.35 },
        { x: 0.78, y: 0.85 },
        { x: 0.22, y: 0.85 }
      ]
    };

    const gateLine = {
      id: `line_${Date.now()}_gate`,
      name: "Gate 1 (Inbound Entry)",
      direction_mode: "Forward",
      p1: { x: 0.24, y: 0.60 },
      p2: { x: 0.76, y: 0.60 },
      enabled_directions: ["Forward"]
    };

    const rule = {
      id: `R001`,
      line_id: gateLine.id,
      direction: "Forward",
      action: "Increment Inbound Count",
      vehicle_classes: enabledClasses
    };

    setRegions([toEightPointZone(entryZone)]);
    setCountingLines([toRegionGate(gateLine)]);
    setCountingRules([rule]);
    setSelectedEntity({ type: "line", id: gateLine.id });
    setActiveTool("select");
    setStatusMessage("Applied 1-Click Auto Preset: Full Entry Gate configured!");
  };

  const applyPresetDualGates = () => {
    // 1-Click: Sets up Left Lane (Entry) and Right Lane (Exit) with center barrier
    const fullZone = {
      id: `reg_${Date.now()}_dual_roi`,
      name: "Dual Lane Gateway Area",
      type: "polygon",
      role: "entrance",
      points: [
        { x: 0.22, y: 0.32 },
        { x: 0.78, y: 0.32 },
        { x: 0.80, y: 0.88 },
        { x: 0.20, y: 0.88 }
      ]
    };

    const inLine = {
      id: `line_${Date.now()}_in`,
      name: "Lane 1: Entry Gate (Inbound)",
      direction_mode: "Forward",
      p1: { x: 0.24, y: 0.60 },
      p2: { x: 0.48, y: 0.60 },
      enabled_directions: ["Forward"]
    };

    const outLine = {
      id: `line_${Date.now() + 1}_out`,
      name: "Lane 2: Exit Gate (Outbound)",
      direction_mode: "Backward",
      p1: { x: 0.52, y: 0.60 },
      p2: { x: 0.76, y: 0.60 },
      enabled_directions: ["Backward"]
    };

    const rules = [
      {
        id: `R001`,
        line_id: inLine.id,
        direction: "Forward",
        action: "Increment Inbound Count",
        vehicle_classes: enabledClasses
      },
      {
        id: `R002`,
        line_id: outLine.id,
        direction: "Backward",
        action: "Increment Outbound Count",
        vehicle_classes: enabledClasses
      }
    ];

    setRegions([toEightPointZone(fullZone)]);
    setCountingLines([toRegionGate(inLine), toRegionGate(outLine)]);
    setCountingRules(rules);
    setSelectedEntity({ type: "line", id: inLine.id });
    setActiveTool("select");
    setStatusMessage("Applied 1-Click Preset: Dual Entry & Exit Gates configured!");
  };

  const applyPresetBoothExclusion = () => {
    // 1-Click: Adds a neat exclusion box in the center security kiosk
    const kiosk = {
      id: `reg_${Date.now()}_kiosk`,
      name: "Security Kiosk Exclusion",
      type: "exclusion",
      role: "exclusion",
      points: [
        { x: 0.44, y: 0.50 },
        { x: 0.56, y: 0.50 },
        { x: 0.56, y: 0.65 },
        { x: 0.44, y: 0.65 }
      ]
    };
    setRegions(prev => [...prev.filter(r => r.name !== kiosk.name), kiosk]);
    setSelectedEntity({ type: "region", id: kiosk.id });
    setActiveTool("select");
    setStatusMessage("Added Security Kiosk Exclusion Zone!");
  };

  // -------------------------------------------------------------
  // FRIENDLY SHAPE CREATION (INSTANT ADD BUTTONS)
  // -------------------------------------------------------------
  const handleAddGateLine = (kind) => {
    const negation = kind === "negation";
    const id = `line_${Date.now()}`;
    const name = negation
      ? `Negation Gate ${countingLines.filter(isNegationGate).length + 1}`
      : `Gate ${countingLines.filter(l => !isNegationGate(l)).length + 1}`;
    const newLine = {
      id,
      name,
      gate_type: negation ? "negation" : "count",
      // A negation gate usually sits on the way back out, so it starts facing the other way.
      direction_mode: negation ? "Backward" : "Forward",
      p1: { x: 0.28, y: 0.55 + (countingLines.length * 0.05) % 0.25 },
      p2: { x: 0.72, y: 0.55 + (countingLines.length * 0.05) % 0.25 },
      enabled_directions: negation ? ["Backward", "Down"] : ["Forward", "Backward"]
    };
    const newRule = {
      id: `R00${countingRules.length + 1}`,
      line_id: newLine.id,
      direction: negation ? "Backward" : "Forward",
      action: negation ? "Cancel Vehicle Count" : "Increment Inbound Count",
      vehicle_classes: enabledClasses
    };
    setCountingLines(prev => [...prev, toRegionGate(newLine)]);
    setCountingRules(prev => [...prev, newRule]);
    setSelectedEntity({ type: "line", id });
    setActiveTool("select");
    setStatusMessage(negation
      ? `Added "${name}". Vehicles crossing it in the arrow's direction take one off the count.`
      : `Added "${name}". Vehicles in it moving in the arrow's direction are counted. Drag its 8 handles to fit the lane; drag the pink handle to change the direction.`);
  };

  const setGateType = (lineId, gateType) => {
    setCountingLines(prev => prev.map(l => l.id === lineId ? { ...l, gate_type: gateType } : l));
  };

  const handleAddDetectionZone = () => {
    const id = `reg_${Date.now()}`;
    const name = `Detection Zone ${regions.filter(r => r.type !== "exclusion").length + 1}`;
    const newZone = {
      id,
      name,
      type: "polygon",
      role: "entrance",
      points: [
        { x: 0.25, y: 0.35 },
        { x: 0.75, y: 0.35 },
        { x: 0.75, y: 0.80 },
        { x: 0.25, y: 0.80 }
      ]
    };
    setRegions(prev => [...prev, toEightPointZone(newZone)]);
    setSelectedEntity({ type: "region", id });
    setActiveTool("select");
    setStatusMessage(`Added "${name}". Drag any of the 8 handles to fit your driveway.`);
  };

  const handleAddExclusionArea = () => {
    const id = `reg_${Date.now()}_ex`;
    const name = `Ignore Area ${regions.filter(r => r.type === "exclusion").length + 1}`;
    const newEx = {
      id,
      name,
      type: "exclusion",
      role: "exclusion",
      points: [
        { x: 0.40, y: 0.48 },
        { x: 0.60, y: 0.48 },
        { x: 0.60, y: 0.62 },
        { x: 0.40, y: 0.62 }
      ]
    };
    setRegions(prev => [...prev, newEx]);
    setSelectedEntity({ type: "region", id });
    setActiveTool("select");
    setStatusMessage(`Added "${name}". Movements in this area will be ignored by AI.`);
  };

  // Change Gate Direction (Up, Down, Left, Right, Both)
  const handleToggleGateDirection = (lineId, newDir) => {
    let enabledDirs = [];
    let actionLabel = "";
    let ruleDir = "";
    const line = countingLines.find(item => item.id === lineId);

    if (newDir === "Both" || newDir === "Any") {
      enabledDirs = ["Forward", "Backward", "Up", "Down"];
      actionLabel = "Count Both Directions";
      ruleDir = "Both";
    } else {
      const vectors = { Up: [0, -1], Down: [0, 1], Left: [-1, 0], Right: [1, 0] };
      const vector = vectors[newDir];
      let geometricDirection = newDir;
      if (line && vector) {
        const dx = line.p2.x - line.p1.x;
        const dy = line.p2.y - line.p1.y;
        const length = Math.hypot(dx, dy) || 1;
        const tangentX = dx / length;
        const tangentY = dy / length;
        const normalX = -tangentY;
        const normalY = tangentX;
        const dotNormal = vector[0] * normalX + vector[1] * normalY;
        const dotTangent = vector[0] * tangentX + vector[1] * tangentY;
        if (Math.abs(dotNormal) >= Math.abs(dotTangent)) {
          geometricDirection = dotNormal > 0 ? "Forward" : "Backward";
        } else {
          geometricDirection = dotTangent > 0 ? "Right" : "Left";
        }
      }
      ruleDir = geometricDirection;
      enabledDirs = geometricDirection === "Forward" ? ["Forward", "Up"]
        : geometricDirection === "Backward" ? ["Backward", "Down"]
          : [geometricDirection];
      actionLabel = `Count ${newDir}`;
    }

    setCountingLines(prev => prev.map(l => {
      if (l.id === lineId) {
        return {
          ...l,
          direction_mode: newDir,
          direction_angle: null,
          enabled_directions: enabledDirs
        };
      }
      return l;
    }));

    setCountingRules(prev => prev.map(r => {
      if (r.line_id === lineId) {
        return {
          ...r,
          direction: ruleDir,
          action: actionLabel
        };
      }
      return r;
    }));
  };

  // -------------------------------------------------------------
  // CANVAS RENDERING & INTERACTIVE DRAG/DROP
  // -------------------------------------------------------------
  // While dragging, the moving geometry lives in a ref and is painted straight
  // onto the canvas; React state is committed once when the drag ends.
  // Re-rendering this whole view on every pointer move is what made dragging lag.
  const dragRef = useRef(null);
  const liveGeomRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [canvasPixelRatio, setCanvasPixelRatio] = useState(1);

  // Match the canvas backing store to its on-screen size so lines stay crisp.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return undefined;
    const update = () => {
      const rect = canvas.getBoundingClientRect();
      const shown = Math.min(rect.width / CANVAS_W, rect.height / CANVAS_H) || 1;
      const ratio = Math.min(3, Math.max(1, shown * (window.devicePixelRatio || 1)));
      setCanvasPixelRatio(prev => (Math.abs(prev - ratio) > 0.05 ? ratio : prev));
    };
    const observer = new ResizeObserver(update);
    observer.observe(canvas);
    update();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    redrawCanvas(dragRef.current ? liveGeomRef.current : undefined);
  }, [
    imageLoaded,
    regions,
    countingLines,
    currentPolygonPoints,
    currentLinePoints,
    selectedEntity,
    activeTool,
    viewMode,
    isLight,
    canvasPixelRatio
  ]);

  const redrawCanvas = (geometry) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const drawRegions = geometry ? geometry.regions : regions;
    const drawLines = geometry ? geometry.countingLines : countingLines;
    const ratio = canvasPixelRatio;
    const pixelW = Math.round(CANVAS_W * ratio);
    const pixelH = Math.round(CANVAS_H * ratio);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const width = CANVAS_W;
    const height = CANVAS_H;

    ctx.clearRect(0, 0, width, height);

    // 1. Draw video background
    if (imageLoaded && imageRef.current.complete) {
      ctx.drawImage(imageRef.current, 0, 0, width, height);
    } else {
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, width, height);
    }

    // 2. Draw Regions (Polygons & Exclusions)
    drawRegions.forEach((reg) => {
      const isSelected = selectedEntity?.type === "region" && selectedEntity?.id === reg.id;
      const pts = reg.points;
      if (pts.length < 3) return;

      ctx.beginPath();
      ctx.moveTo(pts[0].x * width, pts[0].y * height);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x * width, pts[i].y * height);
      }
      ctx.closePath();

      if (reg.type === "exclusion") {
        ctx.fillStyle = isSelected ? "rgba(244, 63, 94, 0.32)" : "rgba(244, 63, 94, 0.18)";
        ctx.fill();
        ctx.strokeStyle = isSelected ? "#ffffff" : "#f43f5e";
        ctx.lineWidth = isSelected ? 3 : 2;
        ctx.setLineDash(isSelected ? [] : [6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = isSelected ? "rgba(60, 183, 121, 0.30)" : "rgba(60, 183, 121, 0.16)";
        ctx.fill();
        ctx.strokeStyle = isSelected ? "#ffffff" : "#3cb779";
        ctx.lineWidth = isSelected ? 3.5 : 2.5;
        ctx.stroke();
      }

      // Draw vertices / interactive corner handles
      pts.forEach((p) => {
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, isSelected ? 12 : 10, 0, 2 * Math.PI);
        ctx.fillStyle = reg.type === "exclusion" ? "#f43f5e" : "#3cb779";
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.5;
        ctx.stroke();
      });

      // Label with styled rounded pill badge
      const labelX = pts[0].x * width + 8;
      const labelY = Math.max(24, pts[0].y * height - 10);
      const labelText = reg.name;

      ctx.font = "bold 11px 'Plus Jakarta Sans', sans-serif";
      const textWidth = ctx.measureText(labelText).width;

      ctx.fillStyle = reg.type === "exclusion" ? "rgba(190, 18, 60, 0.90)" : "rgba(6, 95, 70, 0.90)";
      ctx.beginPath();
      ctx.roundRect(labelX - 6, labelY - 14, textWidth + 14, 20, 6);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.fillText(labelText, labelX, labelY);
    });

    // 3. Draw Counting Lines
    drawLines.forEach((line) => {
      const isSelected = selectedEntity?.type === "line" && selectedEntity?.id === line.id;
      const negation = isNegationGate(line);
      const gateColor = negation ? "#ef4444" : "#f59e0b";
      const p1x = line.p1.x * width;
      const p1y = line.p1.y * height;
      const p2x = line.p2.x * width;
      const p2y = line.p2.y * height;
      const midX = (p1x + p2x) / 2;
      const midY = (p1y + p2y) / 2;
      const dx = p2x - p1x;
      const dy = p2y - p1y;
      const len = Math.hypot(dx, dy);
      const regionGate = isRegionGate(line);

      // Crossing region: shaded band (dashed red for a negation gate).
      if (regionGate) {
        const pts = line.points;
        ctx.beginPath();
        ctx.moveTo(pts[0].x * width, pts[0].y * height);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * width, pts[i].y * height);
        ctx.closePath();
        ctx.fillStyle = negation
          ? (isSelected ? "rgba(239, 68, 68, 0.30)" : "rgba(239, 68, 68, 0.18)")
          : (isSelected ? "rgba(245, 158, 11, 0.32)" : "rgba(245, 158, 11, 0.18)");
        ctx.fill();
        ctx.strokeStyle = isSelected ? "#ffffff" : gateColor;
        ctx.lineWidth = isSelected ? 3.5 : 2.5;
        if (negation) ctx.setLineDash([12, 6]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (len > 0) {
        const coverageDirections = getGateCoverageDirections(line, width, height);

        // Show the selected 180-degree movement range as a semicircle centered
        // on the gate. The short radius keeps the overlay readable on any gate.
        const coverageRadius = getGateCoverageRadius(len);
        coverageDirections.forEach(([dirX, dirY]) => {
          const angle = Math.atan2(dirY, dirX);
          const startAngle = angle - Math.PI / 2;
          const endAngle = angle + Math.PI / 2;
          ctx.beginPath();
          ctx.moveTo(midX, midY);
          ctx.arc(
            midX,
            midY,
            coverageRadius,
            startAngle,
            endAngle
          );
          ctx.closePath();
          ctx.fillStyle = negation ? "rgba(239, 68, 68, 0.18)" : "rgba(16, 185, 129, 0.18)";
          ctx.fill();
          ctx.strokeStyle = negation ? "rgba(248, 113, 113, 0.95)" : "rgba(52, 211, 153, 0.95)";
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.fillStyle = "#d1fae5";
          ctx.font = "bold 10px 'Plus Jakarta Sans', sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(
            "180°",
            midX + dirX * (coverageRadius * 0.78),
            midY + dirY * (coverageRadius * 0.78) + 4
          );
          ctx.textAlign = "start";

          // Rotation handles are only shown (and grabbable) on the selected gate.
          if (!isSelected) return;

          // Arc-end control points let the operator rotate the range from either side.
          [startAngle, endAngle].forEach(endpointAngle => {
            ctx.beginPath();
            ctx.arc(
              midX + Math.cos(endpointAngle) * coverageRadius,
              midY + Math.sin(endpointAngle) * coverageRadius,
              7,
              0,
              2 * Math.PI
            );
            ctx.fillStyle = "#fb7185";
            ctx.fill();
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 2;
            ctx.stroke();
          });

          // Draggable direction handle: moving this point rotates the 180° range.
          ctx.beginPath();
          ctx.arc(
            midX + dirX * coverageRadius,
            midY + dirY * coverageRadius,
            8,
            0,
            2 * Math.PI
          );
          ctx.fillStyle = "#f0abfc";
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2;
          ctx.stroke();
        });
      }

      // Glow outline if selected
      if (isSelected && !regionGate) {
        ctx.beginPath();
        ctx.moveTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.6)";
        ctx.lineWidth = 8;
        ctx.stroke();
      }

      if (regionGate) {
        // Region handles (corners + edge midpoints) reshape the crossing region.
        line.points.forEach(p => {
          ctx.beginPath();
          ctx.arc(p.x * width, p.y * height, isSelected ? 10 : 8, 0, 2 * Math.PI);
          ctx.fillStyle = gateColor;
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2.5;
          ctx.stroke();
        });
      } else {
        // Main Gate Line
        ctx.beginPath();
        ctx.moveTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
        ctx.strokeStyle = gateColor;
        ctx.lineWidth = 4;
        if (negation) ctx.setLineDash([12, 6]);
        ctx.stroke();
        ctx.setLineDash([]);

        // End points (Interactive Drag Handles)
        [line.p1, line.p2].forEach((p, idx) => {
          ctx.beginPath();
          ctx.arc(p.x * width, p.y * height, isSelected ? 13 : 11, 0, 2 * Math.PI);
          ctx.fillStyle = idx === 0 ? "#10b981" : gateColor;
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2.5;
          ctx.stroke();
        });
      }

      // Midpoint / Direction Arrow Indicator
      // Midpoint grab handle
      ctx.beginPath();
      ctx.arc(midX, midY, 9, 0, 2 * Math.PI);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = gateColor;
      ctx.lineWidth = 2;
      ctx.stroke();

      if (len > 0) {
        // The arrow follows the gate's real counting direction (the same
        // vector the backend uses), so "Forward" on a left-to-right gate is
        // shown pointing down instead of being mislabelled as Up.
        const description = describeGateDirection(line);
        const isBothWays = description.key === "Both";
        const [arrDirX, arrDirY] = getGateCoverageDirections(line, width, height)[0];
        const dirLabel = description.key === "Custom"
          ? `ANGLE ${description.label}`
          : `${DIRECTION_GLYPHS[description.key] || ""} ${description.label.toUpperCase()}`;

        const arrowLen = 38;
        const arrX = midX + arrDirX * arrowLen;
        const arrY = midY + arrDirY * arrowLen;

        ctx.beginPath();
        ctx.moveTo(midX, midY);
        ctx.lineTo(arrX, arrY);
        ctx.strokeStyle = negation ? "#f87171" : "#10b981";
        ctx.lineWidth = 3;
        ctx.stroke();

        // Arrow head
        const headlen = 11;
        const angle = Math.atan2(arrY - midY, arrX - midX);
        ctx.beginPath();
        ctx.moveTo(arrX, arrY);
        ctx.lineTo(arrX - headlen * Math.cos(angle - Math.PI / 6), arrY - headlen * Math.sin(angle - Math.PI / 6));
        ctx.moveTo(arrX, arrY);
        ctx.lineTo(arrX - headlen * Math.cos(angle + Math.PI / 6), arrY - headlen * Math.sin(angle + Math.PI / 6));
        ctx.stroke();

        // If Both, also draw opposite arrow
        if (isBothWays) {
          const oppX = midX - arrDirX * arrowLen;
          const oppY = midY - arrDirY * arrowLen;
          ctx.beginPath();
          ctx.moveTo(midX, midY);
          ctx.lineTo(oppX, oppY);
          ctx.stroke();

          const oppAngle = Math.atan2(oppY - midY, oppX - midX);
          ctx.beginPath();
          ctx.moveTo(oppX, oppY);
          ctx.lineTo(oppX - headlen * Math.cos(oppAngle - Math.PI / 6), oppY - headlen * Math.sin(oppAngle - Math.PI / 6));
          ctx.moveTo(oppX, oppY);
          ctx.lineTo(oppX - headlen * Math.cos(oppAngle + Math.PI / 6), oppY - headlen * Math.sin(oppAngle + Math.PI / 6));
          ctx.stroke();
        }

        // Direction Pill Label
        ctx.font = "bold 10px 'Plus Jakarta Sans', sans-serif";
        const badgeW = ctx.measureText(dirLabel).width + 14;

        ctx.fillStyle = negation ? "rgba(127, 29, 29, 0.95)" : "rgba(6, 95, 70, 0.95)";
        ctx.beginPath();
        ctx.roundRect(arrX + 6, arrY - 10, badgeW, 18, 6);
        ctx.fill();
        ctx.strokeStyle = negation ? "#f87171" : "#3cb779";
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = "#ffffff";
        ctx.fillText(dirLabel, arrX + 13, arrY + 3);
      }

      // Gate Line Name Badge
      ctx.font = "bold 11px 'Plus Jakarta Sans', sans-serif";
      const nameText = negation ? `−1  ${line.name}` : line.name;
      const nameW = ctx.measureText(nameText).width + 14;
      const nameX = regionGate ? line.points[0].x * width : p1x;
      const nameY = regionGate ? line.points[0].y * height : p1y;

      ctx.fillStyle = "rgba(15, 23, 42, 0.90)";
      ctx.beginPath();
      ctx.roundRect(nameX + 8, nameY - 24, nameW, 20, 6);
      ctx.fill();
      ctx.strokeStyle = negation ? "rgba(239, 68, 68, 0.7)" : "rgba(245, 158, 11, 0.6)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = negation ? "#fca5a5" : "#facc15";
      ctx.fillText(nameText, nameX + 15, nameY - 10);
    });

    // 4. Draw polygon currently in progress (if freehand drawing)
    if (currentPolygonPoints.length > 0) {
      ctx.beginPath();
      ctx.moveTo(currentPolygonPoints[0].x * width, currentPolygonPoints[0].y * height);
      for (let i = 1; i < currentPolygonPoints.length; i++) {
        ctx.lineTo(currentPolygonPoints[i].x * width, currentPolygonPoints[i].y * height);
      }
      ctx.strokeStyle = activeTool === "exclusion" ? "#f43f5e" : "#3cb779";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      currentPolygonPoints.forEach((p, idx) => {
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, idx === 0 ? 8 : 5, 0, 2 * Math.PI);
        ctx.fillStyle = idx === 0 ? "#facc15" : "#ffffff";
        ctx.fill();
        ctx.strokeStyle = "#000000";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      });
    }

    // 5. Draw line currently in progress
    if (currentLinePoints.length === 1) {
      const p = currentLinePoints[0];
      ctx.beginPath();
      ctx.arc(p.x * width, p.y * height, 8, 0, 2 * Math.PI);
      ctx.fillStyle = "#f59e0b";
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  };

  // -------------------------------------------------------------
  // MOUSE EVENT HANDLERS (SELECTION, DRAG, & HANDLE MOVING)
  // -------------------------------------------------------------
  // Maps a pointer event to normalized (0..1) image coordinates. The canvas is
  // styled with `object-contain`, so the bitmap can be letterboxed inside the
  // element box; we must map against the drawn content, not the element rect.
  // `scale` = CSS pixels per canvas pixel (used to keep hit zones a constant
  // on-screen size regardless of how large the canvas is displayed).
  const getCanvasCoords = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0, scale: 1 };
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / CANVAS_W, rect.height / CANVAS_H) || 1;
    const drawW = CANVAS_W * scale;
    const drawH = CANVAS_H * scale;
    const offX = rect.left + (rect.width - drawW) / 2;
    const offY = rect.top + (rect.height - drawH) / 2;
    const x = (e.clientX - offX) / drawW;
    const y = (e.clientY - offY) / drawH;
    return {
      x: Math.max(0, Math.min(1, x)),
      y: Math.max(0, Math.min(1, y)),
      scale
    };
  };

  // On-screen hit tolerances (CSS px) — constant regardless of canvas display size.
  const HANDLE_HIT_CSS_PX = 16;
  const LINE_HIT_CSS_PX = 12;

  // Finds the best draggable target under the pointer. Handles (gate ends,
  // rotation dots, zone corners) win by *nearest distance*, so overlapping
  // handles no longer steal each other's grabs. Gate bodies and zone interiors
  // are only used when no handle is close enough.
  const hitTest = (x, y, scale) => {
    const W = CANVAS_W;
    const H = CANVAS_H;
    const px = x * W;
    const py = y * H;
    const handleTol = HANDLE_HIT_CSS_PX / scale;
    const lineTol = LINE_HIT_CSS_PX / scale;
    const isSel = (type, id) => selectedEntity?.type === type && selectedEntity?.id === id;

    // Distance (canvas px) from the pointer to a gate: 0 inside a crossing region,
    // otherwise to its line segment.
    const distToGate = (line) => {
      if (isRegionGate(line)) return pointInPolygon(x, y, line.points) ? 0 : Infinity;
      const ax = line.p1.x * W, ay = line.p1.y * H;
      const dx = line.p2.x * W - ax, dy = line.p2.y * H - ay;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
      return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    };

    let best = null;
    const considerHandle = (hx, hy, drawnRadius, entity, drag) => {
      const dist = Math.hypot(hx - px, hy - py);
      if (dist > Math.max(handleTol, drawnRadius + 4)) return;
      // Slight preference for the currently selected shape when handles overlap.
      const score = dist - (isSel(entity.type, entity.id) ? 6 : 0);
      // Remember where inside the handle it was grabbed so it doesn't jump
      // to centre itself under the pointer on the first move.
      const grab = { grabDx: hx / W - x, grabDy: hy / H - y };
      if (!best || score < best.score) best = { score, entity, drag: { ...drag, ...grab } };
    };
    const moveLineDrag = (line) => ({
      type: "line", id: line.id, isCenter: true, startX: x, startY: y,
      origP1: { ...line.p1 }, origP2: { ...line.p2 },
      origPoints: isRegionGate(line) ? line.points.map(point => ({ ...point })) : null
    });

    // 1. Point handles
    for (const line of countingLines) {
      const entity = { type: "line", id: line.id };
      const selected = isSel("line", line.id);
      const r = selected ? 13 : 11;
      if (isRegionGate(line)) {
        line.points.forEach((pt, i) => {
          considerHandle(pt.x * W, pt.y * H, selected ? 10 : 8, entity, { type: "gatePoint", id: line.id, pointIndex: i });
        });
      } else {
        considerHandle(line.p1.x * W, line.p1.y * H, r, entity, { type: "line", id: line.id, pointKey: "p1" });
        considerHandle(line.p2.x * W, line.p2.y * H, r, entity, { type: "line", id: line.id, pointKey: "p2" });
      }

      const gateLength = Math.hypot((line.p2.x - line.p1.x) * W, (line.p2.y - line.p1.y) * H);
      if (gateLength > 0) {
        const midX = ((line.p1.x + line.p2.x) / 2) * W;
        const midY = ((line.p1.y + line.p2.y) / 2) * H;
        // White centre dot moves the whole gate.
        considerHandle(midX, midY, 9, entity, moveLineDrag(line));

        // Rotation handles exist only on the selected gate, so grabbing an
        // unselected gate always moves it instead of spinning its direction.
        if (!selected) continue;
        const radius = getGateCoverageRadius(gateLength);
        // (Inside a crossing region the nearest handle simply wins.)
        const onGateBody = !isRegionGate(line) && distToGate(line) <= Math.max(lineTol, 8);
        for (const [dirX, dirY] of getGateCoverageDirections(line, W, H)) {
          const directionAngle = Math.atan2(dirY, dirX);
          considerHandle(midX + dirX * radius, midY + dirY * radius, 8, entity,
            { type: "angle", id: line.id });
          // Arc-end dots often sit right on the gate line; when the pointer is
          // on the line, moving the gate wins over rotating it.
          if (onGateBody) continue;
          considerHandle(
            midX + Math.cos(directionAngle - Math.PI / 2) * radius,
            midY + Math.sin(directionAngle - Math.PI / 2) * radius,
            7, entity, { type: "angleEndpoint", id: line.id, angleOffset: Math.PI / 2 });
          considerHandle(
            midX + Math.cos(directionAngle + Math.PI / 2) * radius,
            midY + Math.sin(directionAngle + Math.PI / 2) * radius,
            7, entity, { type: "angleEndpoint", id: line.id, angleOffset: -Math.PI / 2 });
        }
      }
    }
    for (const reg of regions) {
      const entity = { type: "region", id: reg.id };
      const r = isSel("region", reg.id) ? 12 : 10;
      reg.points.forEach((pt, i) => {
        considerHandle(pt.x * W, pt.y * H, r, entity, { type: "region", id: reg.id, pointIndex: i });
      });
    }
    if (best) return best;

    // 2. Gate body — drag the whole gate from anywhere along its length.
    let bestLine = null;
    for (const line of countingLines) {
      const dist = distToGate(line);
      if (dist <= Math.max(lineTol, 8) && (!bestLine || dist < bestLine.dist)) {
        bestLine = { dist, line };
      }
    }
    if (bestLine) {
      const { line } = bestLine;
      return { entity: { type: "line", id: line.id }, drag: moveLineDrag(line) };
    }

    // 3. Zone interior — move the whole zone (top-most first).
    const insidePolygon = (points) => {
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i];
        const b = points[j];
        const crosses = (a.y > y) !== (b.y > y) &&
          x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x;
        if (crosses) inside = !inside;
      }
      return inside;
    };
    const reg = [...regions].reverse().find(r => r.points.length >= 3 && insidePolygon(r.points));
    if (reg) {
      return {
        entity: { type: "region", id: reg.id },
        drag: {
          type: "region", id: reg.id, isCenter: true, startX: x, startY: y,
          origPoints: reg.points.map(point => ({ ...point }))
        }
      };
    }
    return null;
  };

  const cursorForDrag = (drag) => {
    if (!drag) return "";
    if (drag.type === "angle" || drag.type === "angleEndpoint") return "alias";
    if (drag.isCenter) return "move";
    return "grab";
  };

  // Coalesce pointermove updates to one canvas repaint per animation frame.
  const pendingMoveRef = useRef(null);
  const moveRafRef = useRef(0);

  // Pure: returns the geometry with the active drag applied at pointer (x, y).
  const applyDragToGeometry = (geometry, drag, { x, y }) => {
    if (drag.type === "angle" || drag.type === "angleEndpoint") {
      return {
        ...geometry,
        countingLines: geometry.countingLines.map(line => {
          if (line.id !== drag.id) return line;
          const midX = (line.p1.x + line.p2.x) / 2;
          const midY = (line.p1.y + line.p2.y) / 2;
          const angleX = x - midX;
          const angleY = y - midY;
          if (Math.hypot(angleX * CANVAS_W, angleY * CANVAS_H) < 8) return line;
          const angleDegrees = (
            (Math.atan2(angleY, angleX) + (drag.angleOffset || 0)) * 180 / Math.PI + 360
          ) % 360;
          return {
            ...line,
            direction_mode: "Custom",
            direction_angle: angleDegrees,
            enabled_directions: ["Forward", "Backward", "Left", "Right"]
          };
        })
      };
    }
    if (drag.type === "line") {
      return {
        ...geometry,
        countingLines: geometry.countingLines.map(line => {
          if (line.id !== drag.id) return line;
          if (drag.isCenter) {
            const dx = x - drag.startX;
            const dy = y - drag.startY;
            const all = [drag.origP1, drag.origP2, ...(drag.origPoints || [])];
            const minX = Math.min(...all.map(p => p.x));
            const maxX = Math.max(...all.map(p => p.x));
            const minY = Math.min(...all.map(p => p.y));
            const maxY = Math.max(...all.map(p => p.y));
            // Clamp the move as a whole so the gate keeps its shape at the edges.
            const boundedDx = Math.max(-minX, Math.min(1 - maxX, dx));
            const boundedDy = Math.max(-minY, Math.min(1 - maxY, dy));
            const moved = {
              ...line,
              p1: { x: drag.origP1.x + boundedDx, y: drag.origP1.y + boundedDy },
              p2: { x: drag.origP2.x + boundedDx, y: drag.origP2.y + boundedDy }
            };
            if (drag.origPoints) {
              moved.points = drag.origPoints.map(p => ({ x: p.x + boundedDx, y: p.y + boundedDy }));
            }
            return moved;
          }
          return {
            ...line,
            [drag.pointKey]: {
              x: clamp01(x + (drag.grabDx || 0)),
              y: clamp01(y + (drag.grabDy || 0))
            }
          };
        })
      };
    }
    if (drag.type === "gatePoint") {
      return {
        ...geometry,
        countingLines: geometry.countingLines.map(line => {
          if (line.id !== drag.id) return line;
          const points = [...line.points];
          points[drag.pointIndex] = {
            x: clamp01(x + (drag.grabDx || 0)),
            y: clamp01(y + (drag.grabDy || 0))
          };
          return syncGateAxis({ ...line, points });
        })
      };
    }
    if (drag.type === "region") {
      return {
        ...geometry,
        regions: geometry.regions.map(reg => {
          if (reg.id !== drag.id) return reg;
          if (drag.isCenter) {
            const dx = x - drag.startX;
            const dy = y - drag.startY;
            const minX = Math.min(...drag.origPoints.map(point => point.x));
            const maxX = Math.max(...drag.origPoints.map(point => point.x));
            const minY = Math.min(...drag.origPoints.map(point => point.y));
            const maxY = Math.max(...drag.origPoints.map(point => point.y));
            const boundedDx = Math.max(-minX, Math.min(1 - maxX, dx));
            const boundedDy = Math.max(-minY, Math.min(1 - maxY, dy));
            return { ...reg, points: drag.origPoints.map(point => ({ x: point.x + boundedDx, y: point.y + boundedDy })) };
          }
          const newPts = [...reg.points];
          newPts[drag.pointIndex] = {
            x: clamp01(x + (drag.grabDx || 0)),
            y: clamp01(y + (drag.grabDy || 0))
          };
          return { ...reg, points: newPts };
        })
      };
    }
    return geometry;
  };

  const handleMouseDown = (e) => {
    if (activeTool !== "select") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    const { x, y, scale } = getCanvasCoords(e);
    const hit = hitTest(x, y, scale);
    if (hit) {
      dragRef.current = { ...hit.drag, pointerId: e.pointerId, moved: false };
      liveGeomRef.current = { regions, countingLines };
      e.currentTarget.setPointerCapture?.(e.pointerId);
      e.currentTarget.style.cursor = "grabbing";
      setSelectedEntity(hit.entity);
      setIsDragging(true);
      return;
    }

    // Selection without immediate drag
    let found = null;
    for (const line of countingLines) {
      const midX = (line.p1.x + line.p2.x) / 2;
      const midY = (line.p1.y + line.p2.y) / 2;
      if (Math.hypot(midX - x, midY - y) < 0.12) {
        found = { type: "line", id: line.id };
        break;
      }
    }
    if (!found) {
      for (const reg of regions) {
        if (reg.points.length > 0) {
          const centerX = reg.points.reduce((sum, p) => sum + p.x, 0) / reg.points.length;
          const centerY = reg.points.reduce((sum, p) => sum + p.y, 0) / reg.points.length;
          if (Math.hypot(centerX - x, centerY - y) < 0.16) {
            found = { type: "region", id: reg.id };
            break;
          }
        }
      }
    }
    setSelectedEntity(found);
  };

  const flushPendingMove = () => {
    const pending = pendingMoveRef.current;
    pendingMoveRef.current = null;
    const drag = dragRef.current;
    if (!pending || !drag || !liveGeomRef.current) return;
    liveGeomRef.current = applyDragToGeometry(liveGeomRef.current, drag, pending);
    drag.moved = true;
    redrawCanvas(liveGeomRef.current);
  };

  const handleMouseMove = (e) => {
    const coords = getCanvasCoords(e);

    if (!dragRef.current) {
      // Hover feedback: show what can be grabbed before the user clicks.
      if (activeTool === "select") {
        const hit = hitTest(coords.x, coords.y, coords.scale);
        e.currentTarget.style.cursor = cursorForDrag(hit?.drag);
      } else {
        e.currentTarget.style.cursor = "";
      }
      return;
    }

    pendingMoveRef.current = coords;
    if (!moveRafRef.current) {
      moveRafRef.current = requestAnimationFrame(() => {
        moveRafRef.current = 0;
        flushPendingMove();
      });
    }
  };

  const handleMouseUp = (e) => {
    // Flush the last queued move so the shape lands exactly where released.
    if (moveRafRef.current) {
      cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = 0;
    }
    flushPendingMove();

    const drag = dragRef.current;
    if (e?.currentTarget) {
      if (drag?.pointerId !== undefined) e.currentTarget.releasePointerCapture?.(drag.pointerId);
      e.currentTarget.style.cursor = "";
    }
    if (!drag) return;

    const live = liveGeomRef.current;
    dragRef.current = null;
    liveGeomRef.current = null;
    setIsDragging(false);
    if (!live || !drag.moved) return;

    // Commit the finished drag to React state in one update.
    setRegions(live.regions);
    setCountingLines(live.countingLines);
    if (drag.type === "angle" || drag.type === "angleEndpoint") {
      setCountingRules(prev => prev.map(rule => rule.line_id === drag.id
        ? { ...rule, direction: "Both", action: "Count custom 180-degree direction" }
        : rule));
    }
  };

  // Move the selected gate/zone by a small step (keyboard arrows).
  const nudgeSelected = (dx, dy) => {
    if (!selectedEntity) return;
    const shift = (points) => {
      const minX = Math.min(...points.map(p => p.x));
      const maxX = Math.max(...points.map(p => p.x));
      const minY = Math.min(...points.map(p => p.y));
      const maxY = Math.max(...points.map(p => p.y));
      const bx = Math.max(-minX, Math.min(1 - maxX, dx));
      const by = Math.max(-minY, Math.min(1 - maxY, dy));
      return points.map(p => ({ x: p.x + bx, y: p.y + by }));
    };
    if (selectedEntity.type === "line") {
      setCountingLines(prev => prev.map(line => {
        if (line.id !== selectedEntity.id) return line;
        if (isRegionGate(line)) {
          const moved = shift([line.p1, line.p2, ...line.points]);
          return { ...line, p1: moved[0], p2: moved[1], points: moved.slice(2) };
        }
        const [p1, p2] = shift([line.p1, line.p2]);
        return { ...line, p1, p2 };
      }));
    } else {
      setRegions(prev => prev.map(reg => reg.id === selectedEntity.id ? { ...reg, points: shift(reg.points) } : reg));
    }
  };

  // Keyboard: Delete removes, arrows nudge (Shift = bigger step), Esc cancels/deselects.
  useEffect(() => {
    const onKeyDown = (e) => {
      const target = e.target;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
      if (showHistoryModal || saveDialog) return;
      if (e.key === "Escape") {
        if (activeTool !== "select" || currentPolygonPoints.length || currentLinePoints.length) {
          setActiveTool("select");
          setCurrentPolygonPoints([]);
          setCurrentLinePoints([]);
        } else {
          setSelectedEntity(null);
        }
        setShowTemplates(false);
        return;
      }
      if (!selectedEntity || dragRef.current) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelected();
        return;
      }
      const step = e.shiftKey ? 0.01 : 0.002;
      const delta = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step]
      }[e.key];
      if (delta) {
        e.preventDefault();
        nudgeSelected(delta[0], delta[1]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // Click handler for creating freehand shapes (optional advanced mode)
  const handleCanvasClick = (e) => {
    if (activeTool === "select") return;
    const normPoint = getCanvasCoords(e);

    if (activeTool === "roi" || activeTool === "exclusion") {
      if (currentPolygonPoints.length >= 2) {
        const first = currentPolygonPoints[0];
        const dist = Math.hypot(first.x - normPoint.x, first.y - normPoint.y);
        if (dist < 0.05) {
          const newRegion = {
            id: `reg_${Date.now()}`,
            name: activeTool === "exclusion" ? `Ignore Area ${regions.length + 1}` : `Detection Zone ${regions.length + 1}`,
            type: activeTool === "exclusion" ? "exclusion" : "polygon",
            role: activeTool === "exclusion" ? "exclusion" : "entrance",
            points: currentPolygonPoints
          };
          setRegions(prev => [...prev, newRegion]);
          setCurrentPolygonPoints([]);
          setActiveTool("select");
          setSelectedEntity({ type: "region", id: newRegion.id });
          return;
        }
      }
      setCurrentPolygonPoints(prev => [...prev, normPoint]);
    } else if (activeTool === "line") {
      if (currentLinePoints.length === 0) {
        setCurrentLinePoints([normPoint]);
      } else {
        const newLine = {
          id: `line_${Date.now()}`,
          name: `Gate ${countingLines.length + 1}`,
          direction_mode: "Forward",
          p1: currentLinePoints[0],
          p2: normPoint,
          enabled_directions: ["Forward"]
        };
        const newRule = {
          id: `R00${countingRules.length + 1}`,
          line_id: newLine.id,
          direction: "Forward",
          action: "Increment Inbound Count",
          vehicle_classes: enabledClasses
        };
        setCountingLines(prev => [...prev, toRegionGate(newLine)]);
        setCountingRules(prev => [...prev, newRule]);
        setCurrentLinePoints([]);
        setActiveTool("select");
        setSelectedEntity({ type: "line", id: newLine.id });
      }
    }
  };

  const deleteSelected = () => {
    if (!selectedEntity) return;
    if (selectedEntity.type === "region") {
      setRegions(prev => prev.filter(r => r.id !== selectedEntity.id));
    } else if (selectedEntity.type === "line") {
      setCountingLines(prev => prev.filter(l => l.id !== selectedEntity.id));
      setCountingRules(prev => prev.filter(r => r.line_id !== selectedEntity.id));
    }
    setSelectedEntity(null);
  };

  const deleteEntityById = (type, id) => {
    if (type === "region") {
      setRegions(prev => prev.filter(r => r.id !== id));
    } else if (type === "line") {
      setCountingLines(prev => prev.filter(l => l.id !== id));
      setCountingRules(prev => prev.filter(r => r.line_id !== id));
    }
    if (selectedEntity?.id === id) {
      setSelectedEntity(null);
    }
  };

  // -------------------------------------------------------------
  // SAVE & PUBLISH WORKFLOWS
  // -------------------------------------------------------------
  const buildPayload = (status) => ({
    camera_id: selectedCamId,
    name: configName,
    change_reason: changeReason,
    confidence_threshold: confidence,
    iou_threshold: iouThreshold,
    tracking_max_age: 30,
    deduplication_seconds: dedupSeconds,
    enabled_classes: enabledClasses.join(","),
    regions_json: JSON.stringify(regions),
    counting_lines_json: JSON.stringify(countingLines),
    counting_rules_json: JSON.stringify(countingRules),
    status
  });

  const handleSaveDraft = async () => {
    setIsSaving(true);
    try {
      const created = await createConfigDraft(selectedCamId, buildPayload("Draft"));
      setSavedSignature(currentSignature);
      setSaveDialog(null);
      setStatusMessage(`Draft v${created.version} saved. The live camera keeps using the published setup.`);
      // Refresh only the history list: re-applying the published config here
      // would replace the draft the user is still editing.
      refreshVersions(selectedCamId);
    } catch (e) {
      console.error(e);
      setStatusMessage(`Error saving draft: ${e.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handlePublish = async () => {
    setIsSaving(true);
    try {
      const created = await createConfigDraft(selectedCamId, buildPayload("Published"));
      await publishConfig(created.id);
      setSavedSignature(currentSignature);
      setSaveDialog(null);
      confetti({ particleCount: 80, spread: 60, origin: { y: 0.7 } });
      setStatusMessage(`Configuration v${created.version} published to the live AI camera worker.`);
      refreshVersions(selectedCamId);
      if (onConfigPublished) onConfigPublished();
    } catch (e) {
      console.error(e);
      setStatusMessage(`Error publishing: ${e.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleRollback = async (versionId) => {
    if (isDirty && !window.confirm("Rolling back replaces your unsaved changes on the canvas. Continue?")) return;
    try {
      await rollbackConfig(versionId);
      setShowHistoryModal(false);
      setStatusMessage("Rolled back. The selected version is now live.");
      loadCameraConfigurations(selectedCamId);
    } catch (e) {
      console.error(e);
      setStatusMessage(`Error rolling back: ${e.message}`);
    }
  };

  const handleClearAll = () => {
    if ((regions.length || countingLines.length) &&
        !window.confirm("Remove every gate and zone from this camera's setup? (Nothing is saved until you publish.)")) return;
    setRegions([]);
    setCountingLines([]);
    setCountingRules([]);
    setSelectedEntity(null);
  };

  const setRegionType = (regionId, type) => {
    setRegions(prev => prev.map(region => region.id === regionId
      ? toEightPointZone({ ...region, type, role: type === "exclusion" ? "exclusion" : "entrance" })
      : region));
  };

  const selectedLine = selectedEntity?.type === "line"
    ? countingLines.find(line => line.id === selectedEntity.id)
    : null;
  const selectedRegion = selectedEntity?.type === "region"
    ? regions.find(region => region.id === selectedEntity.id)
    : null;
  const selectedItem = selectedLine || selectedRegion;
  const renameSelectedItem = name => {
    if (selectedLine) {
      setCountingLines(prev => prev.map(line => line.id === selectedLine.id ? { ...line, name } : line));
    } else if (selectedRegion) {
      setRegions(prev => prev.map(region => region.id === selectedRegion.id ? { ...region, name } : region));
    }
  };

  const selectedCamera = cameras.find(c => c.id === selectedCamId);
  const publishedVersion = versions.find(v => v.status === "Published");
  const detectionZoneCount = regions.filter(r => r.type !== "exclusion").length;
  const ignoreZoneCount = regions.length - detectionZoneCount;
  const isError = Boolean(statusMessage) && statusMessage.toLowerCase().startsWith("error");

  // Live checks of what is on the canvas right now (not of a saved version).
  const setupIssues = useMemo(() => {
    const issues = [];
    if (countingLines.length === 0) {
      issues.push({ text: "No counting gate yet, so nothing will be counted on this camera." });
    } else if (countingLines.every(isNegationGate)) {
      issues.push({ text: "Only negation gates are set up. They can only take counts back, so add a counting gate too." });
    }
    for (const line of countingLines) {
      const entity = { type: "line", id: line.id };
      const length = Math.hypot((line.p2.x - line.p1.x) * CANVAS_W, (line.p2.y - line.p1.y) * CANVAS_H);
      if (length < 40) {
        issues.push({ text: `"${line.name}" is very narrow, so vehicles can pass beside it.`, entity });
      }
      const midX = (line.p1.x + line.p2.x) / 2;
      const midY = (line.p1.y + line.p2.y) / 2;
      const ignore = regions.find(r => r.type === "exclusion" && r.points.length >= 3 && pointInPolygon(midX, midY, r.points));
      if (ignore) {
        issues.push({ text: `"${line.name}" sits inside ignore area "${ignore.name}", so its crossings are dropped.`, entity });
      }
    }
    if (enabledClasses.length === 0) {
      issues.push({ text: "No vehicle types are selected in Detection settings." });
    }
    return issues;
  }, [regions, countingLines, enabledClasses]);

  const TEMPLATES = [
    { key: "entry", title: "Single entry gate", description: "One inbound gate across the lane inside a detection zone.", replaces: true, apply: applyPresetEntryGate },
    { key: "dual", title: "Dual in / out gates", description: "Inbound and outbound gates side by side.", replaces: true, apply: applyPresetDualGates },
    { key: "booth", title: "Guard booth exclusion", description: "Adds an ignore area over a central kiosk.", replaces: false, apply: applyPresetBoothExclusion }
  ];
  const applyTemplate = (template) => {
    setShowTemplates(false);
    if (template.replaces && (regions.length || countingLines.length) &&
        !window.confirm(`"${template.title}" replaces the gates and zones currently on the canvas. Continue?`)) return;
    template.apply();
  };

  const ui = isLight ? {
    panel: "bg-white border-[#d8e8dc] text-slate-800 shadow-sm",
    heading: "text-slate-900",
    subtle: "text-slate-500",
    input: "border-slate-200 bg-slate-50 text-slate-800 focus:border-[#3cb779] focus:ring-2 focus:ring-emerald-500/20",
    segment: "bg-slate-100 border-slate-200",
    segActive: "bg-white text-slate-900 shadow-sm",
    segIdle: "text-slate-500 hover:text-slate-800",
    toolBtn: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
    secondaryBtn: "bg-white border-slate-200 text-slate-700 hover:bg-slate-50",
    choice: "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50",
    rowHover: "hover:bg-slate-50",
    rowActive: "bg-emerald-50 ring-1 ring-emerald-200",
    divider: "bg-slate-200",
    popover: "bg-white border-slate-200 text-slate-800",
    emptyBox: "border-slate-300 text-slate-500",
    kbd: "bg-slate-100 border-slate-200 text-slate-600",
    warnBox: "bg-amber-50 border-amber-200 text-amber-800"
  } : {
    panel: "bg-slate-900/70 border-slate-800 text-slate-100",
    heading: "text-white",
    subtle: "text-slate-400",
    input: "border-slate-700 bg-slate-950/70 text-slate-100 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20",
    segment: "bg-slate-950/60 border-slate-800",
    segActive: "bg-slate-700 text-white shadow-sm",
    segIdle: "text-slate-400 hover:text-slate-200",
    toolBtn: "text-slate-300 hover:bg-slate-800 hover:text-white",
    secondaryBtn: "bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800",
    choice: "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800",
    rowHover: "hover:bg-slate-800/60",
    rowActive: "bg-emerald-500/10 ring-1 ring-emerald-500/40",
    divider: "bg-slate-700",
    popover: "bg-slate-900 border-slate-700 text-slate-100",
    emptyBox: "border-slate-700 text-slate-400",
    kbd: "bg-slate-800 border-slate-700 text-slate-300",
    warnBox: "bg-amber-500/10 border-amber-500/30 text-amber-200"
  };
  const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60";
  const btn = `inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;
  const primaryBtn = `${btn} px-3.5 py-1.5 bg-[#3cb779] hover:bg-[#32a76c] text-white shadow-sm`;
  const secondaryBtn = `${btn} px-3 py-1.5 border ${ui.secondaryBtn}`;
  const toolBtn = `${btn} px-2.5 py-1.5 ${ui.toolBtn}`;
  const fieldLabel = `mb-1 block text-[10px] font-semibold uppercase tracking-wide ${ui.subtle}`;
  const fieldInput = `w-full rounded-lg border px-3 py-2 text-xs focus:outline-none ${ui.input}`;

  const gateSummary = (line) => {
    const description = describeGateDirection(line);
    const verb = isNegationGate(line) ? "−1 for" : "Counts";
    if (description.key === "Both") return `${verb} both ways`;
    if (description.key === "Custom") return `${verb} custom angle ${description.label}`;
    return `${verb} ${DIRECTION_GLYPHS[description.key]} ${description.label}`;
  };
  const negationGateCount = countingLines.filter(isNegationGate).length;

  const canvasHint = isDragging
    ? "Release to drop it here."
    : activeTool !== "select"
      ? "Click points on the image to draw. Press Esc to cancel."
      : selectedItem
        ? "Drag to move · round handles reshape · arrow keys nudge (Shift = faster) · Del removes"
        : "Click a gate or zone to edit it, or add one from the toolbar.";

  const selectedDescription = selectedLine ? describeGateDirection(selectedLine) : null;

  return (
    <div className="flex flex-col gap-2.5 lg:h-full lg:min-h-0">
      {/* ------------------------------------------------------------- */}
      {/* HEADER: camera, live version, view mode, history, save/publish */}
      {/* ------------------------------------------------------------- */}
      <header className={`shrink-0 rounded-2xl border px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2.5 ${ui.panel}`}>
        <div className="flex items-center gap-3 min-w-0 mr-auto">
          <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
            <Layers className="w-5 h-5 text-[#3cb779]" />
          </div>
          <div className="min-w-0">
            <h2 className={`text-sm font-bold leading-tight ${ui.heading}`}>AI Calibration Studio</h2>
            <p className={`text-[11px] truncate ${ui.subtle}`}>
              {publishedVersion
                ? <>Live on camera: <span className="font-semibold text-[#3cb779]">v{publishedVersion.version}</span> · {publishedVersion.name}</>
                : "No published setup on this camera yet"}
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2">
          <Camera className={`w-4 h-4 shrink-0 ${ui.subtle}`} aria-hidden="true" />
          <span className="sr-only">Camera</span>
          <select
            value={selectedCamId || ""}
            onChange={e => handleSelectCamera(Number(e.target.value))}
            className={`max-w-[200px] xl:max-w-[260px] rounded-lg border px-2.5 py-1.5 text-xs font-semibold focus:outline-none ${ui.input}`}
          >
            {cameras.length === 0 && <option value="">{loading ? "Loading cameras…" : "No cameras"}</option>}
            {cameras.map(c => (
              <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
            ))}
          </select>
        </label>

        <div role="group" aria-label="Background frame" className={`flex items-center p-0.5 rounded-lg border ${ui.segment}`}>
          {[
            { key: "clean", label: "Clean frame", Icon: Eye, title: "Camera image without AI overlays (best for drawing)" },
            { key: "live", label: "AI preview", Icon: Video, title: "Camera image with the AI's current detections" }
          ].map(({ key, label, Icon, title }) => (
            <button
              key={key}
              type="button"
              title={title}
              aria-pressed={viewMode === key}
              onClick={() => setViewMode(key)}
              className={`${btn} px-2.5 py-1 rounded-md ${viewMode === key ? ui.segActive : ui.segIdle}`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>

        <button type="button" onClick={() => setShowHistoryModal(true)} className={secondaryBtn}>
          <History className="w-3.5 h-3.5" aria-hidden="true" />
          History <span className={ui.subtle}>({versions.length})</span>
        </button>

        <span className={`hidden md:block h-6 w-px ${ui.divider}`} aria-hidden="true" />

        <div className="flex items-center gap-2">
          {isDirty && (
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-500" role="status">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-hidden="true" />
              Unsaved changes
            </span>
          )}
          <button type="button" onClick={() => setSaveDialog("draft")} disabled={!selectedCamId} className={secondaryBtn}>
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            Save draft
          </button>
          <button type="button" onClick={() => setSaveDialog("publish")} disabled={!selectedCamId} className={primaryBtn}>
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            Publish
          </button>
        </div>
      </header>

      {/* ------------------------------------------------------------- */}
      {/* WORKSPACE: canvas (left) + inspector (right)                    */}
      {/* ------------------------------------------------------------- */}
      <div className="flex flex-col lg:flex-row gap-2.5 lg:flex-1 lg:min-h-0">
        <section className="flex flex-col gap-2.5 min-w-0 lg:flex-1 lg:min-h-0" aria-label="Calibration canvas">
          {/* Toolbar */}
          <div className={`shrink-0 rounded-2xl border p-1.5 flex flex-wrap items-center gap-1 ${ui.panel}`} role="toolbar" aria-label="Canvas tools">
            <button
              type="button"
              aria-pressed={activeTool === "select"}
              onClick={() => { setActiveTool("select"); setCurrentPolygonPoints([]); setCurrentLinePoints([]); }}
              className={`${btn} px-2.5 py-1.5 ${activeTool === "select" ? "bg-[#3cb779] text-white shadow-sm" : ui.toolBtn}`}
              title="Select and move (Esc)"
            >
              <MousePointer2 className="w-3.5 h-3.5" aria-hidden="true" />
              Select
            </button>

            <span className={`mx-1 h-5 w-px ${ui.divider}`} aria-hidden="true" />

            <button type="button" onClick={handleAddGateLine} className={toolBtn} title="Add a counting gate (crossing region)">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" aria-hidden="true" />
              <Plus className="w-3 h-3 -ml-0.5" aria-hidden="true" />
              Gate
            </button>
            <button type="button" onClick={() => handleAddGateLine("negation")} className={toolBtn} title="Add a negation gate: a vehicle crossing it takes one off the count">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500" aria-hidden="true" />
              <Minus className="w-3 h-3 -ml-0.5" aria-hidden="true" />
              Negation gate
            </button>
            <button type="button" onClick={handleAddDetectionZone} className={toolBtn} title="Add an area where vehicles are detected">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#3cb779]" aria-hidden="true" />
              <Plus className="w-3 h-3 -ml-0.5" aria-hidden="true" />
              Detection zone
            </button>
            <button type="button" onClick={handleAddExclusionArea} className={toolBtn} title="Add an area the AI ignores (guard booth, sidewalk)">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" aria-hidden="true" />
              <Plus className="w-3 h-3 -ml-0.5" aria-hidden="true" />
              Ignore area
            </button>

            <span className={`mx-1 h-5 w-px ${ui.divider}`} aria-hidden="true" />

            <div className="relative">
              <button
                type="button"
                aria-expanded={showTemplates}
                aria-haspopup="menu"
                onClick={() => setShowTemplates(open => !open)}
                className={toolBtn}
              >
                <Sparkles className="w-3.5 h-3.5 text-[#3cb779]" aria-hidden="true" />
                Templates
                <ChevronDown className={`w-3 h-3 transition-transform ${showTemplates ? "rotate-180" : ""}`} aria-hidden="true" />
              </button>
              {showTemplates && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowTemplates(false)} aria-hidden="true" />
                  <div role="menu" className={`absolute left-0 top-full z-40 mt-1.5 w-72 rounded-xl border p-1.5 shadow-xl ${ui.popover}`}>
                    {TEMPLATES.map(template => (
                      <button
                        key={template.key}
                        type="button"
                        role="menuitem"
                        onClick={() => applyTemplate(template)}
                        className={`w-full rounded-lg px-3 py-2 text-left transition-colors ${ui.rowHover} ${focusRing}`}
                      >
                        <span className="block text-xs font-semibold">{template.title}</span>
                        <span className={`block text-[11px] ${ui.subtle}`}>
                          {template.description}{template.replaces ? " Replaces the current layout." : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="ml-auto flex items-center gap-1">
              <button type="button" onClick={() => setSnapshotKey(Date.now())} className={toolBtn} title="Fetch a fresh frame from the camera">
                <RefreshCw className={`w-3.5 h-3.5 ${!imageLoaded && !frameError ? "animate-spin" : ""}`} aria-hidden="true" />
                <span className="hidden sm:inline">Refresh frame</span>
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                disabled={!regions.length && !countingLines.length}
                className={`${btn} px-2.5 py-1.5 text-rose-500 hover:bg-rose-500/10`}
                title="Remove all gates and zones"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Clear all</span>
              </button>
            </div>
          </div>

          {/* Canvas viewport */}
          <div className="relative rounded-2xl overflow-hidden border border-[#1e293b] bg-[#020617] flex items-center justify-center touch-none lg:flex-1 lg:min-h-0">
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              onPointerDown={handleMouseDown}
              onPointerMove={handleMouseMove}
              onPointerUp={handleMouseUp}
              onPointerCancel={handleMouseUp}
              onClick={handleCanvasClick}
              aria-label="Camera frame with counting gates and zones. Select items from the Layers list to edit them with the keyboard."
              className={`block w-full h-auto max-h-full object-contain select-none ${activeTool === "select" ? "" : "cursor-crosshair"}`}
            />

            {!imageLoaded && !frameError && (
              <div className="absolute inset-0 grid place-items-center pointer-events-none">
                <div className="flex items-center gap-2 rounded-lg bg-[#0f172a]/90 px-3 py-2 text-xs font-medium text-[#e2e8f0] shadow-lg">
                  <Loader2 className="w-4 h-4 animate-spin text-[#3cb779]" aria-hidden="true" />
                  Loading camera frame…
                </div>
              </div>
            )}

            {frameError && (
              <div className="absolute top-3 left-3 right-3 sm:right-auto flex items-center gap-2 rounded-lg border border-amber-500/40 bg-[#0f172a]/90 px-3 py-2 text-xs text-[#fde68a] shadow-lg">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" />
                <span>Camera frame unavailable. The camera may be offline; you can keep editing.</span>
                <button type="button" onClick={() => setSnapshotKey(Date.now())} className={`ml-1 font-semibold text-[#ffffff] underline underline-offset-2 ${focusRing}`}>
                  Retry
                </button>
              </div>
            )}

            {statusMessage && (
              <div
                role={isError ? "alert" : "status"}
                className={`absolute top-3 left-1/2 -translate-x-1/2 z-20 flex max-w-[92%] items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-xl backdrop-blur ${
                  isError ? "border-rose-500/40 bg-[#4c0519]/95 text-[#ffe4e6]" : "border-emerald-500/40 bg-[#0f172a]/95 text-[#ecfdf5]"
                }`}
              >
                {isError
                  ? <AlertTriangle className="mt-px w-4 h-4 shrink-0 text-rose-400" aria-hidden="true" />
                  : <CheckCircle2 className="mt-px w-4 h-4 shrink-0 text-[#3cb779]" aria-hidden="true" />}
                <span>{statusMessage}</span>
                <button type="button" onClick={() => setStatusMessage(null)} aria-label="Dismiss message" className={`ml-1 rounded text-[#94a3b8] hover:text-[#ffffff] ${focusRing}`}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="absolute bottom-3 left-3 max-w-[70%] hidden sm:flex items-center gap-2 rounded-lg bg-[#0f172a]/90 px-3 py-1.5 text-[11px] font-medium text-[#e2e8f0] shadow-md pointer-events-none">
              <Info className="w-3.5 h-3.5 shrink-0 text-[#3cb779]" aria-hidden="true" />
              <span>{canvasHint}</span>
            </div>

            <div className="absolute bottom-3 right-3 hidden sm:flex items-center gap-3 rounded-lg bg-[#0f172a]/90 px-3 py-1.5 text-[11px] font-medium text-[#e2e8f0] shadow-md pointer-events-none">
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-amber-500" />Gate {countingLines.length - negationGateCount}</span>
              {negationGateCount > 0 && (
                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-red-500" />Negation {negationGateCount}</span>
              )}
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-[#3cb779]" />Detect {detectionZoneCount}</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-rose-500" />Ignore {ignoreZoneCount}</span>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------- */}
        {/* INSPECTOR                                                      */}
        {/* ------------------------------------------------------------- */}
        <aside className="flex flex-col gap-2.5 lg:w-[340px] lg:shrink-0 lg:min-h-0 lg:overflow-y-auto" aria-label="Inspector">
          {/* Selected item */}
          <div className={`rounded-2xl border p-4 ${ui.panel}`}>
            {selectedItem ? (
              <>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2.5 h-2.5 shrink-0 ${selectedLine ? (isNegationGate(selectedLine) ? "rounded-full bg-red-500" : "rounded-full bg-amber-500") : selectedRegion.type === "exclusion" ? "rounded-sm bg-rose-500" : "rounded-sm bg-[#3cb779]"}`} aria-hidden="true" />
                    <h3 className={`text-[11px] font-bold uppercase tracking-wider ${ui.subtle}`}>
                      {selectedLine ? (isNegationGate(selectedLine) ? "Negation gate" : "Counting gate") : selectedRegion.type === "exclusion" ? "Ignore area" : "Detection zone"}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={deleteSelected}
                    title="Delete (Del)"
                    aria-label={`Delete ${selectedItem.name || "selected item"}`}
                    className={`rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 ${focusRing}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <label className={fieldLabel} htmlFor="selected-calibration-name">Name</label>
                <input
                  id="selected-calibration-name"
                  value={selectedItem.name || ""}
                  onChange={e => renameSelectedItem(e.target.value)}
                  className={fieldInput}
                />

                {selectedLine && (
                  <div className="mt-4">
                    <span className={fieldLabel}>Gate type</span>
                    <div className={`grid grid-cols-2 gap-1 rounded-lg border p-0.5 ${ui.segment}`} role="group" aria-label="Gate type">
                      {[
                        { type: "count", label: "Count  +1" },
                        { type: "negation", label: "Negation  −1" }
                      ].map(option => {
                        const active = (isNegationGate(selectedLine) ? "negation" : "count") === option.type;
                        return (
                          <button
                            key={option.type}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setGateType(selectedLine.id, option.type)}
                            className={`rounded-md px-2 py-1.5 text-[11px] font-semibold whitespace-pre transition-colors ${focusRing} ${
                              active
                                ? option.type === "negation" ? "bg-red-500 text-white shadow-sm" : ui.segActive
                                : ui.segIdle
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                    {isNegationGate(selectedLine) && (
                      <p className={`mt-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${isLight ? "border-red-200 bg-red-50 text-red-800" : "border-red-500/30 bg-red-500/10 text-red-200"}`}>
                        A vehicle crossing this gate cancels its count and its AI ticket. Place it where vehicles turn back or reverse out.
                      </p>
                    )}
                  </div>
                )}

                {selectedLine && (
                  <div className="mt-4">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className={fieldLabel + " mb-0"}>{isNegationGate(selectedLine) ? "Take back vehicles moving" : "Count vehicles moving"}</span>
                      {selectedDescription.key === "Custom" && (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-fuchsia-500">
                          <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                          Custom {selectedDescription.label}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-5 gap-1" role="group" aria-label="Counting direction">
                      {GATE_DIRECTION_OPTIONS.map(({ key, Icon }) => {
                        const active = selectedDescription.key === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleToggleGateDirection(selectedLine.id, key)}
                            className={`flex flex-col items-center gap-0.5 rounded-lg border py-1.5 text-[10px] font-semibold transition-colors ${focusRing} ${
                              active
                                ? isNegationGate(selectedLine) ? "border-red-500 bg-red-500 text-white" : "border-[#3cb779] bg-[#3cb779] text-white"
                                : ui.choice
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                            {key}
                          </button>
                        );
                      })}
                    </div>
                    <p className={`mt-2 text-[11px] leading-relaxed ${ui.subtle}`}>
                      {isNegationGate(selectedLine)
                        ? "A vehicle seen anywhere in the red region moving within the red 180° range takes one off the count. Drag the region's 8 handles to fit the lane; for any other angle, drag the pink handle."
                        : "A vehicle seen anywhere in the region moving within the green 180° range is counted, once it has moved a short way. Parked or waiting vehicles are not. Drag the region's 8 handles to fit the lane; for any other angle, drag the pink handle."}
                    </p>
                  </div>
                )}

                {selectedRegion && (
                  <div className="mt-4">
                    <span className={fieldLabel}>Area type</span>
                    <div className={`grid grid-cols-2 gap-1 rounded-lg border p-0.5 ${ui.segment}`} role="group" aria-label="Area type">
                      {[
                        { type: "polygon", label: "Detect vehicles" },
                        { type: "exclusion", label: "Ignore area" }
                      ].map(option => {
                        const active = option.type === "exclusion"
                          ? selectedRegion.type === "exclusion"
                          : selectedRegion.type !== "exclusion";
                        return (
                          <button
                            key={option.type}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setRegionType(selectedRegion.id, option.type)}
                            className={`${btn} rounded-md py-1.5 ${active ? ui.segActive : ui.segIdle}`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className={`mt-2 text-[11px] leading-relaxed ${ui.subtle}`}>
                      {selectedRegion.type === "exclusion"
                        ? "Movement inside this area is never counted. Use it for guard booths, sidewalks or parked rows."
                        : "Marks the driving area to watch. Drag inside it to move it, or drag any of its 8 handles to reshape it."}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="text-center">
                <div className={`mx-auto mb-2 grid h-9 w-9 place-items-center rounded-full ${isLight ? "bg-slate-100" : "bg-slate-800"}`}>
                  <MousePointer2 className={`w-4 h-4 ${ui.subtle}`} aria-hidden="true" />
                </div>
                <p className={`text-xs font-semibold ${ui.heading}`}>Nothing selected</p>
                <p className={`mt-1 text-[11px] ${ui.subtle}`}>Click a gate or zone on the image, or pick one from Layers below.</p>
                <dl className={`mt-3 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-left text-[11px] ${ui.subtle}`}>
                  <dt><kbd className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${ui.kbd}`}>Del</kbd></dt>
                  <dd>Delete the selected item</dd>
                  <dt><kbd className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${ui.kbd}`}>← ↑ → ↓</kbd></dt>
                  <dd>Nudge it (hold Shift for bigger steps)</dd>
                  <dt><kbd className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${ui.kbd}`}>Esc</kbd></dt>
                  <dd>Deselect / cancel drawing</dd>
                </dl>
              </div>
            )}
          </div>

          {/* Layers */}
          <div className={`rounded-2xl border ${ui.panel}`}>
            <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
              <h3 className={`flex items-center gap-2 text-xs font-bold ${ui.heading}`}>
                <Layers className="w-4 h-4 text-[#3cb779]" aria-hidden="true" />
                Layers
              </h3>
              <span className={`text-[11px] ${ui.subtle}`}>
                {countingLines.length} gate{countingLines.length === 1 ? "" : "s"} · {regions.length} area{regions.length === 1 ? "" : "s"}
              </span>
            </div>
            {countingLines.length === 0 && regions.length === 0 ? (
              <div className="px-4 pb-4">
                <div className={`rounded-xl border border-dashed p-4 text-center text-[11px] ${ui.emptyBox}`}>
                  <p>This camera has no gates or zones yet.</p>
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    <button type="button" onClick={handleAddGateLine} className={primaryBtn}>
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add gate
                    </button>
                    <button type="button" onClick={() => setShowTemplates(true)} className={secondaryBtn}>
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" /> Use a template
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <ul className="max-h-72 overflow-y-auto px-2 pb-2">
                {[
                  ...countingLines.map(line => ({
                    key: line.id, type: "line", name: line.name, sub: gateSummary(line),
                    dot: isNegationGate(line) ? "rounded-full bg-red-500" : "rounded-full bg-amber-500"
                  })),
                  ...regions.map(reg => ({
                    key: reg.id, type: "region", name: reg.name,
                    sub: reg.type === "exclusion" ? "Ignored by AI" : "Detects vehicles",
                    dot: reg.type === "exclusion" ? "rounded-sm bg-rose-500" : "rounded-sm bg-[#3cb779]"
                  }))
                ].map(item => {
                  const isSelected = selectedEntity?.type === item.type && selectedEntity?.id === item.key;
                  return (
                    <li key={item.key}>
                      <div
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        onClick={() => setSelectedEntity({ type: item.type, id: item.key })}
                        onKeyDown={e => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedEntity({ type: item.type, id: item.key });
                          }
                        }}
                        className={`group flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors ${focusRing} ${isSelected ? ui.rowActive : ui.rowHover}`}
                      >
                        <span className={`w-2.5 h-2.5 shrink-0 ${item.dot}`} aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-xs font-semibold ${ui.heading}`}>{item.name}</p>
                          <p className={`truncate text-[10px] ${ui.subtle}`}>{item.sub}</p>
                        </div>
                        <button
                          type="button"
                          onClick={e => { e.stopPropagation(); deleteEntityById(item.type, item.key); }}
                          aria-label={`Delete ${item.name}`}
                          className={`rounded-md p-1 text-slate-400 opacity-0 transition-opacity hover:text-rose-500 group-hover:opacity-100 focus:opacity-100 ${isSelected ? "opacity-100" : ""} ${focusRing}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Setup check */}
          <div className={`rounded-2xl border p-4 ${ui.panel}`}>
            <h3 className={`mb-2 flex items-center gap-2 text-xs font-bold ${ui.heading}`}>
              {setupIssues.length
                ? <AlertTriangle className="w-4 h-4 text-amber-500" aria-hidden="true" />
                : <CheckCircle2 className="w-4 h-4 text-[#3cb779]" aria-hidden="true" />}
              Setup check
            </h3>
            {setupIssues.length === 0 ? (
              <p className={`text-[11px] ${ui.subtle}`}>
                Looks good: {countingLines.length} gate{countingLines.length === 1 ? "" : "s"} and {detectionZoneCount} detection zone{detectionZoneCount === 1 ? "" : "s"} are ready to publish.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {setupIssues.map((issue, index) => (
                  <li key={index}>
                    <button
                      type="button"
                      disabled={!issue.entity}
                      onClick={() => issue.entity && setSelectedEntity(issue.entity)}
                      className={`flex w-full gap-2 rounded text-left text-[11px] leading-snug disabled:cursor-default ${ui.subtle} ${focusRing}`}
                    >
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                      <span>{issue.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Detection settings */}
          <div className={`rounded-2xl border ${ui.panel}`}>
            <button
              type="button"
              aria-expanded={showSettings}
              onClick={() => setShowSettings(open => !open)}
              className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 ${focusRing}`}
            >
              <span className={`flex items-center gap-2 text-xs font-bold ${ui.heading}`}>
                <SlidersHorizontal className="w-4 h-4 text-[#3cb779]" aria-hidden="true" />
                Detection settings
              </span>
              <ChevronDown className={`w-4 h-4 transition-transform ${ui.subtle} ${showSettings ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
            {showSettings && (
              <div className="space-y-4 px-4 pb-4">
                <div>
                  <div className="flex justify-between text-xs">
                    <label htmlFor="studio-confidence" className={`font-semibold ${ui.subtle}`}>Confidence cutoff</label>
                    <span className="font-mono font-bold text-[#3cb779]">{Math.round(confidence * 100)}%</span>
                  </div>
                  <input
                    id="studio-confidence"
                    type="range"
                    min="0.25"
                    max="0.90"
                    step="0.05"
                    value={confidence}
                    onChange={e => setConfidence(parseFloat(e.target.value))}
                    className="mt-1.5 w-full accent-[#3cb779]"
                  />
                  <p className={`text-[10px] ${ui.subtle}`}>Higher = fewer false detections, but faint vehicles may be missed.</p>
                </div>
                <div className={`flex gap-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${isLight ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-100"}`}>
                  <Info className="mt-0.5 w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Each vehicle is counted once per camera, even if it crosses several gates. A negation gate takes that count back.</span>
                </div>
                <div>
                  <span className={`mb-1.5 block text-xs font-semibold ${ui.subtle}`}>Vehicle types to count</span>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Vehicle types to count">
                    {DETECTABLE_CLASSES.map(({ key, label }) => {
                      const on = enabledClasses.includes(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setEnabledClasses(prev => (on ? prev.filter(c => c !== key) : [...prev, key]))}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${focusRing} ${on ? "border-[#3cb779] bg-[#3cb779] text-white" : ui.choice}`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  {enabledClasses.length === 0 && (
                    <p className="mt-1.5 text-[10px] text-amber-500">No type selected: the camera will count all default types.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* SAVE / PUBLISH DIALOG                                           */}
      {/* ------------------------------------------------------------- */}
      {saveDialog && (
        <div className="modal-overlay" onClick={() => !isSaving && setSaveDialog(null)}>
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="studio-save-title"
            className="modal-content w-full max-w-md p-6"
            onClick={e => e.stopPropagation()}
            onSubmit={e => {
              e.preventDefault();
              if (saveDialog === "publish") handlePublish();
              else handleSaveDraft();
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="studio-save-title" className={`text-sm font-bold ${ui.heading}`}>
                  {saveDialog === "publish" ? "Publish to the live camera" : "Save as draft"}
                </h3>
                <p className={`mt-1 text-xs ${ui.subtle}`}>
                  {saveDialog === "publish"
                    ? `${selectedCamera ? selectedCamera.name : "This camera"} starts counting with this setup immediately. The current live version stays in History for rollback.`
                    : "Drafts are kept in History and do not change what the live camera counts."}
                </p>
              </div>
              <button type="button" onClick={() => setSaveDialog(null)} disabled={isSaving} aria-label="Close" className={`rounded-lg p-1 text-slate-400 hover:text-slate-200 ${focusRing}`}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={`mt-4 flex flex-wrap gap-3 text-[11px] font-medium ${ui.subtle}`}>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-amber-500" />{countingLines.length} gate{countingLines.length === 1 ? "" : "s"}</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-[#3cb779]" />{detectionZoneCount} detection</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-rose-500" />{ignoreZoneCount} ignore</span>
            </div>

            {saveDialog === "publish" && setupIssues.length > 0 && (
              <div className={`mt-3 flex gap-2 rounded-lg border px-3 py-2 text-[11px] ${ui.warnBox}`}>
                <AlertTriangle className="mt-px w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{setupIssues.length} setup warning{setupIssues.length === 1 ? "" : "s"}: {setupIssues[0].text}</span>
              </div>
            )}

            <label className={`${fieldLabel} mt-4`} htmlFor="studio-setup-name">Setup name</label>
            <input
              id="studio-setup-name"
              autoFocus
              required
              value={configName}
              onChange={e => setConfigName(e.target.value)}
              className={fieldInput}
              placeholder="e.g. North entrance setup"
            />
            <label className={`${fieldLabel} mt-3`} htmlFor="studio-change-note">What changed?</label>
            <textarea
              id="studio-change-note"
              rows={2}
              value={changeReason}
              onChange={e => setChangeReason(e.target.value)}
              className={`${fieldInput} resize-y`}
              placeholder="e.g. Moved entry gate closer to the barrier"
            />

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setSaveDialog(null)} disabled={isSaving} className={secondaryBtn}>
                Cancel
              </button>
              <button type="submit" disabled={isSaving || !configName.trim()} className={primaryBtn}>
                {isSaving
                  ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  : saveDialog === "publish" ? <Send className="w-3.5 h-3.5" aria-hidden="true" /> : <Save className="w-3.5 h-3.5" aria-hidden="true" />}
                {saveDialog === "publish" ? "Publish now" : "Save draft"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* VERSION HISTORY & ROLLBACK                                      */}
      {/* ------------------------------------------------------------- */}
      {showHistoryModal && (
        <div className="modal-overlay" onClick={() => setShowHistoryModal(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="studio-history-title"
            className="modal-content w-full max-w-2xl p-6"
            onClick={e => e.stopPropagation()}
          >
            <div className={`flex items-center justify-between border-b pb-4 ${isLight ? "border-slate-200" : "border-slate-800"}`}>
              <div>
                <h3 id="studio-history-title" className={`flex items-center gap-2 text-sm font-bold ${ui.heading}`}>
                  <History className="w-4 h-4 text-[#3cb779]" aria-hidden="true" />
                  Version history
                </h3>
                <p className={`mt-0.5 text-[11px] ${ui.subtle}`}>{selectedCamera ? `${selectedCamera.name} (${selectedCamera.code})` : ""}</p>
              </div>
              <button type="button" onClick={() => setShowHistoryModal(false)} aria-label="Close" className={`rounded-lg p-1 text-slate-400 hover:text-slate-200 ${focusRing}`}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 max-h-96 space-y-2 overflow-y-auto">
              {versions.length === 0 && (
                <p className={`py-8 text-center text-xs ${ui.subtle}`}>No saved versions for this camera yet.</p>
              )}
              {versions.map(v => {
                const isPublished = v.status === "Published";
                return (
                  <div
                    key={v.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 ${
                      isPublished
                        ? (isLight ? "border-emerald-200 bg-emerald-50/60" : "border-emerald-500/30 bg-emerald-500/5")
                        : (isLight ? "border-slate-200" : "border-slate-800")
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`font-mono text-xs font-bold ${ui.heading}`}>v{v.version}</span>
                        <span className={`truncate text-xs font-semibold ${ui.heading}`}>{v.name}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          isPublished ? "bg-[#3cb779] text-white" : isLight ? "bg-slate-100 text-slate-600" : "bg-slate-800 text-slate-300"
                        }`}>
                          {isPublished ? "Live" : v.status}
                        </span>
                      </div>
                      {v.change_reason && <p className={`mt-1 text-[11px] ${ui.subtle}`}>{v.change_reason}</p>}
                      <p className={`mt-0.5 text-[10px] ${ui.subtle}`}>
                        {v.creator_name} · {new Date(v.created_at).toLocaleString()}
                      </p>
                    </div>
                    {!isPublished && (
                      <button type="button" onClick={() => handleRollback(v.id)} className={`${secondaryBtn} shrink-0`}>
                        <RotateCcw className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                        Make live
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
