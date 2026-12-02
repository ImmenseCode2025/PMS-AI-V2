import React, { useState, useEffect } from "react";
import {
  ShieldCheck,
  CheckCircle2,
} from "lucide-react";
import { getAuditLogs } from "../api";
import TablePagination from "../components/TablePagination";

export default function AuditLogsView() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState("");
  const [resourceFilter, setResourceFilter] = useState("");
  const [page, setPage] = useState(0);
  const pageSize = 10;
  const visibleLogs = logs.slice(page * pageSize, (page + 1) * pageSize);

  const loadLogs = async () => {
    try {
      const params = {};
      if (actionFilter) params.action = actionFilter;
      if (resourceFilter) params.resource_type = resourceFilter;
      const data = await getAuditLogs(params);
      setLogs(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(0);
    loadLogs();
  }, [actionFilter, resourceFilter]);

  return (
    <div className="space-y-6">
      {/* Title & Security Banner */}
      <div className="glass-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">System Security & Immutable Audit Logs</h2>
              <p className="text-xs text-slate-400">
                Traceable audit trail of user access, AI configuration publications, camera worker controls, and corrections.
              </p>
            </div>
          </div>

          <span className="badge badge-emerald text-xs">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Cryptographic Integrity Enforced
          </span>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Filter by Resource</label>
            <select
              value={resourceFilter}
              onChange={e => setResourceFilter(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="">All Resources</option>
              <option value="AIConfiguration">AIConfiguration</option>
              <option value="Camera">Camera</option>
              <option value="Site">Site</option>
              <option value="ParkingTicket">ParkingTicket</option>
              <option value="VehicleEvent">VehicleEvent</option>
              <option value="User">User</option>
            </select>
          </div>

          <div>
            <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Filter by Action</label>
            <select
              value={actionFilter}
              onChange={e => setActionFilter(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="">All Actions</option>
              <option value="AI_CONFIG_PUBLISH">AI_CONFIG_PUBLISH</option>
              <option value="AI_CONFIG_ROLLBACK">AI_CONFIG_ROLLBACK</option>
              <option value="CAMERA_REGISTER">CAMERA_REGISTER</option>
              <option value="CAMERA_WORKER_START">CAMERA_WORKER_START</option>
              <option value="TICKET_RECONCILIATION_RUN">TICKET_RECONCILIATION_RUN</option>
              <option value="EVENT_REVIEW_UPDATE">EVENT_REVIEW_UPDATE</option>
              <option value="AUTH_LOGIN_SUCCESS">AUTH_LOGIN_SUCCESS</option>
            </select>
          </div>
        </div>
      </div>

      {/* Audit Log Table */}
      <div className="glass-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="pms-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Actor & Role</th>
                <th>Action Taken</th>
                <th>Resource Target</th>
                <th>Target ID</th>
                <th>Outcome</th>
                <th>Details Payload</th>
              </tr>
            </thead>
            <tbody>
              {logs.length === 0 ? (
                <tr>
                  <td colSpan="7" className="text-center py-10 text-slate-500">
                    No audit records found matching filters.
                  </td>
                </tr>
              ) : (
                visibleLogs.map(log => (
                  <tr key={log.id}>
                    <td className="text-slate-400 font-mono text-xs">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-slate-800 flex items-center justify-center text-[10px] text-cyan-400 font-bold">
                          {log.actor_name?.charAt(0) || "S"}
                        </div>
                        <div>
                          <p className="font-semibold text-slate-200 text-xs">{log.actor_name}</p>
                          <p className="text-[10px] text-slate-500">{log.actor_role}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="font-mono text-cyan-300 font-bold text-xs bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                        {log.action}
                      </span>
                    </td>
                    <td className="font-semibold text-slate-300">{log.resource_type}</td>
                    <td className="font-mono text-slate-400 text-xs">#{log.resource_id || "—"}</td>
                    <td>
                      <span className={`badge ${log.outcome === "Success" ? "badge-emerald" : "badge-rose"}`}>
                        {log.outcome}
                      </span>
                    </td>
                    <td className="font-mono text-[11px] text-slate-400 max-w-xs truncate" title={log.details}>
                      {log.details || "{}"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination page={page} pageSize={pageSize} total={logs.length} onPageChange={setPage} />
      </div>
    </div>
  );
}
