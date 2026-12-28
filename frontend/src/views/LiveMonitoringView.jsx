import React, { useState, useEffect, useRef } from "react";
import {
  Car,
  Maximize2,
  Sliders,
  RefreshCw,
  Camera as CameraIcon,
  AlertTriangle,
} from "lucide-react";
import { getMonitoringSummary, getCameras, getSites, CAMERA_BASE, mediaUrl } from "../api";
import { VEHICLE_CLASSES, canonicalClass, vehicleLabel } from "../lib/vehicleClasses";

// [label, key, count] for each vehicle type with tickets today, detector classes
// first in their usual order, then any manually entered types.
const ticketTypeRows = cam => {
  const counts = {};
  for (const [k, n] of Object.entries(cam.ticket_type_counts || {})) {
    const key = canonicalClass(k);
    counts[key] = (counts[key] || 0) + n;
  }
  const known = VEHICLE_CLASSES.filter(c => counts[c.key] > 0).map(c => [c.label, c.key, counts[c.key]]);
  const extra = Object.keys(counts)
    .filter(k => counts[k] > 0 && !VEHICLE_CLASSES.some(c => c.key === k))
    .map(k => [vehicleLabel(k), k, counts[k]]);
  return [...known, ...extra];
};

// True while this browser tab is visible. Live feeds and polling stop in hidden tabs, which
// otherwise keep downloading video and use the server's upload bandwidth for nobody.
function usePageVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

export default function LiveMonitoringView({
  sites: propSites = [],
  selectedSiteId,
  onSelectSite,
  onOpenConfigStudio,
  currentTheme = "dark"
}) {
  const [sitesList, setSitesList] = useState(propSites);
  const [summary, setSummary] = useState(null);
  const [cameras, setCameras] = useState([]);
  const [loading, setLoading] = useState(true);
  const [layoutFilter, setLayoutFilter] = useState("all"); // all, entrance, exit, critical
  const [spotlightCamId, setSpotlightCamId] = useState(null);
  const [hideOverlays, setHideOverlays] = useState({});
  const [showMetrics, setShowMetrics] = useState(false);
  const pageVisible = usePageVisible();

  const isLight = currentTheme === "light";

  // Fetch or sync sites list
  useEffect(() => {
    if (propSites && propSites.length > 0) {
      setSitesList(propSites);
    } else {
      getSites()
        .then(data => setSitesList(data))
        .catch(err => console.error("Failed to load sites", err));
    }
  }, [propSites]);

  const activeSiteId = selectedSiteId ? Number(selectedSiteId) : null;
  const currentSite = sitesList.find(s => s.id === activeSiteId) || null;

  // One poll at a time: when the server is slow, overlapping polls pile up and make it slower.
  const pollInFlight = useRef(false);

  const fetchSummary = async () => {
    if (pollInFlight.current) return;
    pollInFlight.current = true;
    try {
      const data = await getMonitoringSummary(activeSiteId);
      setSummary(data);
      const cams = await getCameras(activeSiteId);
      setCameras(cams);
    } catch (err) {
      console.error("Failed to load monitoring summary", err);
    } finally {
      pollInFlight.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!pageVisible) return undefined;
    fetchSummary();
    const interval = setInterval(fetchSummary, 3000);
    return () => clearInterval(interval);
  }, [selectedSiteId, pageVisible]);

  const toggleOverlay = camId => {
    setHideOverlays(prev => ({ ...prev, [camId]: !prev[camId] }));
  };

  const handleSiteChange = siteId => {
    setSpotlightCamId(null);
    if (onSelectSite) {
      onSelectSite(siteId ? String(siteId) : "");
    }
  };

  // Filter cameras based on layout preset
  const filteredCameras = cameras.filter(cam => {
    const loc = (cam.location || "").toLowerCase();
    const name = (cam.name || "").toLowerCase();
    if (layoutFilter === "entrance")
      return loc.includes("entrance") || loc.includes("entry") || name.includes("entrance");
    if (layoutFilter === "exit") return loc.includes("exit") || name.includes("exit");
    if (layoutFilter === "critical")
      return loc.includes("ramp") || loc.includes("basement") || cam.stream_status !== "Online";
    return true;
  });

  const kpis = summary?.kpis || {
    today_total_vehicles: 0,
    incoming: 0,
    outgoing: 0,
    online_cameras: 0,
    total_cameras: 0,
    current_occupancy: 0,
    total_capacity: currentSite?.total_capacity || 500,
    occupancy_rate_percent: 0
  };

  const dirCounts = summary?.direction_counters || { Forward: 0, Backward: 0, Left: 0, Right: 0 };
  const capacityTotal = currentSite?.total_capacity || kpis.total_capacity || 500;
  const occupancyNum = kpis.current_occupancy || 0;
  const occupancyPct = Math.min(100, Math.round((occupancyNum / Math.max(1, capacityTotal)) * 100));

  const getGridClass = (count, isSpotlight) => {
    // Below lg the grid flows and the page scrolls: 1 column on phones, 2 on small tablets.
    // At lg+ the original fixed full-height layouts apply.
    if (isSpotlight || count <= 1) return "grid-cols-1 lg:grid-rows-1";
    const flow = "grid-cols-1 sm:grid-cols-2";
    if (count === 2) return `${flow} lg:grid-cols-2 lg:grid-rows-1`;
    if (count === 3) return `${flow} lg:grid-cols-3 lg:grid-rows-1`;
    if (count === 4) return `${flow} lg:grid-cols-2 lg:grid-rows-2`;
    if (count <= 6) return `${flow} lg:grid-cols-3 lg:grid-rows-2`;
    return `${flow} lg:grid-cols-3 xl:grid-cols-4 lg:grid-rows-2 lg:overflow-y-auto`;
  };

  const displayedCameras = spotlightCamId
    ? filteredCameras.filter(c => c.id === spotlightCamId)
    : filteredCameras;

  return (
    <div className="lg:h-full flex flex-col gap-2 lg:min-h-0 lg:overflow-hidden select-none">
      {/* 1. CLEAN, MINIMALIST CONTROLS BAR */}
      <div
        className={`max-sm:px-2.5 max-sm:gap-2 px-3 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 transition-all ${
          isLight
            ? "bg-white border-slate-200 shadow-xs text-slate-800"
            : "bg-slate-900 border-slate-800 text-slate-200"
        }`}
      >
        {/* Left: Facility Selection */}
        <div className="flex items-center gap-2 max-sm:w-full max-sm:min-w-0">
          <select
            value={activeSiteId || ""}
            onChange={e => handleSiteChange(e.target.value)}
            className={`max-sm:flex-1 max-sm:min-w-0 max-sm:w-full max-lg:h-9 max-lg:py-0 max-lg:text-sm truncate font-semibold rounded-lg px-2.5 py-1 text-xs focus:outline-none cursor-pointer border transition-colors ${
              isLight
                ? "bg-slate-50 text-slate-800 border-slate-200"
                : "bg-slate-800 text-slate-200 border-slate-700"
            }`}
          >
            <option value="">All Facilities ({sitesList.length})</option>
            {sitesList.map(s => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>

          <span className="text-emerald-500 font-mono font-bold flex items-center gap-1.5 ml-1 shrink-0 whitespace-nowrap">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            {kpis.online_cameras}/{kpis.total_cameras} Online
          </span>
        </div>

        {/* Center: Stream Layout Filters */}
        <div className={`flex items-center gap-1 p-0.5 rounded-lg max-sm:w-full max-sm:overflow-x-auto max-sm:[scrollbar-width:none] ${isLight ? "bg-slate-100" : "bg-slate-100 max-lg:bg-slate-800"}`}>
          {[
            { id: "all", label: "All Streams" },
            { id: "entrance", label: "Entrances" },
            { id: "exit", label: "Exits" },
            { id: "critical", label: "Ramps / Alerts" }
          ].map(filter => (
            <button
              key={filter.id}
              onClick={() => {
                setLayoutFilter(filter.id);
                setSpotlightCamId(null);
              }}
              className={`max-lg:h-8 max-sm:flex-1 shrink-0 whitespace-nowrap px-2.5 py-1 rounded-md text-xs font-semibold transition-all ${
                layoutFilter === filter.id
                  ? isLight
                    ? "bg-white text-emerald-700 shadow-xs font-bold"
                    : "bg-slate-700 text-cyan-300 font-bold"
                  : isLight
                    ? "text-slate-600 hover:text-slate-900"
                    : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {filter.label}
            </button>
          ))}
        </div>

        {/* Right: Quick Occupancy, Metrics Toggle & Refresh */}
        <div className="flex items-center gap-2.5 max-sm:gap-2 max-sm:w-full">
          {/* Compact Occupancy Pill */}
          <div
            className={`max-sm:flex-1 max-sm:min-w-0 max-lg:h-9 whitespace-nowrap px-2.5 py-1 rounded-lg border font-mono text-xs flex items-center gap-1.5 ${
              isLight ? "bg-slate-50 border-slate-200 text-slate-700" : "bg-slate-800 border-slate-700 text-slate-300"
            }`}
          >
            <Car className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span className="max-sm:truncate">
              <span className="max-sm:hidden">Occupancy: </span><strong>{occupancyNum}</strong>/{capacityTotal} ({occupancyPct}%)
            </span>
          </div>

          {/* Toggle Flow Metrics */}
          <button
            onClick={() => setShowMetrics(!showMetrics)}
            className={`max-lg:h-9 shrink-0 whitespace-nowrap px-2 py-1 rounded-lg border text-xs font-medium transition-colors ${
              showMetrics
                ? isLight
                  ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                  : "bg-cyan-950 text-cyan-300 border-cyan-800"
                : isLight
                  ? "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  : "bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200"
            }`}
          >
            Flow Stats {showMetrics ? "▲" : "▼"}
          </button>

          {/* Refresh Button */}
          <button
            onClick={fetchSummary}
            className={`max-lg:h-9 max-lg:w-9 shrink-0 max-lg:flex max-lg:items-center max-lg:justify-center p-1.5 rounded-lg border transition-colors ${
              isLight
                ? "bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200"
                : "bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700"
            }`}
            title="Refresh feeds & stats"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* OPTIONAL DROPDOWN METRICS (Hidden by default to keep screen clean!) */}
      {showMetrics && (
        <div
          className={`px-4 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 transition-all ${
            isLight
              ? "bg-emerald-50/70 border-emerald-200 text-slate-700"
              : "bg-slate-900 border-slate-800 text-slate-300"
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Today's Volume: <strong>{kpis.today_total_vehicles}</strong> vehicles
            </span>
            <span className="text-emerald-600 dark:text-emerald-400">
              Inbound: <strong>{kpis.incoming}</strong>
            </span>
            <span className="text-amber-600 dark:text-amber-400">
              Outbound: <strong>{kpis.outgoing}</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
            <span>Forward: {dirCounts.Forward}</span>
            <span>Backward: {dirCounts.Backward}</span>
            <span>Left: {dirCounts.Left}</span>
            <span>Right: {dirCounts.Right}</span>
          </div>
        </div>
      )}

      {/* 2. VIDEO GRID (Hero of the screen, fills 100% of remaining height) */}
      <div className="lg:flex-1 lg:min-h-0 flex lg:overflow-hidden">
        {displayedCameras.length === 0 ? (
          <div
            className={`w-full h-full max-lg:min-h-[240px] flex flex-col items-center justify-center rounded-xl border ${
              isLight ? "bg-white border-slate-200" : "bg-slate-900/40 border-slate-800"
            }`}
          >
            <CameraIcon className="w-8 h-8 text-slate-400 mb-1.5" />
            <h4 className={`text-xs font-bold ${isLight ? "text-slate-800" : "text-slate-200"}`}>
              No Cameras Matching Current Filter
            </h4>
            <button
              onClick={() => {
                setLayoutFilter("all");
                setSpotlightCamId(null);
              }}
              className="mt-2.5 px-3 py-1 rounded-lg text-xs font-bold bg-[#3cb779] text-white hover:bg-[#32a76c] transition-colors"
            >
              Reset to All Streams
            </button>
          </div>
        ) : (
          <div
            className={`lg:h-full w-full grid gap-2 lg:min-h-0 ${getGridClass(
              displayedCameras.length,
              !!spotlightCamId
            )}`}
          >
            {displayedCameras.map(cam => {
              const streamSrc = !pageVisible
                ? undefined
                : hideOverlays[cam.id]
                  ? mediaUrl(`${CAMERA_BASE}/stream/${cam.id}/raw_frame?t=${Date.now()}`)
                  : mediaUrl(`${CAMERA_BASE}/stream/${cam.id}`);

              const camSite = sitesList.find(s => s.id === cam.site_id);

              return (
                <div
                  key={cam.id}
                  className={`lg:h-full min-w-0 lg:min-h-0 flex flex-col rounded-xl overflow-hidden border ${
                    isLight ? "bg-white border-slate-200 shadow-xs" : "bg-slate-900 border-slate-800"
                  }`}
                >
                  {/* Clean Tile Header */}
                  <div
                    className={`px-3 max-lg:px-2.5 py-1.5 max-lg:py-1 border-b flex items-center justify-between max-lg:gap-2 shrink-0 ${
                      isLight ? "bg-slate-50 border-slate-200" : "bg-slate-950/80 border-slate-800"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 max-lg:flex-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse max-lg:shrink-0" />
                      <span
                        className={`font-bold text-xs truncate ${
                          isLight ? "text-slate-800" : "text-slate-100"
                        }`}
                      >
                        {cam.name}
                      </span>
                      <span
                        className={`max-lg:whitespace-nowrap max-lg:shrink-0 text-[10px] font-mono px-1.5 py-0.2 rounded ${
                          isLight
                            ? "bg-slate-200 text-slate-700"
                            : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {cam.code}
                      </span>
                      <span
                        className={`max-lg:hidden text-[10px] truncate max-w-[140px] ${
                          isLight ? "text-slate-500" : "text-slate-400"
                        }`}
                        title={camSite?.name || cam.site_name || `Site #${cam.site_id}`}
                      >
                        {camSite?.name || cam.site_name || `Site #${cam.site_id}`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-mono text-emerald-500 font-bold mr-1 max-lg:mr-0 whitespace-nowrap">
                        {cam.fps || 15.0} FPS
                      </span>

                      {/* AI Overlays Toggle */}
                      <button
                        onClick={() => toggleOverlay(cam.id)}
                        title={hideOverlays[cam.id] ? "Clean Feed (tap to show AI overlays)" : "AI Overlays (tap for clean feed)"}
                        className={`max-lg:h-7 whitespace-nowrap text-[10px] font-semibold px-2 py-0.5 rounded border transition-colors ${
                          hideOverlays[cam.id]
                            ? isLight
                              ? "bg-slate-100 text-slate-600 border-slate-300"
                              : "bg-slate-800 text-slate-400 border-slate-700"
                            : isLight
                              ? "bg-emerald-50 text-emerald-800 border-emerald-300 font-bold"
                              : "bg-cyan-950 text-cyan-300 border-cyan-800 font-bold"
                        }`}
                      >
                        <span className="lg:hidden">{hideOverlays[cam.id] ? "Raw" : "AI"}</span>
                        <span className="max-lg:hidden">{hideOverlays[cam.id] ? "Clean Feed" : "AI Overlays"}</span>
                      </button>

                      {/* AI Calibration shortcut */}
                      <button
                        onClick={() => onOpenConfigStudio && onOpenConfigStudio(cam.id)}
                        className={`max-lg:h-8 max-lg:w-8 max-lg:flex max-lg:items-center max-lg:justify-center p-1 rounded text-slate-400 hover:text-emerald-600 transition-colors`}
                        title="Calibrate Virtual Gates (AI Studio)"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                      </button>

                      {/* Maximize / Spotlight */}
                      <button
                        onClick={() =>
                          setSpotlightCamId(spotlightCamId === cam.id ? null : cam.id)
                        }
                        className={`max-lg:h-8 max-lg:w-8 max-lg:flex max-lg:items-center max-lg:justify-center p-1 rounded text-slate-400 hover:text-emerald-600 transition-colors`}
                        title={spotlightCamId === cam.id ? "Exit Spotlight" : "Maximize Feed"}
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Video Box */}
                  <div className="max-lg:aspect-video lg:flex-1 lg:min-h-0 relative bg-black flex items-center justify-center overflow-hidden">
                    <div className="max-lg:hidden absolute left-2 top-2 z-10 w-full max-w-[220px] rounded-lg border border-slate-500/70 bg-slate-950/95 px-2.5 py-2 shadow-lg backdrop-blur-sm">
                      <p className="text-white-forced mb-1 text-[10px] font-extrabold uppercase tracking-wide">Today's tickets</p>
                      <table className="w-full border-collapse text-left text-[10px]">
                        <thead>
                          <tr className="border-b border-white/20 text-white">
                            <th className="py-1 font-bold">Vehicle type</th>
                            <th className="py-1 text-right font-bold">Tickets</th>
                          </tr>
                        </thead>
                        <tbody>
                        {ticketTypeRows(cam).map(([label, key, count]) => (
                          <tr key={key} className="border-b border-white/10 last:border-0 text-white" title={`${label}: ${count} tickets`}>
                            <td className="py-0.5 font-medium">{label}</td>
                            <td className="text-white-forced py-0.5 text-right font-mono text-xs font-extrabold">{count}</td>
                          </tr>
                        ))}
                        {ticketTypeRows(cam).length === 0 && (
                          <tr className="text-white/70"><td colSpan={2} className="py-0.5">No tickets yet</td></tr>
                        )}
                        </tbody>
                      </table>
                    </div>
                    {/* Unmounted while the tab is hidden: that closes the MJPEG connection. */}
                    {streamSrc && (
                      <img
                        src={streamSrc}
                        alt={cam.name}
                        className="w-full h-full object-contain"
                        onError={e => {
                          e.target.style.display = "none";
                        }}
                      />
                    )}

                    {/* Camera Offline Warning */}
                    {cam.stream_status !== "Online" && (
                      <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center gap-1.5">
                        <AlertTriangle className="w-6 h-6 text-rose-500 animate-bounce" />
                        <p className="text-xs font-bold text-rose-400">CAMERA OFFLINE</p>
                        <p className="text-[10px] text-slate-400">Reconnection in progress...</p>
                      </div>
                    )}

                    {/* Clean Sub-caption */}
                    <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-[10px] font-mono text-slate-300 pointer-events-none drop-shadow">
                      <span className="bg-slate-900/80 px-2 py-0.5 rounded border border-slate-700/60 truncate max-w-[200px]">
                        {cam.location} • {cam.resolution}
                      </span>
                    </div>
                  </div>

                  {/* Phones & tablets: compact ticket strip below the video instead of the overlay table */}
                  <div
                    className={`lg:hidden shrink-0 border-t px-2.5 py-1.5 flex items-center gap-2 ${
                      isLight ? "bg-slate-50 border-slate-200" : "bg-slate-950/80 border-slate-800"
                    }`}
                  >
                    <span
                      className={`text-[9px] font-extrabold uppercase tracking-wide leading-tight shrink-0 w-12 ${
                        isLight ? "text-slate-500" : "text-slate-400"
                      }`}
                    >
                      Today's tickets
                    </span>
                    <div className="flex flex-1 min-w-0 gap-3 overflow-x-auto text-center">
                      {ticketTypeRows(cam).map(([label, key, count]) => (
                        <div key={key} className="shrink-0" title={`${label}: ${count} tickets`}>
                          <p className={`text-[10px] leading-tight whitespace-nowrap ${isLight ? "text-slate-500" : "text-slate-400"}`}>{label}</p>
                          <p className={`font-mono text-xs font-extrabold leading-tight ${isLight ? "text-slate-800" : "text-slate-100"}`}>
                            {count}
                          </p>
                        </div>
                      ))}
                      {ticketTypeRows(cam).length === 0 && (
                        <p className={`text-[10px] self-center ${isLight ? "text-slate-500" : "text-slate-400"}`}>No tickets yet</p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
