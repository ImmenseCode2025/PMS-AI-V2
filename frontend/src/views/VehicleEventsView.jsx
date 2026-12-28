import React, { useState, useEffect } from "react";
import {
  History,
  Eye,
  Car,
  ChevronLeft,
  ChevronRight,
  FileText
} from "lucide-react";
import { getEvents, reviewEvent, getCameras, evidenceUrl } from "../api";
import { VEHICLE_CLASSES, vehicleLabel } from "../lib/vehicleClasses";
import CorrectVehicleType from "../components/CorrectVehicleType";

export default function VehicleEventsView({ selectedSiteId }) {
  const [events, setEvents] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const [hasNextPage, setHasNextPage] = useState(false);

  // Filters
  const [filterCamera, setFilterCamera] = useState("");
  const [filterDirection, setFilterDirection] = useState("");
  const [filterClass, setFilterClass] = useState("");
  const [filterStatus, setFilterStatus] = useState("");

  // Inspection Drawer
  const [inspectedEvent, setInspectedEvent] = useState(null);
  const [reviewStatus, setReviewStatus] = useState("Reviewed");
  const [reviewNotes, setReviewNotes] = useState("");

  const loadEvents = async () => {
    setLoading(true);
    try {
      const params = {};
      if (selectedSiteId) params.site_id = selectedSiteId;
      if (filterCamera) params.camera_id = filterCamera;
      if (filterDirection) params.direction = filterDirection;
      if (filterClass) params.vehicle_class = filterClass;
      if (filterStatus) params.review_status = filterStatus;
      params.limit = pageSize + 1;
      params.offset = page * pageSize;

      const data = await getEvents(params);
      setEvents(data.slice(0, pageSize));
      setHasNextPage(data.length > pageSize);
      const cams = await getCameras(selectedSiteId);
      setCameras(cams);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvents();
  }, [selectedSiteId, filterCamera, filterDirection, filterClass, filterStatus, page, pageSize]);

  const handleSaveReview = async () => {
    if (!inspectedEvent) return;
    try {
      await reviewEvent(inspectedEvent.id, {
        review_status: reviewStatus,
        review_notes: reviewNotes
      });
      setInspectedEvent(null);
      loadEvents();
    } catch (err) {
      console.error(err);
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case "Reviewed":
        return <span className="badge badge-emerald">Reviewed</span>;
      case "Incorrect Classification":
        return <span className="badge badge-rose">Incorrect Classification</span>;
      case "Requires Investigation":
        return <span className="badge badge-amber">Requires Investigation</span>;
      default:
        return <span className="badge badge-slate">Unreviewed</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Title & Filter Bar */}
      <div className="glass-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Vehicle Movement Event History</h2>
              <p className="text-xs text-slate-400">
                Independent AI detection records with evidence snapshots and manual audit review workflows.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-400">Page {page + 1}:</span>
            <span className="text-sm font-bold text-cyan-400 font-mono">{events.length} events</span>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-800">
          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Camera</label>
            <select
              value={filterCamera}
              onChange={e => { setFilterCamera(e.target.value); setPage(0); }}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
            >
              <option value="">All Cameras</option>
              {cameras.map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Movement Direction</label>
            <select
              value={filterDirection}
              onChange={e => { setFilterDirection(e.target.value); setPage(0); }}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
            >
              <option value="">All Directions</option>
              <option value="Forward">Forward (Entry)</option>
              <option value="Backward">Backward (Exit)</option>
              <option value="Left">Left Turn</option>
              <option value="Right">Right Turn</option>
            </select>
          </div>

          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Vehicle Class</label>
            <select
              value={filterClass}
              onChange={e => { setFilterClass(e.target.value); setPage(0); }}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
            >
              <option value="">All Classes</option>
              {VEHICLE_CLASSES.map(({ key, label }) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Review Status</label>
            <select
              value={filterStatus}
              onChange={e => { setFilterStatus(e.target.value); setPage(0); }}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
            >
              <option value="">All Statuses</option>
              <option value="Unreviewed">Unreviewed</option>
              <option value="Reviewed">Reviewed</option>
              <option value="Incorrect Classification">Incorrect Classification</option>
              <option value="Requires Investigation">Requires Investigation</option>
            </select>
          </div>
        </div>
      </div>

      {/* Events Data Table */}
      <div className="glass-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="pms-table">
            <thead>
              <tr>
                <th>Event Code</th>
                <th>Camera & Location</th>
                <th>Vehicle Class</th>
                <th>Track ID</th>
                <th>Direction</th>
                <th>Confidence</th>
                <th>Timestamp</th>
                <th>Review Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="9" className="text-center py-10 text-slate-500">Loading events…</td>
                </tr>
              ) : events.length === 0 ? (
                <tr>
                  <td colSpan="9" className="text-center py-10 text-slate-500">
                    No vehicle events found matching criteria.
                  </td>
                </tr>
              ) : (
                events.map(ev => (
                  <tr key={ev.id} className="cursor-pointer" onClick={() => {
                    setInspectedEvent(ev);
                    setReviewStatus(ev.review_status || "Reviewed");
                    setReviewNotes(ev.review_notes || "");
                  }}>
                    <td className="font-mono text-cyan-400 font-bold">{ev.event_code}</td>
                    <td className="font-semibold text-slate-200">{ev.camera_name}</td>
                    <td>
                      <span className="capitalize font-bold text-slate-300 flex items-center gap-1.5">
                        <Car className="w-3.5 h-3.5 text-slate-400" />
                        {vehicleLabel(ev.vehicle_class)}
                      </span>
                    </td>
                    <td className="font-mono text-slate-400">#{ev.tracking_id}</td>
                    <td>
                      <span className={`badge ${
                        ev.direction === "Forward" ? "badge-emerald" :
                        ev.direction === "Backward" ? "badge-amber" : "badge-purple"
                      }`}>
                        {ev.direction}
                      </span>
                    </td>
                    <td className="font-mono text-emerald-400">{Math.round(ev.confidence * 100)}%</td>
                    <td className="text-slate-400 text-xs">
                      {new Date(ev.timestamp).toLocaleString()}
                    </td>
                    <td>{getStatusBadge(ev.review_status)}</td>
                    <td>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setInspectedEvent(ev);
                          setReviewStatus(ev.review_status || "Reviewed");
                          setReviewNotes(ev.review_notes || "");
                        }}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-cyan-400 transition-colors"
                        title="Inspect Evidence & Review"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 px-4 py-3 text-xs text-slate-400">
          <span>{loading ? "Loading…" : `${events.length} events on this page`}</span>
          <div className="flex items-center gap-2">
            <label htmlFor="event-page-size">Rows per page</label>
            <select
              id="event-page-size"
              value={pageSize}
              onChange={e => { setPageSize(Number(e.target.value)); setPage(0); }}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
            >
              {[25, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
            </select>
            <button
              type="button"
              onClick={() => setPage(current => Math.max(0, current - 1))}
              disabled={page === 0 || loading}
              className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-slate-200 disabled:opacity-40"
            >
              <span className="flex items-center gap-1"><ChevronLeft className="h-3.5 w-3.5" /> Previous</span>
            </button>
            <span className="min-w-16 text-center">Page {page + 1}</span>
            <button
              type="button"
              onClick={() => setPage(current => current + 1)}
              disabled={!hasNextPage || loading}
              className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-slate-200 disabled:opacity-40"
            >
              <span className="flex items-center gap-1">Next <ChevronRight className="h-3.5 w-3.5" /></span>
            </button>
          </div>
        </div>
      </div>

      {/* Event Review & Evidence Modal */}
      {inspectedEvent && (
        <div className="modal-overlay" onClick={() => setInspectedEvent(null)}>
          <div className="modal-content p-6 max-w-3xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <FileText className="w-5 h-5 text-cyan-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">Event Inspection: {inspectedEvent.event_code}</h3>
                  <p className="text-[11px] text-slate-400">Captured at {inspectedEvent.camera_name}</p>
                </div>
              </div>
              <button onClick={() => setInspectedEvent(null)} className="text-slate-400 hover:text-white font-bold">✕</button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-5">
              {/* Snapshot image */}
              <div>
                <p className="text-xs font-bold text-slate-300 mb-2">Evidence Snapshot</p>
                <div className="rounded-xl overflow-hidden border border-slate-800 bg-black aspect-video flex items-center justify-center">
                  {inspectedEvent.snapshot_url ? (
                    <img
                      src={evidenceUrl(inspectedEvent.snapshot_url)}
                      alt="Event snapshot"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center text-slate-500 text-xs">
                      Synthetic Historical Event (Snapshot simulated)
                    </div>
                  )}
                </div>
                <div className="mt-3 p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-1 text-xs">
                  <div className="flex justify-between text-slate-400">
                    <span>Tracking ID:</span>
                    <span className="font-mono text-slate-200">#{inspectedEvent.tracking_id}</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Detection Model:</span>
                    <span className="font-mono text-cyan-400">YOLOE {vehicleLabel(inspectedEvent.vehicle_class)} ({Math.round(inspectedEvent.confidence*100)}% conf)</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Movement Direction:</span>
                    <span className="text-emerald-400 font-bold">{inspectedEvent.direction}</span>
                  </div>
                </div>
              </div>

              {/* Review & Annotation Form */}
              <div className="space-y-4">
                <CorrectVehicleType
                  eventId={inspectedEvent.id}
                  currentType={inspectedEvent.vehicle_class}
                  onCorrected={res => {
                    setReviewStatus(res.changed ? "Incorrect Classification" : "Reviewed");
                    loadEvents();
                  }}
                />

                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">Audit Review Status</label>
                  <select
                    value={reviewStatus}
                    onChange={e => setReviewStatus(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="Reviewed">Reviewed (Verified Correct)</option>
                    <option value="Incorrect Classification">Incorrect Classification</option>
                    <option value="Requires Investigation">Requires Investigation</option>
                    <option value="Unreviewed">Unreviewed</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">Reviewer Notes & Annotations</label>
                  <textarea
                    rows="4"
                    value={reviewNotes}
                    onChange={e => setReviewNotes(e.target.value)}
                    placeholder="Enter notes on vehicle trajectory, manual plate check, or reason for correction..."
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg p-3 text-xs text-white focus:outline-none focus:border-cyan-500"
                  ></textarea>
                </div>

                <div className="p-3 rounded-lg bg-cyan-950/40 border border-cyan-500/30 text-[11px] text-cyan-200">
                  Review annotations, status updates and vehicle-type corrections are recorded in audit history, including the type the AI originally detected.
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button onClick={() => setInspectedEvent(null)} className="btn-secondary">Cancel</button>
                  <button onClick={handleSaveReview} className="btn-primary">Save Review Annotation</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
