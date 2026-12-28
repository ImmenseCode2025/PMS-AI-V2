import React, { useState, useEffect } from "react";
import {
  Camera,
  Plus,
  Play,
  Square,
  RotateCcw,
  Sliders,
  Search,
  Wifi,
  Lock,
  Building2,
  MapPin,
  Check,
  Trash2,
  Pencil
} from "lucide-react";
import {
  getCameras,
  registerCamera,
  testCamera,
  startCamera,
  stopCamera,
  restartCamera,
  deleteCamera,
  updateCamera,
  getSites,
  getCompanies
} from "../api";
import TablePagination from "../components/TablePagination";

export default function CamerasView({ selectedSiteId, onOpenConfigStudio, currentTheme = "dark" }) {
  const isLight = currentTheme === "light";

  const [cameras, setCameras] = useState([]);
  const [sites, setSites] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [page, setPage] = useState(0);
  const [deletingCameraId, setDeletingCameraId] = useState(null);
  const [deleteModalCamera, setDeleteModalCamera] = useState(null);
  const [deleteNotice, setDeleteNotice] = useState(null);
  const [editModalCamera, setEditModalCamera] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", camera_type: "Entrance", location: "", stream_url: "" });
  const [savingEdit, setSavingEdit] = useState(false);
  const pageSize = 10;

  // New Camera Form with pms.company and pms.parking_site
  const [newCam, setNewCam] = useState({
    code: `CAM-KHI-0${Math.floor(Math.random() * 90) + 10}`,
    name: "Basement Ramp West Gate",
    company_id: 7, // Linked to pms.company (7 = KMC Karachi)
    site_id: 30,   // Linked to pms.parking_site (30 = Hyper Star Beach View)
    location: "Basement Ramp West",
    camera_type: "Entrance",
    source_type: "RTSP",
    stream_url: "",
    stream_username: "admin",
    stream_password: "password123",
    resolution: "1920x1080",
    expected_fps: 25,
    orientation: "Overhead 45deg Facing Inward",
    manufacturer: "Hikvision AcuSense",
    model: "DS-2CD2T87G2-L",
    enabled_directions: "Forward,Backward"
  });

  const loadCameras = async () => {
    try {
      const [cams, sts, comps] = await Promise.all([
        getCameras(selectedSiteId),
        getSites(),
        getCompanies().catch(() => [
          { id: 7, name: "KMC Karachi", shortCode: "KMC", status: "active" },
          { id: 5, name: "AJCL", shortCode: "AJCL", status: "active" },
          { id: 1, name: "CDA", shortCode: "CDA", status: "active" },
          { id: 8, name: "Testing", shortCode: "TT", status: "active" },
          { id: 9, name: "abcdefghi", shortCode: "ABCD", status: "active" }
        ])
      ]);
      setCameras(cams);
      setSites(sts);
      setCompanies(comps);

      // Set initial company and site from existing data
      if (sts.length > 0) {
        const defaultSite = selectedSiteId
          ? sts.find(s => s.id === Number(selectedSiteId)) || sts[0]
          : sts[0];
        setNewCam(prev => ({
          ...prev,
          site_id: defaultSite.id,
          company_id: defaultSite.company_id || (comps.length > 0 ? comps[0].id : 7)
        }));
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCameras();
  }, [selectedSiteId]);

  const handleTestStream = async (camId) => {
    try {
      const res = await testCamera(camId);
      setTestResult(res);
    } catch (e) {
      setTestResult({ message: `Stream test failed: ${e.message}`, status: "Error" });
    }
  };

  const handleStart = async (camId) => {
    try {
      await startCamera(camId);
      loadCameras();
    } catch (e) {
      console.error(e);
    }
  };

  const handleStop = async (camId) => {
    try {
      await stopCamera(camId);
      loadCameras();
    } catch (e) {
      console.error(e);
    }
  };

  const handleRestart = async (camId) => {
    try {
      await restartCamera(camId);
      loadCameras();
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteCamera = async () => {
    if (!deleteModalCamera) return;
    const cam = deleteModalCamera;
    setDeletingCameraId(cam.id);
    try {
      const result = await deleteCamera(cam.id);
      setPage(0);
      await loadCameras();
      setDeleteNotice({ type: "success", message: result.message });
      setDeleteModalCamera(null);
    } catch (e) {
      setDeleteNotice({ type: "error", message: `Could not delete camera: ${e.message}` });
    } finally {
      setDeletingCameraId(null);
    }
  };

  const openEditCamera = (cam) => {
    setDeleteNotice(null);
    setEditModalCamera(cam);
    setEditForm({
      name: cam.name || "",
      camera_type: cam.camera_type === "Exit" ? "Exit" : "Entrance",
      location: cam.location || "",
      stream_url: cam.stream_url || ""
    });
  };

  const handleSaveCamera = async (event) => {
    event.preventDefault();
    if (!editModalCamera) return;
    setSavingEdit(true);
    try {
      await updateCamera(editModalCamera.id, { ...editForm, source_type: "RTSP" });
      setEditModalCamera(null);
      setPage(0);
      setDeleteNotice({ type: "success", message: "Camera details updated." });
      await loadCameras();
    } catch (e) {
      setDeleteNotice({ type: "error", message: `Could not update camera: ${e.message}` });
    } finally {
      setSavingEdit(false);
    }
  };

  // Company dropdown change handler - cascaded to pms.parking_site
  const handleCompanyChange = (companyId) => {
    const compIdNum = Number(companyId);
    const matchingSites = sites.filter(s => Number(s.company_id) === compIdNum);
    const nextSiteId = matchingSites.length > 0 ? matchingSites[0].id : (sites.length > 0 ? sites[0].id : "");

    setNewCam(prev => ({
      ...prev,
      company_id: compIdNum,
      site_id: nextSiteId
    }));
  };

  // Parking site dropdown change handler
  const handleSiteChange = (siteId) => {
    const siteIdNum = Number(siteId);
    const selectedSite = sites.find(s => s.id === siteIdNum);
    setNewCam(prev => ({
      ...prev,
      site_id: siteIdNum,
      company_id: selectedSite?.company_id ? Number(selectedSite.company_id) : prev.company_id
    }));
  };

  const handleCreateCamera = async (e) => {
    e.preventDefault();
    if (!newCam.site_id) {
      alert("Please select a valid PMS Parking Site for this camera.");
      return;
    }
    try {
      await registerCamera(newCam);
      setShowAddModal(false);
      // Generate a new random camera code for the next registration
      setNewCam(prev => ({
        ...prev,
        code: `CAM-KHI-0${Math.floor(Math.random() * 90) + 10}`
      }));
      loadCameras();
    } catch (err) {
      alert(err.message);
    }
  };

  const filtered = cameras.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase()) ||
    c.code.toLowerCase().includes(search.toLowerCase()) ||
    c.location.toLowerCase().includes(search.toLowerCase())
  );
  const visibleCameras = filtered.slice(page * pageSize, (page + 1) * pageSize);

  // Sites belonging to selected company
  const sitesForSelectedCompany = sites.filter(
    s => Number(s.company_id) === Number(newCam.company_id)
  );

  const activeCompany = companies.find(c => Number(c.id) === Number(newCam.company_id));
  const activeSite = sites.find(s => Number(s.id) === Number(newCam.site_id));

  // Row actions for the phone/tablet card list (same handlers as the desktop table).
  const cameraActions = cam => [
    { key: "test", label: "Test", title: "Test Stream Connection", Icon: Wifi, onClick: () => handleTestStream(cam.id),
      tone: isLight ? "bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200" : "bg-slate-800 hover:bg-slate-700 text-cyan-400 border border-slate-700" },
    { key: "config", label: "Config", title: "Open AI Config Studio", Icon: Sliders, onClick: () => onOpenConfigStudio(cam.id),
      tone: isLight ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200" : "bg-slate-800 hover:bg-cyan-600 hover:text-white text-slate-300 border border-slate-700" },
    cam.ai_processing === "Running"
      ? { key: "stop", label: "Stop AI", title: "Stop AI Worker", Icon: Square, onClick: () => handleStop(cam.id),
          tone: isLight ? "bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200" : "bg-slate-800 hover:bg-amber-600 hover:text-white text-slate-300 border border-slate-700" }
      : { key: "start", label: "Start AI", title: "Start AI Worker", Icon: Play, onClick: () => handleStart(cam.id),
          tone: isLight ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200" : "bg-slate-800 hover:bg-emerald-600 hover:text-white text-slate-300 border border-slate-700" },
    { key: "restart", label: "Restart", title: "Restart AI Worker", Icon: RotateCcw, onClick: () => handleRestart(cam.id),
      tone: isLight ? "bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200" : "bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700" },
    { key: "edit", label: "Edit", title: "Edit camera", ariaLabel: `Edit ${cam.name}`, Icon: Pencil, onClick: () => openEditCamera(cam),
      tone: isLight ? "bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200" : "bg-slate-800 hover:bg-blue-600 hover:text-white text-blue-300 border border-slate-700" },
    { key: "delete", label: "Delete", title: "Delete camera", ariaLabel: `Delete ${cam.name}`, Icon: Trash2, disabled: deletingCameraId === cam.id,
      onClick: () => { setDeleteNotice(null); setDeleteModalCamera(cam); },
      tone: isLight ? "bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200" : "bg-slate-800 hover:bg-rose-600 hover:text-white text-rose-300 border border-slate-700" }
  ];

  return (
    <div className="space-y-6">
      {/* Title & Action Bar */}
      <div className={`p-4 sm:p-5 rounded-2xl border transition-colors ${
        isLight
          ? "bg-white/80 border-[#d8e8dc] shadow-sm text-slate-800"
          : "glass-panel text-white"
      } flex flex-wrap items-center justify-between gap-4`}>
        <div className="flex min-w-0 items-start sm:items-center gap-3">
          <div className={`shrink-0 p-2.5 rounded-xl border ${
            isLight
              ? "bg-emerald-50 text-emerald-600 border-emerald-200"
              : "bg-cyan-500/10 text-cyan-400 border-cyan-500/20"
          }`}>
            <Camera className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className={`text-base font-bold ${isLight ? "text-slate-900" : "text-white"}`}>
              Camera Management & Worker Health
            </h2>
            <p className={`text-xs ${isLight ? "text-slate-500" : "text-slate-400"}`}>
              Manage IP CCTV RTSP streams, configure directional AI channels, and link cameras to authoritative PMS companies & parking sites.
            </p>
          </div>
        </div>

        <button
          onClick={() => setShowAddModal(true)}
          className={`w-full sm:w-auto justify-center min-h-11 sm:min-h-0 px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all shadow-sm ${
            isLight
              ? "bg-[#3cb779] hover:bg-[#32a76c] text-white shadow-emerald-500/20"
              : "btn-primary"
          }`}
        >
          <Plus className="w-4 h-4" />
          Register New Camera
        </button>
      </div>

      {testResult && (
        <div className={`p-4 rounded-xl border text-xs flex items-center justify-between gap-3 ${
          testResult.status === "Error"
            ? (isLight ? "bg-rose-50 border-rose-200 text-rose-700" : "bg-rose-950/70 border-rose-500/40 text-rose-200")
            : (isLight ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "bg-emerald-950/70 border-emerald-500/40 text-emerald-200")
        }`}>
          <div className="min-w-0 break-words">
            <p className="font-bold">{testResult.message}</p>
            {testResult.fps && (
              <p className="text-[11px] opacity-80 mt-0.5">
                FPS: {testResult.fps} | Latency: {testResult.latency_ms}ms | Resolution: {testResult.resolution}
              </p>
            )}
          </div>
          <button onClick={() => setTestResult(null)} className="shrink-0 font-bold opacity-70 hover:opacity-100 min-h-10 min-w-10 -my-2 -mr-2 sm:min-h-0 sm:min-w-0 sm:m-0" aria-label="Dismiss stream test result">✕</button>
        </div>
      )}

      {deleteNotice && (
        <div className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
          deleteNotice.type === "error"
            ? (isLight ? "bg-rose-50 border-rose-200 text-rose-700" : "bg-rose-950/70 border-rose-500/40 text-rose-200")
            : (isLight ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "bg-emerald-950/70 border-emerald-500/40 text-emerald-200")
        }`} role="status">
          <span className="min-w-0 break-words">{deleteNotice.message}</span>
          <button type="button" onClick={() => setDeleteNotice(null)} className="shrink-0 font-bold opacity-70 hover:opacity-100 min-h-10 min-w-10 -my-2 -mr-2 sm:min-h-0 sm:min-w-0 sm:m-0" aria-label="Dismiss message">×</button>
        </div>
      )}

      {/* Cameras Table */}
      <div className={`rounded-2xl border overflow-hidden transition-colors ${
        isLight
          ? "bg-white/90 border-[#d8e8dc] shadow-sm"
          : "glass-panel"
      }`}>
        <div className={`p-3 sm:p-4 border-b flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 sm:gap-0 ${
          isLight ? "border-slate-100 bg-slate-50/50" : "border-slate-800"
        }`}>
          <div className="relative w-full sm:w-80">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 sm:top-3 sm:translate-y-0" />
            <input
              type="text"
              placeholder="Search cameras by code, name, location..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className={`w-full rounded-lg pl-9 pr-3 py-2 text-xs focus:outline-none transition-colors ${
                isLight
                  ? "bg-white border border-[#d8e8dc] text-slate-800 focus:border-emerald-500"
                  : "bg-slate-900 border border-slate-700 text-white focus:border-cyan-500"
              }`}
            />
          </div>
          <div className="flex items-center gap-3 text-xs px-1 sm:px-0">
            <span className={isLight ? "text-slate-500 font-semibold" : "text-slate-400"}>
              Total Cameras: <strong className={isLight ? "text-slate-800" : "text-white"}>{filtered.length}</strong>
            </span>
          </div>
        </div>

        {/* Phone & tablet: stacked camera cards (desktop keeps the full table below) */}
        <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-3 p-3 sm:p-4">
          {visibleCameras.map(cam => {
            const siteObj = sites.find(s => s.id === cam.site_id);
            const compId = cam.company_id || siteObj?.company_id || 7;
            const compObj = companies.find(c => c.id === compId);

            return (
              <div key={cam.id} className={`min-w-0 rounded-xl border p-3.5 space-y-3 ${
                isLight ? "bg-white border-[#d8e8dc]" : "bg-slate-950/40 border-slate-800"
              }`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`font-mono text-xs font-bold break-all ${isLight ? "text-emerald-700" : "text-cyan-400"}`}>{cam.code}</p>
                    <p className={`mt-0.5 text-sm font-semibold break-words ${isLight ? "text-slate-800" : "text-slate-200"}`}>{cam.name}</p>
                  </div>
                  <span className={`badge shrink-0 ${cam.camera_type === "Exit" ? "badge-amber" : "badge-cyan"}`}>
                    {cam.camera_type === "Exit" ? "Exit" : "Entrance"}
                  </span>
                </div>

                <div className="space-y-1 text-xs">
                  <p className={`flex items-start gap-1.5 font-semibold ${isLight ? "text-slate-800" : "text-slate-200"}`}>
                    <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
                    <span className="min-w-0 break-words">{siteObj ? siteObj.name : `Site #${cam.site_id}`}</span>
                  </p>
                  <p className={`flex items-start gap-1.5 text-[11px] font-mono ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                    <Building2 className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                    <span className="min-w-0 break-words">{compObj ? `${compObj.name} (${compObj.shortCode || "ID:" + compObj.id})` : `Company #${compId}`}</span>
                  </p>
                  {cam.location && (
                    <p className={`text-[11px] break-words ${isLight ? "text-slate-600" : "text-slate-400"}`}>
                      <span className="font-semibold">Location:</span> {cam.location}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`badge ${
                    cam.stream_status === "Online"
                      ? (isLight ? "bg-emerald-100 text-emerald-800 border-emerald-300" : "badge-emerald")
                      : (isLight ? "bg-rose-100 text-rose-800 border-rose-300" : "badge-rose")
                  }`}>
                    {cam.stream_status === "Online" && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                    )}
                    {cam.stream_status}
                  </span>
                  <span className={`badge ${
                    cam.ai_processing === "Running"
                      ? (isLight ? "bg-teal-100 text-teal-800 border-teal-300" : "badge-cyan")
                      : (isLight ? "bg-slate-100 text-slate-700 border-slate-300" : "badge-slate")
                  }`}>
                    AI {cam.ai_processing}
                  </span>
                  <span className={`badge ${
                    cam.config_status === "Configured"
                      ? (isLight ? "bg-emerald-100 text-emerald-800 border-emerald-300" : "badge-emerald")
                      : (isLight ? "bg-amber-100 text-amber-800 border-amber-300" : "badge-amber")
                  }`}>
                    {cam.config_status}
                  </span>
                  <span className={`ml-auto text-xs ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                    FPS <strong className={`font-mono ${isLight ? "text-emerald-700" : "text-emerald-400"}`}>{cam.fps || 15.0}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {cameraActions(cam).map(({ key, label, title, ariaLabel, Icon, onClick, tone, disabled }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={onClick}
                      disabled={disabled}
                      title={title}
                      aria-label={ariaLabel || title}
                      className={`min-h-10 min-w-0 rounded-lg px-1.5 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 ${tone}`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="hidden lg:block overflow-x-auto">
          <table className="pms-table">
            <thead>
              <tr className={isLight ? "bg-slate-50/80 text-slate-600 font-semibold text-[11px]" : ""}>
                <th>Code</th>
                <th>Camera Name</th>
                <th>Instance Type</th>
                <th>PMS Site & Company</th>
                <th>Location</th>
                <th>Stream Status</th>
                <th>AI Processing</th>
                <th>Config State</th>
                <th>Live FPS</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleCameras.map(cam => {
                const siteObj = sites.find(s => s.id === cam.site_id);
                const compId = cam.company_id || siteObj?.company_id || 7;
                const compObj = companies.find(c => c.id === compId);

                return (
                  <tr key={cam.id} className={isLight ? "border-b border-slate-100 hover:bg-slate-50/60" : ""}>
                    <td className={`font-mono font-bold ${isLight ? "text-emerald-700" : "text-cyan-400"}`}>
                      {cam.code}
                    </td>
                    <td className={`font-semibold ${isLight ? "text-slate-800" : "text-slate-200"}`}>
                      {cam.name}
                    </td>
                    <td>
                      <span className={`badge ${cam.camera_type === "Exit" ? "badge-amber" : "badge-cyan"}`}>
                        {cam.camera_type === "Exit" ? "Exit" : "Entrance"}
                      </span>
                    </td>
                    <td>
                      <div className="flex flex-col text-xs">
                        <span className={`font-semibold flex items-center gap-1 ${isLight ? "text-slate-800" : "text-slate-200"}`}>
                          <MapPin className="w-3 h-3 text-emerald-500" />
                          {siteObj ? siteObj.name : `Site #${cam.site_id}`}
                        </span>
                        <span className={`text-[10px] font-mono flex items-center gap-1 ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                          <Building2 className="w-2.5 h-2.5 text-slate-400" />
                          {compObj ? `${compObj.name} (${compObj.shortCode || "ID:" + compObj.id})` : `Company #${compId}`}
                        </span>
                      </div>
                    </td>
                    <td className={`text-xs ${isLight ? "text-slate-600" : "text-slate-400"}`}>
                      {cam.location}
                    </td>
                    <td>
                      <span className={`badge ${
                        cam.stream_status === "Online"
                          ? (isLight ? "bg-emerald-100 text-emerald-800 border-emerald-300" : "badge-emerald")
                          : (isLight ? "bg-rose-100 text-rose-800 border-rose-300" : "badge-rose")
                      }`}>
                        {cam.stream_status === "Online" && (
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                        )}
                        {cam.stream_status}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${
                        cam.ai_processing === "Running"
                          ? (isLight ? "bg-teal-100 text-teal-800 border-teal-300" : "badge-cyan")
                          : (isLight ? "bg-slate-100 text-slate-700 border-slate-300" : "badge-slate")
                      }`}>
                        {cam.ai_processing}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${
                        cam.config_status === "Configured"
                          ? (isLight ? "bg-emerald-100 text-emerald-800 border-emerald-300" : "badge-emerald")
                          : (isLight ? "bg-amber-100 text-amber-800 border-amber-300" : "badge-amber")
                      }`}>
                        {cam.config_status}
                      </span>
                    </td>
                    <td className={`font-mono font-bold ${isLight ? "text-emerald-700" : "text-emerald-400"}`}>
                      {cam.fps || 15.0}
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => handleTestStream(cam.id)}
                          className={`p-1.5 rounded-lg transition-colors ${
                            isLight
                              ? "bg-slate-100 hover:bg-slate-200 text-slate-700"
                              : "bg-slate-800 hover:bg-slate-700 text-cyan-400"
                          }`}
                          title="Test Stream Connection"
                        >
                          <Wifi className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onOpenConfigStudio(cam.id)}
                          className={`p-1.5 rounded-lg transition-colors ${
                            isLight
                              ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200"
                              : "bg-slate-800 hover:bg-cyan-600 hover:text-white text-slate-300"
                          }`}
                          title="Open AI Config Studio"
                        >
                          <Sliders className="w-3.5 h-3.5" />
                        </button>
                        {cam.ai_processing === "Running" ? (
                          <button
                            onClick={() => handleStop(cam.id)}
                            className={`p-1.5 rounded-lg transition-colors ${
                              isLight
                                ? "bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200"
                                : "bg-slate-800 hover:bg-amber-600 hover:text-white text-slate-300"
                            }`}
                            title="Stop AI Worker"
                          >
                            <Square className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            onClick={() => handleStart(cam.id)}
                            className={`p-1.5 rounded-lg transition-colors ${
                              isLight
                                ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200"
                                : "bg-slate-800 hover:bg-emerald-600 hover:text-white text-slate-300"
                            }`}
                            title="Start AI Worker"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => handleRestart(cam.id)}
                          className={`p-1.5 rounded-lg transition-colors ${
                            isLight
                              ? "bg-slate-100 hover:bg-slate-200 text-slate-700"
                              : "bg-slate-800 hover:bg-slate-700 text-slate-300"
                          }`}
                          title="Restart AI Worker"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => openEditCamera(cam)}
                          className={`p-1.5 rounded-lg transition-colors ${
                            isLight
                              ? "bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200"
                              : "bg-slate-800 hover:bg-blue-600 hover:text-white text-blue-300"
                          }`}
                          title="Edit camera"
                          aria-label={`Edit ${cam.name}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => { setDeleteNotice(null); setDeleteModalCamera(cam); }}
                          disabled={deletingCameraId === cam.id}
                          className={`p-1.5 rounded-lg transition-colors disabled:opacity-50 ${
                            isLight
                              ? "bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200"
                              : "bg-slate-800 hover:bg-rose-600 hover:text-white text-rose-300"
                          }`}
                          title="Delete camera"
                          aria-label={`Delete ${cam.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <TablePagination page={page} pageSize={pageSize} total={filtered.length} onPageChange={setPage} />
      </div>

      {editModalCamera && (
        <div className="modal-overlay" onClick={() => !savingEdit && setEditModalCamera(null)}>
          <form
            onSubmit={handleSaveCamera}
            className={`modal-content w-full max-w-lg rounded-2xl border p-4 sm:p-6 shadow-2xl ${
              isLight ? "bg-white border-[#d8e8dc] text-slate-800" : "bg-slate-900 border-slate-700 text-white"
            }`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-camera-title"
            onClick={event => event.stopPropagation()}
          >
            <div className="mb-5 flex items-center gap-3 border-b border-slate-700/60 pb-4">
              <span className={`rounded-xl p-2 ${isLight ? "bg-blue-50 text-blue-700" : "bg-blue-500/10 text-blue-300"}`}><Pencil className="h-4 w-4" /></span>
              <div>
                <h3 id="edit-camera-title" className="text-sm font-bold">Edit Camera</h3>
                <p className={`text-[11px] ${isLight ? "text-slate-500" : "text-slate-400"}`}>{editModalCamera.code}</p>
              </div>
            </div>
            <div className="space-y-3">
              <label className="block">
                <span className={`mb-1 block text-[11px] font-semibold ${isLight ? "text-slate-600" : "text-slate-400"}`}>Camera Name</span>
                <input required value={editForm.name} onChange={event => setEditForm(prev => ({ ...prev, name: event.target.value }))} className={`w-full rounded-lg border px-3 py-2 sm:py-2.5 text-xs focus:outline-none ${isLight ? "border-[#d8e8dc] bg-white text-slate-800" : "border-slate-700 bg-slate-950 text-white"}`} />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className={`mb-1 block text-[11px] font-semibold ${isLight ? "text-slate-600" : "text-slate-400"}`}>Instance Type</span>
                  <select value={editForm.camera_type} onChange={event => setEditForm(prev => ({ ...prev, camera_type: event.target.value }))} className={`w-full rounded-lg border px-3 py-2 sm:py-2.5 text-xs focus:outline-none ${isLight ? "border-[#d8e8dc] bg-white text-slate-800" : "border-slate-700 bg-slate-950 text-white"}`}>
                    <option value="Entrance">Entrance</option>
                    <option value="Exit">Exit</option>
                  </select>
                </label>
                <label className="block">
                  <span className={`mb-1 block text-[11px] font-semibold ${isLight ? "text-slate-600" : "text-slate-400"}`}>Location</span>
                  <input value={editForm.location} onChange={event => setEditForm(prev => ({ ...prev, location: event.target.value }))} className={`w-full rounded-lg border px-3 py-2 sm:py-2.5 text-xs focus:outline-none ${isLight ? "border-[#d8e8dc] bg-white text-slate-800" : "border-slate-700 bg-slate-950 text-white"}`} />
                </label>
              </div>
              <label className="block">
                <span className={`mb-1 block text-[11px] font-semibold ${isLight ? "text-slate-600" : "text-slate-400"}`}>RTSP Stream URL</span>
                <input required type="text" value={editForm.stream_url} onChange={event => setEditForm(prev => ({ ...prev, stream_url: event.target.value }))} placeholder="rtsp://user:password@host:554/path" className={`w-full rounded-lg border px-3 py-2 sm:py-2.5 font-mono text-xs focus:outline-none ${isLight ? "border-[#d8e8dc] bg-white text-slate-800" : "border-slate-700 bg-slate-950 text-white"}`} />
              </label>
            </div>
            {deleteNotice?.type === "error" && <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300" role="alert">{deleteNotice.message}</p>}
            <div className="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button type="button" disabled={savingEdit} onClick={() => setEditModalCamera(null)} className="btn-secondary justify-center min-h-11 sm:min-h-0">Cancel</button>
              <button type="submit" disabled={savingEdit} className="btn-primary justify-center min-h-11 sm:min-h-0 disabled:opacity-50">{savingEdit ? "Saving…" : "Save changes"}</button>
            </div>
          </form>
        </div>
      )}

      {deleteModalCamera && (
        <div className="modal-overlay" onClick={() => deletingCameraId == null && setDeleteModalCamera(null)}>
          <div
            className={`modal-content w-full max-w-md rounded-2xl border p-4 sm:p-6 shadow-2xl ${
              isLight ? "bg-white border-[#d8e8dc] text-slate-800" : "bg-slate-900 border-slate-700 text-white"
            }`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-camera-title"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className={`shrink-0 rounded-xl p-2 ${isLight ? "bg-rose-50 text-rose-600" : "bg-rose-500/10 text-rose-300"}`}>
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h3 id="delete-camera-title" className="text-base font-bold">Delete camera?</h3>
                <p className={`mt-1 text-sm font-semibold break-words ${isLight ? "text-slate-700" : "text-slate-200"}`}>{deleteModalCamera.name}</p>
                <p className={`mt-2 text-xs leading-relaxed ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                  This removes the camera from active management. If it has vehicle event history, that history will be kept and the camera will be archived.
                </p>
              </div>
            </div>
            {deleteNotice?.type === "error" && (
              <p className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300" role="alert">{deleteNotice.message}</p>
            )}
            <div className="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button type="button" disabled={deletingCameraId != null} onClick={() => setDeleteModalCamera(null)} className="btn-secondary justify-center min-h-11 sm:min-h-0">Cancel</button>
              <button type="button" disabled={deletingCameraId != null} onClick={handleDeleteCamera} className="min-h-11 sm:min-h-0 rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-50">
                {deletingCameraId === deleteModalCamera.id ? "Deleting…" : "Delete camera"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Register New CCTV Camera Modal */}
      {showAddModal && (
        <div className="modal-overlay" onClick={() => setShowAddModal(false)}>
          <div
            className={`modal-content p-4 sm:p-6 max-w-2xl rounded-2xl border shadow-2xl transition-all ${
              isLight
                ? "bg-white border-[#d8e8dc] text-slate-800"
                : "bg-slate-900 border-slate-700 text-white"
            }`}
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className={`flex items-start sm:items-center justify-between gap-3 pb-4 border-b ${
              isLight ? "border-slate-100" : "border-slate-800"
            }`}>
              <div className="flex min-w-0 items-center gap-2.5">
                <div className={`shrink-0 p-2 rounded-xl ${
                  isLight ? "bg-emerald-50 text-emerald-600 border border-emerald-200" : "bg-cyan-500/10 text-cyan-400"
                }`}>
                  <Camera className="w-4 h-4" />
                </div>
                <div>
                  <h3 className={`text-sm font-bold ${isLight ? "text-slate-900" : "text-white"}`}>
                    Register New CCTV Camera
                  </h3>
                  <p className={`text-[11px] ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                    Connect stream to AI worker and assign to PMS company & parking site
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                aria-label="Close"
                className={`shrink-0 min-h-10 min-w-10 -mr-2 -mt-1 sm:min-h-0 sm:min-w-0 sm:m-0 text-sm font-bold p-1 rounded-lg transition-colors ${
                  isLight ? "text-slate-400 hover:text-slate-700 hover:bg-slate-100" : "text-slate-400 hover:text-white"
                }`}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateCamera} className="space-y-4 mt-4">
              {/* SECTION: PMS Authoritative Organization & Site Assignment */}
              <div className={`p-3.5 rounded-xl border space-y-3 ${
                isLight ? "bg-emerald-50/50 border-emerald-200/80" : "bg-slate-950/60 border-emerald-500/30"
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${
                    isLight ? "text-emerald-800" : "text-emerald-400"
                  }`}>
                    <Building2 className="w-3.5 h-3.5" />
                    Authoritative PMS Association
                  </span>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                    isLight
                      ? "bg-white text-emerald-700 border-emerald-300"
                      : "bg-slate-900 text-emerald-400 border-emerald-500/40"
                  }`}>
                    MySQL PMS Sync
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Dropdown 1: pms.company */}
                  <div>
                    <label className={`text-[11px] font-bold block mb-1.5 flex flex-wrap items-center gap-1.5 ${
                      isLight ? "text-slate-700" : "text-slate-300"
                    }`}>
                      <Building2 className="w-3 h-3 text-emerald-500" />
                      PMS Company (<code className="text-[10px] text-emerald-600 font-mono">pms.company</code>)
                    </label>
                    <select
                      value={newCam.company_id}
                      onChange={e => handleCompanyChange(e.target.value)}
                      required
                      className={`w-full rounded-lg px-2.5 py-2 sm:p-2.5 text-xs font-semibold focus:outline-none transition-colors ${
                        isLight
                          ? "bg-white border border-[#d8e8dc] text-slate-800 focus:border-emerald-500 shadow-xs"
                          : "bg-slate-900 border border-slate-700 text-white focus:border-cyan-500"
                      }`}
                    >
                      {companies.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.shortCode ? `(${c.shortCode})` : ""} — [ID: {c.id}]
                        </option>
                      ))}
                    </select>
                    <span className={`text-[10px] mt-1 block ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                      Selects official PMS company to scope parking sites
                    </span>
                  </div>

                  {/* Dropdown 2: pms.parking_site */}
                  <div>
                    <label className={`text-[11px] font-bold block mb-1.5 flex flex-wrap items-center gap-1.5 ${
                      isLight ? "text-slate-700" : "text-slate-300"
                    }`}>
                      <MapPin className="w-3 h-3 text-emerald-500" />
                      PMS Parking Site (<code className="text-[10px] text-emerald-600 font-mono">pms.parking_site</code>)
                    </label>
                    <select
                      value={newCam.site_id}
                      onChange={e => handleSiteChange(e.target.value)}
                      required
                      className={`w-full rounded-lg px-2.5 py-2 sm:p-2.5 text-xs font-semibold focus:outline-none transition-colors ${
                        isLight
                          ? "bg-white border border-[#d8e8dc] text-slate-800 focus:border-emerald-500 shadow-xs"
                          : "bg-slate-900 border border-slate-700 text-white focus:border-cyan-500"
                      }`}
                    >
                      {sitesForSelectedCompany.length > 0 ? (
                        sitesForSelectedCompany.map(s => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.code}) — [ID: {s.id}]
                          </option>
                        ))
                      ) : (
                        <option value="" disabled>
                          No parking sites registered under this company
                        </option>
                      )}
                    </select>
                    <span className={`text-[10px] mt-1 block ${
                      sitesForSelectedCompany.length > 0
                        ? (isLight ? "text-emerald-700 font-medium" : "text-emerald-400")
                        : "text-amber-500 font-medium"
                    }`}>
                      {sitesForSelectedCompany.length > 0
                        ? `✓ ${sitesForSelectedCompany.length} active site(s) found for selected company`
                        : "⚠ Please select another company with active parking sites"}
                    </span>
                  </div>
                </div>

                {/* Relationship Confirmation Banner */}
                {activeSite && activeCompany && (
                  <div className={`p-2 rounded-lg text-[11px] flex flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-0 ${
                    isLight
                      ? "bg-white/80 border border-emerald-200 text-slate-700"
                      : "bg-slate-900/90 border border-slate-800 text-slate-300"
                  }`}>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>
                        Assigned to: <strong className={isLight ? "text-slate-900" : "text-white"}>{activeSite.name}</strong> ({activeSite.code}) under <strong className={isLight ? "text-slate-900" : "text-white"}>{activeCompany.name}</strong>
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-emerald-600 bg-emerald-50 dark:bg-emerald-950 px-2 py-0.5 rounded">
                      Site ID: {activeSite.id} | Comp ID: {activeCompany.id}
                    </span>
                  </div>
                )}
              </div>

              {/* Camera Identifiers */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={`text-[11px] font-semibold block mb-1 ${isLight ? "text-slate-600" : "text-slate-400"}`}>
                    Camera Code
                  </label>
                  <input
                    type="text"
                    required
                    value={newCam.code}
                    onChange={e => setNewCam({ ...newCam, code: e.target.value })}
                    className={`w-full rounded-lg px-2.5 py-2 sm:p-2.5 text-xs font-mono transition-colors focus:outline-none ${
                      isLight
                        ? "bg-white border border-[#d8e8dc] text-slate-800 focus:border-emerald-500 shadow-xs"
                        : "bg-slate-900 border border-slate-700 text-white focus:border-cyan-500"
                    }`}
                  />
                </div>
                <div>
                  <label className={`text-[11px] font-semibold block mb-1 ${isLight ? "text-slate-600" : "text-slate-400"}`}>
                    Camera Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newCam.name}
                    onChange={e => setNewCam({ ...newCam, name: e.target.value })}
                    className={`w-full rounded-lg px-2.5 py-2 sm:p-2.5 text-xs transition-colors focus:outline-none ${
                      isLight
                        ? "bg-white border border-[#d8e8dc] text-slate-800 focus:border-emerald-500 shadow-xs"
                        : "bg-slate-900 border border-slate-700 text-white focus:border-cyan-500"
                    }`}
                  />
                </div>
              </div>

              {/* Camera Location & Instance Type */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={`text-[11px] font-semibold block mb-1 ${isLight ? "text-slate-600" : "text-slate-400"}`}>
                    Physical Location / Zone
                  </label>
                  <input
                    type="text"
                    value={newCam.location}
                    onChange={e => setNewCam({ ...newCam, location: e.target.value })}
                    className={`w-full rounded-lg px-2.5 py-2 sm:p-2.5 text-xs transition-colors focus:outline-none ${
                      isLight
                        ? "bg-white border border-[#d8e8dc] text-slate-800 focus:border-emerald-500 shadow-xs"
                        : "bg-slate-900 border border-slate-700 text-white focus:border-cyan-500"
                    }`}
                  />
                </div>
                <div>
                    <label className={`text-[11px] font-semibold block mb-1 ${isLight ? "text-slate-600" : "text-slate-400"}`}>
                      Instance Type
                  </label>
                  <select
                      value={newCam.camera_type}
                      onChange={e => setNewCam({ ...newCam, camera_type: e.target.value })}
                    className={`w-full rounded-lg px-2.5 py-2 sm:p-2.5 text-xs transition-colors focus:outline-none ${
                      isLight
                        ? "bg-white border border-[#d8e8dc] text-slate-800 focus:border-emerald-500 shadow-xs"
                        : "bg-slate-900 border border-slate-700 text-white focus:border-cyan-500"
                    }`}
                  >
                    <option value="Entrance">Entrance</option>
                    <option value="Exit">Exit</option>
                  </select>
                </div>
              </div>

              <label className="block">
                <span className={`text-[11px] font-semibold block mb-1 ${isLight ? "text-slate-600" : "text-slate-400"}`}>Source Stream Type</span>
                <select
                  value="RTSP"
                  disabled
                  className={`w-full rounded-lg px-2.5 py-2 sm:p-2.5 text-xs ${isLight ? "bg-slate-100 border border-[#d8e8dc] text-slate-700" : "bg-slate-900 border border-slate-700 text-slate-300"}`}
                >
                  <option value="RTSP">RTSP</option>
                </select>
              </label>

              {/* Stream URL */}
              <div>
                <label className={`text-[11px] font-semibold block mb-1 ${isLight ? "text-slate-600" : "text-slate-400"}`}>
                  Stream Address / RTSP URL
                </label>
                <input
                  type="text"
                  value={newCam.stream_url}
                  onChange={e => {
                    const streamUrl = e.target.value;
                    setNewCam(prev => ({
                      ...prev,
                      stream_url: streamUrl,
                      ...(streamUrl.trim().toLowerCase().startsWith("rtsp://") ? { source_type: "RTSP" } : {})
                    }));
                  }}
                  className={`w-full rounded-lg px-2.5 py-2 sm:p-2.5 text-xs font-mono transition-colors focus:outline-none ${
                    isLight
                      ? "bg-white border border-[#d8e8dc] text-slate-800 focus:border-emerald-500 shadow-xs"
                      : "bg-slate-900 border border-slate-700 text-white focus:border-cyan-500"
                  }`}
                />
              </div>

              {/* Protected credentials note */}
              <div className={`p-3 rounded-lg border text-[11px] flex items-center gap-2 ${
                isLight
                  ? "bg-slate-50 border-slate-200 text-slate-600"
                  : "bg-slate-900/80 border-slate-800 text-slate-400"
              }`}>
                <Lock className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>
                  Camera credentials and stream endpoints are encrypted and isolated in independent AI worker processes (PRD Section 4.2).
                </span>
              </div>

              {/* Modal Action Buttons */}
              <div className={`flex flex-col-reverse sm:flex-row sm:justify-end gap-2 sm:gap-3 pt-3 border-t ${
                isLight ? "border-slate-100" : "border-slate-800"
              }`}>
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className={`min-h-11 sm:min-h-0 justify-center px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
                    isLight
                      ? "bg-slate-100 hover:bg-slate-200 text-slate-700"
                      : "btn-secondary"
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newCam.site_id}
                  className={`min-h-11 sm:min-h-0 justify-center px-5 py-2 rounded-xl text-xs font-bold transition-all shadow-sm ${
                    !newCam.site_id
                      ? "opacity-50 cursor-not-allowed bg-slate-400 text-white"
                      : isLight
                        ? "bg-[#3cb779] hover:bg-[#32a76c] text-white shadow-emerald-500/20"
                        : "btn-primary"
                  }`}
                >
                  Register Camera & Launch AI Worker
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
