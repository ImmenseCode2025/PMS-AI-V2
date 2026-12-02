import React, { useState, useEffect } from "react";
import {
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Clock,
  Camera,
} from "lucide-react";
import { getAlerts, acknowledgeAlert, resolveAlert } from "../api";
import TablePagination from "../components/TablePagination";

export default function AlertsView({ selectedSiteId, currentTheme = "dark" }) {
  const isLight = currentTheme === "light";
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [resolveModalAlert, setResolveModalAlert] = useState(null);
  const [resolveNotes, setResolveNotes] = useState("");
  const [page, setPage] = useState(0);
  const pageSize = 10;
  const visibleAlerts = alerts.slice(page * pageSize, (page + 1) * pageSize);

  const loadAlerts = async () => {
    try {
      const params = {};
      if (selectedSiteId) params.site_id = selectedSiteId;
      if (statusFilter) params.status = statusFilter;
      if (severityFilter) params.severity = severityFilter;

      const data = await getAlerts(params);
      setAlerts(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(0);
    loadAlerts();
  }, [selectedSiteId, statusFilter, severityFilter]);

  const handleAcknowledge = async (id) => {
    try {
      await acknowledgeAlert(id);
      loadAlerts();
    } catch (e) {
      console.error(e);
    }
  };

  const handleResolve = async () => {
    if (!resolveModalAlert) return;
    try {
      await resolveAlert(resolveModalAlert.id, resolveNotes);
      setResolveModalAlert(null);
      setResolveNotes("");
      loadAlerts();
    } catch (e) {
      console.error(e);
    }
  };

  const getSeverityBadge = (sev) => {
    switch (sev) {
      case "Critical":
        return <span className="badge badge-rose">Critical</span>;
      case "High":
        return <span className="badge badge-rose">High</span>;
      case "Medium":
        return <span className="badge badge-amber">Medium</span>;
      default:
        return <span className="badge badge-cyan">Low</span>;
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Title & Filter Bar */}
      <div className="glass-panel p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Alerts, Stream Faults & Notifications</h2>
              <p className="text-xs text-slate-400">
                Operational incident detection: stream disconnects, worker FPS drops, frozen frames, and ticket discrepancies.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-400">Active Incident Count:</span>
            <span className="text-sm font-bold text-rose-400 font-mono">
              {alerts.filter(a => a.status === "Active").length}
            </span>
          </div>
        </div>

        {/* Filter controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Alert Status</label>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="w-full max-sm:min-h-10 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="">All Statuses (Active, Acknowledged, Resolved)</option>
              <option value="Active">Active (Needs Attention)</option>
              <option value="Acknowledged">Acknowledged</option>
              <option value="Resolved">Resolved</option>
            </select>
          </div>

          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Severity</label>
            <select
              value={severityFilter}
              onChange={e => setSeverityFilter(e.target.value)}
              className="w-full max-sm:min-h-10 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="">All Severities</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
        </div>
      </div>

      {/* Alerts Table */}
      <div className="glass-panel overflow-hidden">
        {/* Phones & tablets: stacked alert cards */}
        <div className="lg:hidden">
          {alerts.length === 0 ? (
            <p className="text-center py-10 px-4 text-xs text-slate-500">
              No operational alerts or stream warnings found.
            </p>
          ) : (
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3">
              {visibleAlerts.map(a => (
                <li key={a.id} className={`rounded-xl border p-3 space-y-2 min-w-0 ${isLight ? "bg-white border-slate-200" : "bg-slate-900/40 border-slate-800"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 font-bold text-sm text-slate-200">
                      <AlertCircle className={`w-4 h-4 shrink-0 ${
                        a.severity === "Critical" || a.severity === "High" ? "text-rose-400" : "text-amber-400"
                      }`} />
                      <span className="break-words">{a.alert_type}</span>
                    </div>
                    <div className="shrink-0">{getSeverityBadge(a.severity)}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span className="flex items-center gap-1 min-w-0">
                      <Camera className="w-3.5 h-3.5 shrink-0" />
                      <span className="text-slate-300 break-words">{a.camera_name || a.site_name || "System"}</span>
                    </span>
                    <span className="flex items-center gap-1 whitespace-nowrap">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      {new Date(a.created_at).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 break-words">{a.message}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className={`badge ${
                      a.status === "Active" ? "badge-rose" :
                      a.status === "Acknowledged" ? "badge-amber" : "badge-emerald"
                    }`}>
                      {a.status}
                    </span>
                    {a.status !== "Resolved" && (
                      <div className="flex items-center gap-2 max-sm:w-full">
                        {a.status === "Active" && (
                          <button
                            onClick={() => handleAcknowledge(a.id)}
                            className={`max-sm:flex-1 min-h-10 px-3 py-1.5 rounded-lg border text-xs font-semibold ${isLight ? "bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300" : "bg-slate-800 hover:bg-slate-700 text-amber-300 border-slate-700"}`}
                          >
                            Acknowledge
                          </button>
                        )}
                        <button
                          onClick={() => { setResolveModalAlert(a); setResolveNotes(""); }}
                          className={`max-sm:flex-1 min-h-10 px-3 py-1.5 rounded-lg border text-xs font-semibold ${isLight ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300" : "bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-200 border-emerald-500/40"}`}
                        >
                          Resolve
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Desktop: full table */}
        <div className="hidden lg:block overflow-x-auto">
          <table className="pms-table">
            <thead>
              <tr>
                <th>Alert Type</th>
                <th>Camera / Site</th>
                <th>Severity</th>
                <th>Message Details</th>
                <th>Created At</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {alerts.length === 0 ? (
                <tr>
                  <td colSpan="7" className="text-center py-10 text-slate-500">
                    No operational alerts or stream warnings found.
                  </td>
                </tr>
              ) : (
                visibleAlerts.map(a => (
                  <tr key={a.id}>
                    <td className="font-bold text-slate-200 flex items-center gap-2">
                      <AlertCircle className={`w-4 h-4 ${
                        a.severity === "Critical" || a.severity === "High" ? "text-rose-400" : "text-amber-400"
                      }`} />
                      <span>{a.alert_type}</span>
                    </td>
                    <td className="text-xs text-slate-300">
                      {a.camera_name || a.site_name || "System"}
                    </td>
                    <td>{getSeverityBadge(a.severity)}</td>
                    <td className="text-xs text-slate-300 max-w-xs">{a.message}</td>
                    <td className="text-xs text-slate-400">
                      {new Date(a.created_at).toLocaleTimeString()}
                    </td>
                    <td>
                      <span className={`badge ${
                        a.status === "Active" ? "badge-rose" :
                        a.status === "Acknowledged" ? "badge-amber" : "badge-emerald"
                      }`}>
                        {a.status}
                      </span>
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        {a.status === "Active" && (
                          <button
                            onClick={() => handleAcknowledge(a.id)}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 text-xs font-semibold"
                          >
                            Acknowledge
                          </button>
                        )}
                        {a.status !== "Resolved" && (
                          <button
                            onClick={() => { setResolveModalAlert(a); setResolveNotes(""); }}
                            className="px-2 py-1 rounded bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-200 border border-emerald-500/40 text-xs font-semibold"
                          >
                            Resolve
                          </button>
                        )}
                        {a.status === "Resolved" && (
                          <span className="text-[11px] text-slate-500 italic">Resolved</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination page={page} pageSize={pageSize} total={alerts.length} onPageChange={setPage} />
      </div>

      {/* Resolve Incident Modal */}
      {resolveModalAlert && (
        <div className="modal-overlay" onClick={() => setResolveModalAlert(null)}>
          <div className="modal-content p-4 sm:p-6 max-w-lg" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                Resolve Alert: {resolveModalAlert.alert_type}
              </h3>
              <button onClick={() => setResolveModalAlert(null)} className="shrink-0 max-sm:min-w-10 max-sm:min-h-10 text-slate-400 hover:text-white font-bold">✕</button>
            </div>

            <div className="mt-4 space-y-4">
              <p className="text-xs text-slate-300 bg-slate-900 p-3 rounded-lg border border-slate-800">
                {resolveModalAlert.message}
              </p>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1.5">Resolution Notes</label>
                <textarea
                  rows="3"
                  value={resolveNotes}
                  onChange={e => setResolveNotes(e.target.value)}
                  placeholder="e.g. Camera reconnected successfully, switch port power-cycled..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                ></textarea>
              </div>

              <div className="flex max-sm:flex-col-reverse justify-end gap-3 pt-2">
                <button onClick={() => setResolveModalAlert(null)} className="btn-secondary max-sm:justify-center max-sm:min-h-10">Cancel</button>
                <button onClick={handleResolve} className="btn-success max-sm:justify-center max-sm:min-h-10">Mark Incident Resolved</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
