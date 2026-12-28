import React, { useState, useEffect, useRef } from "react";
import {
  Search,
  RefreshCw,
  AlertOctagon,
  Car,
  ShieldAlert,
  Download,
  Camera,
  Eye,
  X,
  ExternalLink,
} from "lucide-react";
import confetti from "canvas-confetti";
import { VEHICLE_CLASSES, canonicalClass, vehicleLabel } from "../lib/vehicleClasses";
import CorrectVehicleType from "../components/CorrectVehicleType";
import HourlyTrendChart, { hourLabel } from "../components/HourlyTrendChart";
import {
  getTickets,
  getReconciliation,
  runReconciliation,
  syncTickets,
  getSites,
  connectWebSocket,
  evidenceUrl
} from "../api";

const OTHER_TYPE = "__other__";
const KNOWN_TYPES = new Set(VEHICLE_CLASSES.map(c => c.key));
// Types the detector does not report (bicycle) only show when older tickets have them.
const DETECTABLE_KEYS = new Set(VEHICLE_CLASSES.filter(c => c.detectable).map(c => c.key));

const getPakistanDate = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());

export default function ParkingTicketsView({ selectedSiteId, currentTheme = "dark" }) {
  const isLight = currentTheme === "light";
  const [tickets, setTickets] = useState([]);
  const [filteredTickets, setFilteredTickets] = useState([]);
  const [sites, setSites] = useState([]);
  const [reconciliation, setReconciliation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reconciling, setReconciling] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedSiteFilter, setSelectedSiteFilter] = useState(selectedSiteId || "");
  const [vehicleTypeFilter, setVehicleTypeFilter] = useState("");
  const [directionFilter, setDirectionFilter] = useState("");
  const [hourFilter, setHourFilter] = useState("");
  const [startDate, setStartDate] = useState(getPakistanDate);
  const [endDate, setEndDate] = useState(getPakistanDate);
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [selectedTicketForImage, setSelectedTicketForImage] = useState(null);
  const ticketFilters = useRef({});

  ticketFilters.current = {
    ...(selectedSiteFilter ? { site_id: selectedSiteFilter } : {}),
    ...(search ? { search } : {}),
    ...(vehicleTypeFilter ? { vehicle_type: vehicleTypeFilter } : {}),
    ...(directionFilter ? { ticket_type: directionFilter } : {}),
    ...(hourFilter !== "" ? { hour: hourFilter } : {}),
    ...(startDate ? { start_date: startDate } : {}),
    ...(endDate ? { end_date: endDate } : {}),
    limit: pageSize === 0 ? 0 : pageSize + 1,
    offset: pageSize === 0 ? 0 : page * pageSize
  };

  const loadTickets = async () => {
    setLoading(true);
    try {
      const filters = ticketFilters.current;
      const [pageData, allFilteredTickets] = await Promise.all([
        getTickets(filters),
        getTickets({ ...filters, limit: 0, offset: 0 })
      ]);
      setTickets(pageSize === 0 ? pageData : pageData.slice(0, pageSize));
      setHasNextPage(pageSize > 0 && pageData.length > pageSize);
      setFilteredTickets(allFilteredTickets);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const loadSites = async () => {
    try {
      const sts = await getSites();
      setSites(sts);
    } catch (e) {
      console.error("Failed to load parking sites", e);
    }
  };

  // The AI check summary covers the dates chosen on the page (the server caches it
  // briefly and runs one check at a time), so it is fetched only when the site or
  // dates change, not after every correction.
  const loadReconciliation = async () => {
    try {
      const recon = await getReconciliation(selectedSiteFilter || null, startDate || null, endDate || null);
      if (recon?.busy && reconciliation) return; // another check is running: keep what is shown
      setReconciliation(recon);
    } catch (e) {
      console.error("Failed to load ticket reconciliation", e);
    }
  };

  const loadMetadata = () => Promise.all([loadSites(), loadReconciliation()]);

  const loadData = () => Promise.all([loadTickets(), loadMetadata()]);

  useEffect(() => {
    loadTickets();
  }, [selectedSiteFilter, search, vehicleTypeFilter, directionFilter, hourFilter, startDate, endDate, page, pageSize]);

  useEffect(() => {
    loadSites();
  }, [selectedSiteFilter]);

  useEffect(() => {
    loadReconciliation();
  }, [selectedSiteFilter, startDate, endDate]);

  useEffect(() => {
    const ws = connectWebSocket(msg => {
      if (msg.type === "VEHICLE_EVENT" && msg.data?.ticket_id) {
        loadTickets().catch(err => console.error("Failed to refresh generated tickets", err));
      }
    });
    return () => ws.close();
  }, []);

  const handleRunReconciliation = async () => {
    setReconciling(true);
    try {
      const res = await runReconciliation(selectedSiteFilter || null, startDate || null, endDate || null);
      setReconciliation(res.results);
      confetti({ particleCount: 50, spread: 45 });
      loadTickets();
    } catch (e) {
      console.error(e);
      window.alert(e?.message || "The AI check could not run. Please try again in a moment.");
    } finally {
      setReconciling(false);
    }
  };

  const handleSyncPMS = async () => {
    try {
      await syncTickets(selectedSiteFilter || null);
      loadData();
    } catch (e) {
      console.error(e);
    }
  };

  const formatDate = dateStr => {
    if (!dateStr) return "-";
    const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(dateStr);
    const d = new Date(hasTimezone ? dateStr : `${dateStr}Z`);
    if (Number.isNaN(d.getTime())) return "-";
    return new Intl.DateTimeFormat("en-PK", {
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true
    }).format(d);
  };

  // The API lists at most a few hundred discrepancies; discrepancy_count is the true total.
  const discrepanciesCount = reconciliation?.discrepancy_count ?? reconciliation?.discrepancies?.length ?? 0;
  const selectedSiteName = sites.find(site => Number(site.id) === Number(selectedSiteFilter))?.name;
  const exitTicketCount = filteredTickets.filter(ticket =>
    (ticket.ticket_type || (ticket.exit_time ? "Exit" : "Entrance")).toLowerCase() === "exit"
  ).length;
  const filteredFeeTotal = filteredTickets.reduce((total, ticket) => total + (Number(ticket.amount) || 0), 0);
  // Every detector class, plus "Other" for manually entered types, so the
  // breakdown always adds up to the ticket total.
  const vehicleTypeLabels = [
    ...VEHICLE_CLASSES.map(({ label, key, color }) => [label, key, color]),
    ["Other", OTHER_TYPE, "#64748b"]
  ];
  const ticketTypeKey = ticket => {
    const key = canonicalClass(ticket.vehicle_type || "car");
    return KNOWN_TYPES.has(key) ? key : OTHER_TYPE;
  };
  const getTicketDirection = ticket =>
    (ticket.ticket_type || (ticket.exit_time ? "Exit" : "Entrance")).toLowerCase() === "exit"
      ? "Exit"
      : "Entrance";
  const entranceFeeTotal = filteredTickets
    .filter(ticket => getTicketDirection(ticket) === "Entrance")
    .reduce((total, ticket) => total + (Number(ticket.amount) || 0), 0);
  const vehicleTypeCounts = direction => {
    const directionTickets = filteredTickets.filter(ticket => getTicketDirection(ticket) === direction);
    return {
      total: directionTickets.length,
      types: vehicleTypeLabels.map(([label, key, color]) => ({
        key,
        label,
        color,
        count: directionTickets.filter(ticket => ticketTypeKey(ticket) === key).length
      }))
    };
  };
  const exportTicketsWithSummary = () => {
    const csvCell = value => {
      let text = String(value ?? "");
      if (/^[=+@\-]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const entranceCounts = vehicleTypeCounts("Entrance");
    const exitCounts = vehicleTypeCounts("Exit");
    const rows = [
      ["Parking Tickets Summary"],
      ["Site", selectedSiteName || "All Sites"],
      ["Date from", startDate || "All dates"],
      ["Date to", endDate || "All dates"],
      ["Hour", hourFilter !== "" ? hourLabel(Number(hourFilter)) : "All 24 hours"],
      ["Direction", directionFilter === "exit" ? "Exit vehicles" : directionFilter === "entrance" ? "Entry vehicles" : "All vehicles"],
      ["Total tickets", filteredTickets.length],
      ["Entrance tickets", filteredTickets.length - exitTicketCount],
      ["Exit tickets", exitTicketCount],
      ["Total fees (PKR)", filteredFeeTotal.toFixed(2)],
      [],
      ["Vehicle type", "Entrance", "Exit"],
      ...vehicleTypeLabels.map(([label], index) => [
        label,
        entranceCounts.types[index].count,
        exitCounts.types[index].count
      ]),
      [],
      ["Ticket Number", "Vehicle Plate", "Vehicle Type", "Site Name", "Cross Time", "Type", "Fee Amount (PKR)"],
      ...filteredTickets.map(ticket => [
        ticket.ticket_number,
        ticket.vehicle_registration || "N/A",
        vehicleLabel(ticket.vehicle_type),
        ticket.site_name || sites.find(site => Number(site.id) === Number(ticket.site_id))?.name || `Site #${ticket.site_id}`,
        formatDate(ticket.entry_time),
        getTicketDirection(ticket),
        (Number(ticket.amount) || 0).toFixed(2)
      ])
    ];
    const csv = rows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const blobUrl = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `parking-tickets-${getPakistanDate()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(blobUrl);
  };

  return (
    <div className="space-y-4">
      {/* 1. CLEAN HEADER & ACTION BAR */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={`text-xl font-black tracking-tight ${isLight ? "text-slate-900" : "text-white"}`}>
            Parking Tickets
          </h1>
        <p className={`text-xs ${isLight ? "text-slate-500" : "text-slate-400"}`}>
            Showing <strong>{tickets.length ? page * pageSize + 1 : 0}–{page * pageSize + tickets.length}</strong> tickets · Page <strong>{page + 1}</strong>
          </p>
        </div>

        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
          {/* Discrepancies Drawer Toggle */}
          <button
            onClick={() => setShowAiDrawer(!showAiDrawer)}
            className={`col-span-2 max-sm:min-h-10 max-sm:justify-center px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-colors ${
              showAiDrawer
                ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                : discrepanciesCount > 0
                  ? "bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-900/60 dark:text-rose-300"
                  : isLight
                    ? "bg-white text-slate-700 border-slate-200 hover:bg-slate-50 shadow-xs"
                    : "bg-slate-900 text-slate-300 border-slate-800 hover:text-white"
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5 text-emerald-600" />
            <span>AI Discrepancies ({discrepanciesCount})</span>
          </button>

          {/* Quick Sync with PMS */}
          <button
            onClick={handleSyncPMS}
            className={`max-sm:min-h-10 max-sm:justify-center whitespace-nowrap px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              isLight
                ? "bg-white text-slate-700 border-slate-200 hover:bg-slate-50 shadow-xs"
                : "bg-slate-900 text-slate-300 border-slate-800 hover:text-white"
            }`}
            title="Sync latest tickets from MySQL PMS"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-400" />
            <span>Sync PMS</span>
          </button>

          {/* Export CSV */}
          <button
            onClick={exportTicketsWithSummary}
            className={`max-sm:min-h-10 max-sm:justify-center whitespace-nowrap px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              isLight
                ? "bg-white text-slate-700 border-slate-200 hover:bg-slate-50 shadow-xs"
                : "bg-slate-900 text-slate-300 border-slate-800 hover:text-white"
            }`}
          >
            <Download className="w-3.5 h-3.5 text-slate-400" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 2. SINGLE UNIFIED FILTER TOOLBAR (Zero Redundancy) */}
      <div
        className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
          isLight ? "bg-white border-slate-200 shadow-xs" : "bg-slate-900 border-slate-800"
        }`}
      >
        <div className="grid grid-cols-2 gap-2 w-full sm:flex sm:flex-wrap sm:items-center sm:gap-2.5 sm:flex-1 sm:w-auto sm:min-w-[280px]">
          {/* Search Input */}
          <div className="relative col-span-2 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 max-sm:top-1/2 max-sm:-translate-y-1/2" />
            <input
              type="text"
              placeholder="Search plate or ticket..."
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(0); }}
              className={`w-full rounded-lg pl-8 pr-3 py-1.5 max-sm:min-h-9 text-xs focus:outline-none transition-colors ${
                isLight
                  ? "bg-slate-50 text-slate-800 border border-slate-200 focus:border-emerald-500"
                  : "bg-slate-800 text-white border border-slate-700 focus:border-cyan-500"
              }`}
            />
          </div>

          {/* Site Filter */}
          <select
            value={selectedSiteFilter}
            onChange={e => { setSelectedSiteFilter(e.target.value); setPage(0); }}
            className={`max-sm:w-full max-sm:min-w-0 max-sm:min-h-9 px-2.5 py-1.5 rounded-lg border text-xs font-semibold focus:outline-none cursor-pointer ${
              isLight
                ? "bg-slate-50 text-slate-700 border-slate-200"
                : "bg-slate-800 text-slate-300 border-slate-700"
            }`}
          >
            <option value="">All Sites</option>
            {sites.map(s => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          {/* Vehicle Type Filter */}
          <select
            value={vehicleTypeFilter}
            onChange={e => { setVehicleTypeFilter(e.target.value); setPage(0); }}
            className={`max-sm:w-full max-sm:min-w-0 max-sm:min-h-9 px-2.5 py-1.5 rounded-lg border text-xs font-semibold focus:outline-none cursor-pointer ${
              isLight
                ? "bg-slate-50 text-slate-700 border-slate-200"
                : "bg-slate-800 text-slate-300 border-slate-700"
            }`}
          >
            <option value="">All Vehicle Types</option>
            {VEHICLE_CLASSES.map(({ key, label }) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>

          {/* Entry / Exit Filter */}
          <select
            value={directionFilter}
            onChange={e => { setDirectionFilter(e.target.value); setPage(0); }}
            aria-label="Filter tickets by entry or exit"
            className={`max-sm:w-full max-sm:min-w-0 max-sm:min-h-9 px-2.5 py-1.5 rounded-lg border text-xs font-semibold focus:outline-none cursor-pointer ${
              isLight
                ? "bg-slate-50 text-slate-700 border-slate-200"
                : "bg-slate-800 text-slate-300 border-slate-700"
            }`}
          >
            <option value="">All Vehicles</option>
            <option value="entrance">Entry Vehicles</option>
            <option value="exit">Exit Vehicles</option>
          </select>

          {/* Hour Filter */}
          <select
            value={hourFilter}
            onChange={e => { setHourFilter(e.target.value); setPage(0); }}
            aria-label="Filter tickets by hour of the day"
            className={`max-sm:w-full max-sm:min-w-0 max-sm:min-h-9 px-2.5 py-1.5 rounded-lg border text-xs font-semibold focus:outline-none cursor-pointer ${
              isLight
                ? "bg-slate-50 text-slate-700 border-slate-200"
                : "bg-slate-800 text-slate-300 border-slate-700"
            }`}
          >
            <option value="">All 24 Hours</option>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={String(h)}>{hourLabel(h)}</option>
            ))}
          </select>

          <label className="flex min-w-0 max-sm:flex-col max-sm:items-stretch items-center gap-1.5 max-sm:gap-1 text-[10px] font-semibold text-slate-500">
            From
            <input
              type="date"
              value={startDate}
              max={endDate || undefined}
              onChange={event => { setStartDate(event.target.value); setPage(0); }}
              aria-label="Filter tickets from date"
              className={`max-sm:w-full max-sm:min-w-0 max-sm:min-h-9 rounded-lg border px-2 py-1.5 text-xs font-semibold focus:outline-none ${isLight ? "bg-slate-50 text-slate-700 border-slate-200" : "bg-slate-800 text-slate-300 border-slate-700"}`}
            />
          </label>
          <label className="flex min-w-0 max-sm:flex-col max-sm:items-stretch items-center gap-1.5 max-sm:gap-1 text-[10px] font-semibold text-slate-500">
            To
            <input
              type="date"
              value={endDate}
              min={startDate || undefined}
              onChange={event => { setEndDate(event.target.value); setPage(0); }}
              aria-label="Filter tickets through date"
              className={`max-sm:w-full max-sm:min-w-0 max-sm:min-h-9 rounded-lg border px-2 py-1.5 text-xs font-semibold focus:outline-none ${isLight ? "bg-slate-50 text-slate-700 border-slate-200" : "bg-slate-800 text-slate-300 border-slate-700"}`}
            />
          </label>

          {(search || selectedSiteFilter || vehicleTypeFilter || directionFilter || hourFilter !== "" || startDate || endDate) && (
            <button
              onClick={() => {
                setSearch("");
                setSelectedSiteFilter("");
                setVehicleTypeFilter("");
                setDirectionFilter("");
                setHourFilter("");
                setStartDate(getPakistanDate());
                setEndDate(getPakistanDate());
                setPage(0);
              }}
              className="col-span-2 max-sm:min-h-9 max-sm:text-left text-xs text-rose-500 hover:underline font-semibold ml-1"
            >
              Reset Filters
            </button>
          )}
        </div>

        {/* Run Reconciliation Trigger */}
        <button
          onClick={handleRunReconciliation}
          disabled={reconciling}
          className={`max-sm:w-full max-sm:min-h-10 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all shadow-xs ${
            isLight
              ? "bg-[#3cb779] hover:bg-[#32a76c] text-white"
              : "bg-cyan-600 hover:bg-cyan-500 text-white"
          }`}
        >
          {reconciling ? "Reconciling Stream..." : "Run AI Check"}
        </button>
      </div>

      {/* 3. AI RECONCILIATION SUMMARY (COLLAPSIBLE) */}
      {showAiDrawer && (
        <div
          className={`p-4 rounded-xl border space-y-3 transition-all ${
            isLight
              ? "bg-emerald-50/70 border-emerald-200 text-slate-800"
              : "bg-slate-900 border-emerald-500/40 text-slate-100"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-400 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-emerald-600" />
              Automated CCTV Crossing vs PMS Ticket Reconciliation
            </span>
            <span className="text-xs text-slate-500">Time window: ±10 mins</span>
          </div>

          {reconciliation?.start_date && (
            <p className="text-[11px] text-slate-500">
              AI check for {reconciliation.start_date === reconciliation.end_date
                ? reconciliation.start_date
                : `${reconciliation.start_date} to ${reconciliation.end_date}`}
              {reconciliation.busy ? " · another check is running, showing the last result" : ""}
            </p>
          )}
          {reconciliation && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-1 text-center">
              <div className="bg-white dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500 uppercase font-bold">Total Tickets</p>
                <p className="text-base font-bold font-mono text-slate-800 dark:text-white">
                  {reconciliation.total_tickets}
                </p>
              </div>
              <div className="bg-white dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500 uppercase font-bold">AI Camera Matched</p>
                <p className="text-base font-bold font-mono text-emerald-600">
                  {reconciliation.matched}
                </p>
              </div>
              <div className="bg-white dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500 uppercase font-bold">Review Required</p>
                <p className="text-base font-bold font-mono text-amber-600">
                  {reconciliation.review_required}
                </p>
              </div>
              <div className="bg-white dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500 uppercase font-bold">Discrepancies</p>
                <p className="text-base font-bold font-mono text-rose-600">
                  {discrepanciesCount}
                </p>
              </div>
            </div>
          )}

          {reconciliation?.discrepancies?.length > 0 && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 text-xs text-rose-800 dark:text-rose-300 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertOctagon className="w-3.5 h-3.5 text-rose-600" />
                Detected Operational Discrepancies:
              </p>
              {reconciliation.discrepancies.map((d, i) => (
                <p key={i} className="text-[11px] pl-5">
                  • {d.message}
                </p>
              ))}
              {discrepanciesCount > reconciliation.discrepancies.length && (
                <p className="text-[11px] pl-5 italic opacity-80">
                  Showing the first {reconciliation.discrepancies.length} of {discrepanciesCount} discrepancies.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {["Entrance", "Exit"].map(direction => {
          const breakdown = vehicleTypeCounts(direction);
          let accumulatedPercent = 0;
          const gradient = breakdown.total
            ? breakdown.types.map(({ count, color }) => {
                const start = accumulatedPercent;
                accumulatedPercent += count / breakdown.total * 100;
                return `${color} ${start}% ${accumulatedPercent}%`;
              }).join(", ")
            : "#334155 0% 100%";
          return (
            <section
              key={direction}
              className={`rounded-xl border p-4 ${
                isLight ? "bg-white border-slate-200 shadow-xs" : "bg-slate-900 border-slate-800"
              }`}
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <h2 className={`text-xs font-bold ${isLight ? "text-slate-700" : "text-slate-200"}`}>
                  {direction} vehicles by type
                </h2>
                <span className={`text-[10px] ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                  {direction === "Entrance" && (
                    <span className="ml-2 max-sm:ml-0 whitespace-nowrap text-sm font-extrabold text-amber-600 dark:text-amber-400">
                      Total Amount: PKR {entranceFeeTotal.toFixed(2)}
                    </span>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-3 sm:gap-5">
                <div
                  className="relative h-24 w-24 sm:h-32 sm:w-32 shrink-0 rounded-full"
                  style={{ background: `conic-gradient(${gradient})` }}
                  role="img"
                  aria-label={`${direction}: ${breakdown.total} tickets by vehicle type`}
                >
                  <div className={`absolute inset-[18%] flex flex-col items-center justify-center rounded-full ${
                    isLight ? "bg-white" : "bg-slate-900"
                  }`}>
                    <span className={`text-2xl leading-none font-black tabular-nums ${isLight ? "text-slate-900" : "text-white"}`}>
                      {breakdown.total}
                    </span>
                    <span className={`mt-1 text-[9px] font-semibold uppercase ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                      {direction}
                    </span>
                  </div>
                </div>
                {(() => {
                  // Types with tickets first (most first), then the rest dimmed;
                  // each column reads top to bottom.
                  const rows = breakdown.types
                    .filter(({ key, count }) => count > 0 || DETECTABLE_KEYS.has(key))
                    .sort((a, b) => b.count - a.count);
                  const half = Math.ceil(rows.length / 2);
                  const renderRow = ({ label, count, color }) => {
                    const share = breakdown.total ? Math.round(count / breakdown.total * 100) : 0;
                    return (
                      <div key={label} className={`flex items-center gap-2 text-[11px] ${count === 0 ? "opacity-40" : ""}`}>
                        <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} />
                        <span className={`min-w-0 flex-1 truncate ${isLight ? "text-slate-700" : "text-slate-200"}`}>{label}</span>
                        <span className={`w-6 sm:w-8 text-right font-bold tabular-nums ${isLight ? "text-slate-900" : "text-white"}`}>{count}</span>
                        <span className={`w-8 sm:w-9 text-right tabular-nums ${isLight ? "text-slate-500" : "text-slate-400"}`}>{share}%</span>
                      </div>
                    );
                  };
                  return (
                    <div className="min-w-0 flex-1 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 max-w-md">
                      <div className="min-w-0 space-y-1.5">{rows.slice(0, half).map(renderRow)}</div>
                      <div className="min-w-0 space-y-1.5">{rows.slice(half).map(renderRow)}</div>
                    </div>
                  );
                })()}
              </div>
            </section>
          );
        })}
      </div>

      {/* Hourly trend (all hours, or 5-minute steps inside the selected hour) */}
      <HourlyTrendChart
        tickets={filteredTickets}
        getDirection={getTicketDirection}
        hour={hourFilter}
        direction={directionFilter}
        multiDay={!startDate || !endDate || startDate !== endDate}
        isLight={isLight}
        onSelectHour={h => { setHourFilter(h); setPage(0); }}
      />

      {/* 4. CLEAN DATA TABLE */}
      <div
        className={`rounded-xl border overflow-hidden transition-colors ${
          isLight ? "bg-white border-slate-200 shadow-xs" : "bg-slate-900 border-slate-800"
        }`}
      >
        <div className={`flex items-center justify-between border-b px-4 py-2.5 ${
          isLight ? "border-slate-200 bg-slate-50" : "border-slate-800 bg-slate-950/60"
        }`}>
          <span className={`text-xs font-bold ${isLight ? "text-slate-700" : "text-slate-200"}`}>
            {selectedSiteName || "All Sites"}
          </span>
          <span className={`text-[11px] ${isLight ? "text-slate-500" : "text-slate-400"}`}>
            Parking Tickets
          </span>
        </div>
        {/* Phone layout: stacked ticket cards (table is shown from md up) */}
        <ul className="md:hidden">
          {loading ? (
            <li className="text-center py-12 text-slate-400 text-xs">Loading tickets…</li>
          ) : tickets.length === 0 ? (
            <li className="text-center py-12 px-4 text-slate-400 text-xs">
              No tickets found matching current search or filters.
            </li>
          ) : (
            tickets.map(t => {
              const siteObj = sites.find(s => Number(s.id) === Number(t.site_id));
              const snapshotSrc = t.snapshot_url
                ? (evidenceUrl(t.snapshot_url))
                : null;
              const isExit = (t.ticket_type || (t.exit_time ? "Exit" : "Entrance")).toLowerCase() === "exit";
              return (
                <li
                  key={t.id}
                  className={`flex gap-3 border-b px-3 py-3 last:border-b-0 ${isLight ? "border-slate-100" : "border-slate-800"}`}
                >
                  {snapshotSrc ? (
                    <button
                      type="button"
                      onClick={() => setSelectedTicketForImage(t)}
                      className="relative block w-16 h-12 shrink-0 rounded-md overflow-hidden border border-slate-700 focus:outline-none shadow-xs cursor-pointer"
                      title="Click to view crossing snapshot evidence"
                      aria-label={`View evidence for ${t.ticket_number}`}
                    >
                      <img
                        src={snapshotSrc}
                        alt={`Evidence for ${t.ticket_number}`}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                      <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 p-0.5">
                        <Eye className="w-3 h-3 text-white" />
                      </span>
                    </button>
                  ) : (
                    <div
                      className={`w-16 h-12 shrink-0 rounded-md border flex items-center justify-center ${
                        isLight ? "bg-slate-100 border-slate-200 text-slate-400" : "bg-slate-800/50 border-slate-700 text-slate-500"
                      }`}
                      title="No camera snapshot available"
                    >
                      <Camera className="w-4 h-4 opacity-60" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Car className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                        <span className={`truncate font-bold text-sm ${isLight ? "text-slate-800" : "text-slate-100"}`}>
                          {t.vehicle_registration || "N/A"}
                        </span>
                      </div>
                      <span className={`shrink-0 text-xs font-mono font-bold ${isLight ? "text-slate-900" : "text-white"}`}>
                        PKR {t.amount?.toFixed(2) || "0.00"}
                      </span>
                    </div>
                    <p className={`mt-0.5 truncate font-mono font-bold text-[11px] ${isLight ? "text-emerald-700" : "text-cyan-400"}`}>
                      {t.ticket_number}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className={`badge ${
                        isExit
                          ? (isLight ? "bg-red-100 text-red-800 border-red-300" : "bg-red-500/15 text-red-300 border-red-500/30")
                          : (isLight ? "bg-cyan-100 text-cyan-800 border-cyan-300" : "badge-cyan")
                      }`}>
                        {t.ticket_type || (t.exit_time ? "Exit" : "Entrance")}
                      </span>
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        isLight ? "border-slate-200 bg-slate-50 text-slate-700" : "border-slate-700 bg-slate-800 text-slate-300"
                      }`}>
                        {vehicleLabel(t.vehicle_type)}
                      </span>
                    </div>
                    <p className={`mt-1.5 truncate text-[11px] ${isLight ? "text-slate-600" : "text-slate-300"}`}>
                      {t.site_name || siteObj?.name || `Site #${t.site_id}`}
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono">{formatDate(t.entry_time)}</p>
                  </div>
                </li>
              );
            })
          )}
        </ul>
        <div className="hidden md:block overflow-x-auto">
          <table className="pms-table w-full">
            <thead>
              <tr className={isLight ? "bg-slate-50 text-slate-600 text-[11px]" : "text-[11px]"}>
                <th className="w-16">Evidence</th>
                <th>Ticket Number</th>
                <th>Vehicle Plate</th>
                <th>Vehicle Type</th>
                <th>Site Name</th>
                <th>Cross Time</th>
                <th>Type</th>
                <th>Fee Amount</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="8" className="text-center py-12 text-slate-400 text-xs">Loading tickets…</td>
                </tr>
              ) : tickets.length === 0 ? (
                <tr>
                  <td colSpan="8" className="text-center py-12 text-slate-400 text-xs">
                    No tickets found matching current search or filters.
                  </td>
                </tr>
              ) : (
                tickets.map(t => {
                  const siteObj = sites.find(s => Number(s.id) === Number(t.site_id));
                  const snapshotSrc = t.snapshot_url
                    ? (evidenceUrl(t.snapshot_url))
                    : null;

                  return (
                    <tr
                      key={t.id}
                      className={isLight ? "border-b border-slate-100 hover:bg-slate-50/60" : "hover:bg-slate-800/40"}
                    >
                      <td className="w-16 py-1.5 pl-3">
                        {snapshotSrc ? (
                          <button
                            type="button"
                            onClick={() => setSelectedTicketForImage(t)}
                            className="group relative block w-12 h-9 rounded-md overflow-hidden border border-slate-700 hover:border-cyan-400 focus:outline-none transition-all shadow-xs cursor-pointer"
                            title="Click to view crossing snapshot evidence"
                          >
                            <img
                              src={snapshotSrc}
                              alt={`Evidence for ${t.ticket_number}`}
                              className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-200"
                              loading="lazy"
                            />
                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                              <Eye className="w-3.5 h-3.5 text-white" />
                            </div>
                          </button>
                        ) : (
                          <div
                            className={`w-12 h-9 rounded-md border flex items-center justify-center ${
                              isLight ? "bg-slate-100 border-slate-200 text-slate-400" : "bg-slate-800/50 border-slate-700 text-slate-500"
                            }`}
                            title="No camera snapshot available"
                          >
                            <Camera className="w-3.5 h-3.5 opacity-60" />
                          </div>
                        )}
                      </td>
                      <td className={`font-mono font-bold text-xs ${isLight ? "text-emerald-700" : "text-cyan-400"}`}>
                        {t.ticket_number}
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <Car className="w-3.5 h-3.5 text-slate-400" />
                          <div>
                            <span className={`font-bold text-xs ${isLight ? "text-slate-800" : "text-slate-100"}`}>
                              {t.vehicle_registration || "N/A"}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className={`text-xs font-semibold uppercase ${isLight ? "text-slate-700" : "text-slate-300"}`}>
                        {vehicleLabel(t.vehicle_type)}
                      </td>
                      <td className={`text-xs ${isLight ? "text-slate-700" : "text-slate-300"}`}>
                        {t.site_name || siteObj?.name || `Site #${t.site_id}`}
                      </td>
                      <td className="text-xs text-slate-500 font-mono">
                        {formatDate(t.entry_time)}
                      </td>
                      <td>
                        <span className={`badge ${
                          (t.ticket_type || (t.exit_time ? "Exit" : "Entrance")).toLowerCase() === "exit"
                            ? (isLight ? "bg-red-100 text-red-800 border-red-300" : "bg-red-500/15 text-red-300 border-red-500/30")
                            : (isLight ? "bg-cyan-100 text-cyan-800 border-cyan-300" : "badge-cyan")
                        }`}>
                          {t.ticket_type || (t.exit_time ? "Exit" : "Entrance")}
                        </span>
                      </td>
                      <td className={`text-xs font-mono font-bold ${isLight ? "text-slate-900" : "text-white"}`}>
                        PKR {t.amount?.toFixed(2) || "0.00"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className={`flex flex-wrap items-center justify-between gap-3 border-t px-3 sm:px-4 py-3 text-xs ${isLight ? "border-slate-200 text-slate-600" : "border-slate-800 text-slate-400"}`}>
          <span>{loading ? "Loading…" : `${tickets.length} tickets on this page`}</span>
          <div className="flex items-center gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-3">
            <label htmlFor="ticket-page-size" className="whitespace-nowrap max-sm:col-span-2">Rows per page</label>
            <select
              id="ticket-page-size"
              value={pageSize}
              onChange={e => { setPageSize(Number(e.target.value)); setPage(0); }}
              className={`max-sm:min-h-9 rounded-md border px-2 py-1 ${isLight ? "bg-white border-slate-200" : "bg-slate-800 border-slate-700 text-slate-200"}`}
            >
              {[10, 25, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
              <option value={0}>All</option>
            </select>
            <button
              type="button"
              onClick={() => setPage(current => Math.max(0, current - 1))}
              disabled={page === 0 || loading}
              className={`max-sm:min-h-10 rounded-md border px-3 py-1 disabled:opacity-40 ${isLight ? "bg-white border-slate-200" : "bg-slate-800 border-slate-700 text-slate-200"}`}
            >Previous</button>
            <span className="min-w-16 whitespace-nowrap text-center">Page {page + 1}</span>
            <button
              type="button"
              onClick={() => setPage(current => current + 1)}
              disabled={!hasNextPage || loading}
              className={`max-sm:min-h-10 rounded-md border px-3 py-1 disabled:opacity-40 ${isLight ? "bg-white border-slate-200" : "bg-slate-800 border-slate-700 text-slate-200"}`}
            >Next</button>
          </div>
        </div>
      </div>

      {/* 5. EVIDENCE SNAPSHOT INSPECTION MODAL */}
      {selectedTicketForImage && (
        <div
          className="modal-overlay"
          onClick={() => setSelectedTicketForImage(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="evidence-modal-title"
        >
          <div
            className={`modal-content p-4 sm:p-6 max-w-2xl w-full sm:mx-4 shadow-2xl rounded-2xl border transition-all ${
              isLight
                ? "bg-white border-slate-200 text-slate-800"
                : "bg-slate-900 border-slate-700 text-slate-100"
            }`}
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="shrink-0 p-2 rounded-lg bg-cyan-500/10 text-cyan-500 border border-cyan-500/20">
                  <Camera className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 id="evidence-modal-title" className="text-sm font-bold flex flex-wrap items-center gap-x-2">
                    Crossing Evidence
                    <span className="font-mono text-cyan-500 text-xs break-all">{selectedTicketForImage.ticket_number}</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {selectedTicketForImage.site_name || `Site #${selectedTicketForImage.site_id}`} • {formatDate(selectedTicketForImage.entry_time)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTicketForImage(null)}
                className="shrink-0 p-1.5 max-sm:p-2.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Main Image */}
            <div className="mt-4">
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-black aspect-video flex items-center justify-center relative shadow-inner">
                {selectedTicketForImage.snapshot_url ? (
                  <img
                    src={evidenceUrl(selectedTicketForImage.snapshot_url)
                    }
                    alt={`Evidence Snapshot for Ticket ${selectedTicketForImage.ticket_number}`}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-slate-500 text-xs">
                    <Camera className="w-8 h-8 opacity-40" />
                    <span>No snapshot image recorded for this ticket</span>
                  </div>
                )}
              </div>
            </div>

            {/* Ticket & Vehicle Details Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4 text-xs">
              <div className={`p-2.5 rounded-lg border ${isLight ? "bg-slate-50 border-slate-200" : "bg-slate-800/60 border-slate-700/60"}`}>
                <span className="text-[10px] text-slate-500 block uppercase font-semibold">License Plate</span>
                <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                  {selectedTicketForImage.vehicle_registration || "N/A"}
                </span>
              </div>
              <div className={`p-2.5 rounded-lg border ${isLight ? "bg-slate-50 border-slate-200" : "bg-slate-800/60 border-slate-700/60"}`}>
                <span className="text-[10px] text-slate-500 block uppercase font-semibold">Vehicle Type</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200 capitalize">
                  {vehicleLabel(selectedTicketForImage.vehicle_type)}
                </span>
              </div>
              <div className={`p-2.5 rounded-lg border ${isLight ? "bg-slate-50 border-slate-200" : "bg-slate-800/60 border-slate-700/60"}`}>
                <span className="text-[10px] text-slate-500 block uppercase font-semibold">Gate Type</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {selectedTicketForImage.ticket_type || (selectedTicketForImage.exit_time ? "Exit" : "Entrance")}
                </span>
              </div>
              <div className={`p-2.5 rounded-lg border ${isLight ? "bg-slate-50 border-slate-200" : "bg-slate-800/60 border-slate-700/60"}`}>
                <span className="text-[10px] text-slate-500 block uppercase font-semibold">Fee Amount</span>
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  PKR {selectedTicketForImage.amount?.toFixed(2) || "0.00"}
                </span>
              </div>
            </div>

            <div className="mt-3">
              <CorrectVehicleType
                ticketId={selectedTicketForImage.id}
                currentType={selectedTicketForImage.vehicle_type}
                onCorrected={res => {
                  setSelectedTicketForImage(t => t && ({
                    ...t,
                    vehicle_type: res.vehicle_class,
                    amount: res.ticket ? res.ticket.amount : t.amount,
                  }));
                  loadTickets();
                }}
              />
            </div>

            {/* Actions Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 text-xs">
              <span className="text-slate-400 text-[11px]">
                AI Match: <span className="font-semibold text-emerald-500">{selectedTicketForImage.ai_match_status || "Matched"}</span> ({Math.round((selectedTicketForImage.match_confidence || 0.95) * 100)}%)
              </span>
              <div className="flex items-center gap-2 max-sm:w-full">
                {selectedTicketForImage.snapshot_url && (
                  <a
                    href={evidenceUrl(selectedTicketForImage.snapshot_url)
                    }
                    target="_blank"
                    rel="noreferrer"
                    className={`max-sm:flex-1 max-sm:min-h-10 max-sm:justify-center px-3 py-1.5 rounded-lg border flex items-center gap-1.5 font-semibold transition-colors ${
                      isLight
                        ? "bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700"
                        : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200"
                    }`}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Full Image</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedTicketForImage(null)}
                  className="max-sm:flex-1 max-sm:min-h-10 px-4 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-semibold transition-colors shadow-xs"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
