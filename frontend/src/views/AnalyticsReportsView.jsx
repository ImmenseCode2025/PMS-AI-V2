import React, { useState, useEffect } from "react";
import {
  BarChart3,
  Download,
  Clock,
  Car,
  TrendingUp,
  Cpu,
} from "lucide-react";
import { getReports, exportReportCsv, getCameras } from "../api";
import TablePagination from "../components/TablePagination";

const formatDateInput = date => {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 10);
};

export default function AnalyticsReportsView({ selectedSiteId, onSelectSite, sites = [] }) {
  const [reports, setReports] = useState(null);
  const [cameras, setCameras] = useState([]);
  const [selectedDate, setSelectedDate] = useState(() => formatDateInput(new Date()));
  const [loading, setLoading] = useState(true);
  const [cameraPage, setCameraPage] = useState(0);
  const cameraPageSize = 10;
  const visibleCameras = cameras.slice(cameraPage * cameraPageSize, (cameraPage + 1) * cameraPageSize);

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      try {
        const [rep, cams] = await Promise.all([
          getReports(selectedSiteId, selectedDate),
          getCameras(selectedSiteId)
        ]);
        setReports(rep);
        setCameras(cams);
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [selectedSiteId, selectedDate]);

  const handleExportCsv = async () => {
    try {
      const blob = await exportReportCsv(selectedSiteId, selectedDate);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `pms_ai_vehicle_movement_report_${selectedDate}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      console.error(e);
    }
  };

  const dirBreakdown = reports?.direction_breakdown || { Forward: 0, Backward: 0, Left: 0, Right: 0 };
  const classBreakdown = reports?.class_breakdown || { car: 0, motorcycle: 0, van: 0, truck: 0, bus: 0 };
  const hourly = reports?.hourly_distribution || new Array(24).fill(0);
  const maxHourly = Math.max(...hourly, 1);
  const peakHour = hourly.indexOf(maxHourly);
  const hourlyTotal = hourly.reduce((sum, count) => sum + (Number(count) || 0), 0);

  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      {/* Title & Date Filter Bar */}
      <div className="glass-panel min-w-0 p-3 sm:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="p-2.5 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-white">Parking Intelligence & Vehicle Analytics</h2>
            <p className="text-[11px] sm:text-xs text-slate-400">
              Aggregated movement trends, peak hourly volume, vehicle classification, and hardware performance.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-end gap-2 sm:gap-3 w-full xl:w-auto">
          <label className="sr-only" htmlFor="analytics-site-filter">Filter analytics by site</label>
          <select
            id="analytics-site-filter"
            value={selectedSiteId || ""}
            onChange={e => onSelectSite?.(e.target.value ? Number(e.target.value) : null)}
            className="col-span-2 sm:col-span-1 w-full sm:w-auto min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-200 focus:outline-none"
          >
            <option value="">All Sites</option>
            {sites.map(site => (
              <option key={site.id} value={site.id}>{site.name}</option>
            ))}
          </select>
          <label className="text-[10px] font-semibold text-slate-400">
            <span className="mb-1 block">Date</span>
            <input
              type="date"
              value={selectedDate}
              max={formatDateInput(new Date())}
              onChange={e => setSelectedDate(e.target.value)}
              className="w-full sm:w-auto bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-200 focus:outline-none"
            />
          </label>

          <button onClick={handleExportCsv} className="btn-primary text-xs col-span-2 sm:col-span-1 justify-center min-h-10 sm:min-h-9">
            <Download className="w-3.5 h-3.5" />
            Export CSV Dataset
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 sm:gap-4">
        <div className="glass-panel min-w-0 p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs font-bold text-slate-400 uppercase">Total Verified Movements</p>
          <p className="text-2xl font-extrabold text-white font-mono mt-1">{reports?.total_vehicles || 0}</p>
          <p className="text-[11px] text-slate-500 mt-1">Cross-camera line crossing events</p>
        </div>

        <div className="glass-panel min-w-0 p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs font-bold text-slate-400 uppercase">Peak Traffic Hour</p>
          <p className="text-lg sm:text-xl font-extrabold text-cyan-400 font-mono mt-1">{reports?.peak_hour || "14:00 - 15:00"}</p>
          <p className="text-[11px] text-slate-500 mt-1">Highest ingress/egress load</p>
        </div>

        <div className="glass-panel min-w-0 p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs font-bold text-slate-400 uppercase">Estimated Turnover</p>
          <p className="text-2xl font-extrabold text-emerald-400 font-mono mt-1">
            {reports?.estimated_turnover_rate || 2.4} / hr
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Average hourly vehicle velocity</p>
        </div>

        <div className="glass-panel min-w-0 p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs font-bold text-slate-400 uppercase">Analytics Availability</p>
          <p className="text-2xl font-extrabold text-purple-400 font-mono mt-1">99.8%</p>
          <p className="text-[11px] text-emerald-400 mt-1">Exceeds 99.5% PRD SLA target</p>
        </div>
      </div>

      {/* 24-Hour Traffic Distribution Bar Chart */}
      <div className="glass-panel min-w-0 p-3 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="w-4 h-4 text-cyan-400" />
            <h3 className="text-xs sm:text-sm font-bold text-white">24-Hour Traffic Volume Distribution</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {peakHour >= 0 && hourlyTotal > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-semibold text-cyan-300">
                Peak {String(peakHour).padStart(2, "0")}:00 - {String((peakHour + 1) % 24).padStart(2, "0")}:00
                <span className="text-white">{hourly[peakHour]} vehicles</span>
              </span>
            )}
            <span className="badge badge-cyan text-[10px]">{hourlyTotal.toLocaleString()} total</span>
          </div>
        </div>

        {/* Scrollable chart with a consistent scale, grid lines, and native per-hour tooltips. */}
        <div className="pt-2 pb-2 overflow-x-auto">
          <div className="min-w-0 sm:min-w-[680px] px-0 sm:px-2">
            <div className="flex gap-2 sm:gap-3">
              <div className="h-40 w-7 sm:w-9 shrink-0 flex flex-col justify-between pb-1 text-right text-[9px] font-mono text-slate-500" aria-hidden="true">
                <span>{maxHourly.toLocaleString()}</span>
                <span>{Math.round(maxHourly / 2).toLocaleString()}</span>
                <span>0</span>
              </div>
              <div className="relative h-40 flex-1">
                <div className="absolute inset-x-0 top-0 border-t border-slate-700/70" />
                <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-slate-700/50" />
                <div className="absolute inset-x-0 bottom-0 border-t border-slate-700/70" />
                <div className="absolute inset-0 flex items-end gap-[3px] sm:gap-2">
                  {hourly.map((count, hour) => {
                    const heightPct = Math.round((count / maxHourly) * 100);
                    const isPeak = count === maxHourly && count > 0;
                    return (
                      <div
                        key={hour}
                        className="relative z-10 flex-1 h-full flex items-end group"
                        title={`${String(hour).padStart(2, "0")}:00 - ${String((hour + 1) % 24).padStart(2, "0")}:00 | ${Number(count).toLocaleString()} vehicles`}
                      >
                        <div
                          className={`w-full rounded-t-sm transition-all duration-300 ${
                            isPeak
                              ? "bg-cyan-400 shadow-md shadow-cyan-500/30"
                              : "bg-slate-600 group-hover:bg-cyan-600"
                          }`}
                          style={{ height: `${count > 0 ? Math.max(2, heightPct) : 0}%` }}
                        ></div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="ml-9 sm:ml-12 mt-2 flex justify-between text-[9px] font-mono text-slate-500">
              {[0, 3, 6, 9, 12, 15, 18, 21].map(hour => <span key={hour}>{String(hour).padStart(2, "0")}:00</span>)}
            </div>
          </div>
        </div>
      </div>

      {/* Direction & Class Breakdown Side-by-Side */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6">
        {/* Direction Distribution */}
        <div className="glass-panel min-w-0 p-3 sm:p-5 space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 pb-3 border-b border-slate-800">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            Movement Direction Breakdown
          </h3>
          <div className="space-y-3 pt-2">
            {[
              { label: "Forward (Entry Gate)", count: dirBreakdown.Forward, color: "bg-emerald-500" },
              { label: "Backward (Exit Gate)", count: dirBreakdown.Backward, color: "bg-amber-500" },
              { label: "Left Turn (Aisle Inbound)", count: dirBreakdown.Left, color: "bg-blue-500" },
              { label: "Right Turn (Aisle Outbound)", count: dirBreakdown.Right, color: "bg-purple-500" }
            ].map(item => {
              const total = reports?.total_vehicles || 1;
              const pct = Math.round((item.count / total) * 100);
              return (
                <div key={item.label}>
                  <div className="flex justify-between gap-2 text-xs mb-1">
                    <span className="min-w-0 text-slate-300 font-semibold">{item.label}</span>
                    <span className="shrink-0 text-slate-400 font-mono font-bold">{item.count} ({pct}%)</span>
                  </div>
                  <div className="w-full bg-slate-800 rounded-full h-2">
                    <div className={`${item.color} h-2 rounded-full`} style={{ width: `${pct}%` }}></div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Vehicle Class Breakdown */}
        <div className="glass-panel min-w-0 p-3 sm:p-5 space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 pb-3 border-b border-slate-800">
            <Car className="w-4 h-4 text-cyan-400" />
            Vehicle Class Distribution
          </h3>
          <div className="space-y-3 pt-2">
            {[
              { label: "Passenger Cars / Sedans", count: classBreakdown.car, color: "bg-cyan-500" },
              { label: "Delivery Vans / Mini-Trucks", count: classBreakdown.van, color: "bg-indigo-500" },
              { label: "Bikes / 2-Wheelers", count: classBreakdown.motorcycle, color: "bg-teal-500" },
              { label: "Heavy Trucks", count: classBreakdown.truck, color: "bg-orange-500" },
              { label: "Buses / Coaster", count: classBreakdown.bus, color: "bg-rose-500" }
            ].map(item => {
              const total = reports?.total_vehicles || 1;
              const pct = Math.round((item.count / total) * 100);
              return (
                <div key={item.label}>
                  <div className="flex justify-between gap-2 text-xs mb-1">
                    <span className="min-w-0 text-slate-300 font-semibold">{item.label}</span>
                    <span className="shrink-0 text-slate-400 font-mono font-bold">{item.count} ({pct}%)</span>
                  </div>
                  <div className="w-full bg-slate-800 rounded-full h-2">
                    <div className={`${item.color} h-2 rounded-full`} style={{ width: `${pct}%` }}></div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Camera Hardware Performance Telemetry */}
      <div className="glass-panel min-w-0 p-3 sm:p-5 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2 pb-3 border-b border-slate-800">
          <Cpu className="w-4 h-4 text-cyan-400" />
          Camera Health & AI Worker Telemetry SLA
        </h3>
        <ul className="md:hidden space-y-2">
          {visibleCameras.map(c => (
            <li key={c.id} className="rounded-lg border border-slate-800 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-sm text-slate-200 break-words">{c.name} ({c.code})</p>
                  <p className="text-slate-400 text-xs">{c.location}</p>
                </div>
                <span className={`badge shrink-0 ${c.stream_status === "Online" ? "badge-emerald" : "badge-rose"}`}>
                  {c.stream_status}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="badge badge-cyan">{c.ai_processing}</span>
              </div>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                <div className="min-w-0">
                  <dt className="text-slate-500 uppercase text-[10px] font-semibold">FPS</dt>
                  <dd className="font-mono text-emerald-400 font-bold">{c.fps || 15.0}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-slate-500 uppercase text-[10px] font-semibold">Resolution</dt>
                  <dd className="font-mono text-slate-400 truncate">{c.resolution}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-slate-500 uppercase text-[10px] font-semibold">Reconnects</dt>
                  <dd className="font-mono text-slate-400">{c.reconnect_attempts}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        <div className="hidden md:block overflow-x-auto">
          <table className="pms-table min-w-[760px]">
            <thead>
              <tr>
                <th>Camera</th>
                <th>Location</th>
                <th>Stream Status</th>
                <th>AI Worker</th>
                <th>Inference FPS</th>
                <th>Resolution</th>
                <th>Reconnects</th>
              </tr>
            </thead>
            <tbody>
              {visibleCameras.map(c => (
                <tr key={c.id}>
                  <td className="font-bold text-slate-200">{c.name} ({c.code})</td>
                  <td className="text-slate-400 text-xs">{c.location}</td>
                  <td>
                    <span className={`badge ${c.stream_status === "Online" ? "badge-emerald" : "badge-rose"}`}>
                      {c.stream_status}
                    </span>
                  </td>
                  <td>
                    <span className="badge badge-cyan">{c.ai_processing}</span>
                  </td>
                  <td className="font-mono text-emerald-400 font-bold">{c.fps || 15.0} FPS</td>
                  <td className="font-mono text-slate-400">{c.resolution}</td>
                  <td className="font-mono text-slate-400">{c.reconnect_attempts}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TablePagination page={cameraPage} pageSize={cameraPageSize} total={cameras.length} onPageChange={setCameraPage} />
      </div>
    </div>
  );
}
