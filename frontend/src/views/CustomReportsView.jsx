import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine, ArrowRight, BookmarkPlus, Check, ChevronDown, Clock3, Database,
  FileSpreadsheet, Filter, Layers3, Link2, Play, Search, ShieldCheck, Sparkles, Table2, Trash2
} from "lucide-react";
import { deleteReportFormat, getCustomReportSchema, getSavedReportFormats, runCustomReport, saveReportFormat } from "../api";

const inputClass = "w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm sm:py-2.5 text-slate-100 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20";
const labelClass = "mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-slate-400";
const sourceDescriptions = {
  sites: "Site names, locations, capacity, and occupancy.",
  cameras: "Camera locations, stream health, and performance.",
  parking_tickets: "Vehicle entries, payments, and ticket status.",
  alerts: "Camera and system alerts with their current status.",
  audit_logs: "A record of changes and actions in the system.",
  ai_configurations: "AI settings and published camera configurations."
};
const readableFieldNames = {
  site_id: "Parking site", camera_id: "Camera", entry_time: "Entry time", exit_time: "Exit time",
  ticket_number: "Ticket number", vehicle_registration: "License plate", vehicle_type: "Vehicle type",
  ticket_status: "Ticket status", payment_status: "Payment status", ai_match_status: "AI match status",
  match_confidence: "Match confidence", stream_status: "Camera connection", ai_processing: "AI processing",
  fps: "Frames per second", latency_ms: "Response delay (ms)", current_occupancy: "Vehicles parked",
  total_capacity: "Parking capacity", is_active: "Active", created_at: "Created at", updated_at: "Updated at",
  published_at: "Published at", acknowledged_at: "Acknowledged at", resolved_at: "Resolved at",
  actor_name: "User", actor_role: "User role", resource_type: "Record type", resource_id: "Record ID",
  alert_type: "Alert type", assigned_to_name: "Assigned to", change_reason: "Reason for change",
  model_name: "AI model", enabled_classes: "Vehicle types detected", reconnect_attempts: "Reconnect attempts",
  confidence_threshold: "Detection confidence", iou_threshold: "Overlap threshold", tracking_max_age: "Tracking duration",
  deduplication_seconds: "Duplicate prevention window", external_pms_ref: "PMS reference", discrepancy_type: "Issue type",
  operating_hours: "Operating hours", camera_type: "Camera type", source_type: "Video source"
};
const fieldLabel = key => readableFieldNames[key] || key.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());
const displayReportValue = value => typeof value === "string" ? value.replace(/\bmotorcycle\b/gi, "Bike") : value;

function downloadCsv(columns, rows, filename) {
  const cell = value => {
    const displayedValue = displayReportValue(value);
    return `"${String(displayedValue ?? "").replaceAll('"', '""')}"`;
  };
  const content = [columns.map(column => column.label), ...rows.map(row => columns.map(column => row[column.key]))]
    .map(row => row.map(cell).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(new Blob([`\uFEFF${content}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export default function CustomReportsView({ sites = [], selectedSiteId = null }) {
  const [catalog, setCatalog] = useState([]);
  const [tableKey, setTableKey] = useState("parking_tickets");
  const [relatedTableKey, setRelatedTableKey] = useState("");
  const [selectedColumns, setSelectedColumns] = useState([]);
  const [search, setSearch] = useState("");
  const [siteId, setSiteId] = useState(selectedSiteId ? String(selectedSiteId) : "");
  const [dateField, setDateField] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [limit, setLimit] = useState("500");
  const [report, setReport] = useState(null);
  const [previewPage, setPreviewPage] = useState(0);
  const [loadingSchema, setLoadingSchema] = useState(true);
  const [schemaError, setSchemaError] = useState("");
  const [savedFormats, setSavedFormats] = useState([]);
  const [savedFormatId, setSavedFormatId] = useState("");
  const [loadedSavedFormatId, setLoadedSavedFormatId] = useState("");
  const [formatName, setFormatName] = useState("");
  const [formatNotice, setFormatNotice] = useState("");
  const [savingFormat, setSavingFormat] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const sourceSectionRef = useRef(null);
  const fieldsSectionRef = useRef(null);
  const reportSectionRef = useRef(null);
  const preserveSavedFormatRef = useRef(false);

  const loadSchema = useCallback(() => {
    setLoadingSchema(true);
    setSchemaError("");
    getCustomReportSchema()
      .then(data => {
        setCatalog(data);
        if (!Array.isArray(data) || !data.length) setSchemaError("No report data is available right now.");
      })
      .catch(err => setSchemaError(err.message || "Could not load report data. Check the server connection."))
      .finally(() => setLoadingSchema(false));
  }, []);

  useEffect(() => { loadSchema(); }, [loadSchema]);

  useEffect(() => {
    getSavedReportFormats().then(setSavedFormats).catch(err => console.warn("Could not load saved report formats", err));
  }, []);

  const selectedTable = catalog.find(table => table.key === tableKey);
  const selectedRelation = selectedTable?.relations?.find(relation => relation.key === relatedTableKey);
  const availableColumns = [...(selectedTable?.columns || []), ...(selectedRelation?.columns || [])];
  const availableDateFields = [
    ...(selectedTable?.date_fields || []).map(key => ({ key, label: availableColumns.find(column => column.key === key)?.label || fieldLabel(key.split(".").at(-1)) })),
    ...(selectedRelation?.date_fields || []).map(key => ({ key, label: availableColumns.find(column => column.key === key)?.label || fieldLabel(key.split(".").at(-1)) }))
  ];
  const visibleColumns = useMemo(() => {
    const term = search.trim().toLowerCase();
    return availableColumns.filter(column => !term || column.label.toLowerCase().includes(term) || column.key.toLowerCase().includes(term));
  }, [selectedTable, selectedRelation, search]);

  useEffect(() => {
    if (!selectedTable) return;
    if (preserveSavedFormatRef.current) {
      preserveSavedFormatRef.current = false;
      return;
    }
    const defaults = selectedTable.columns.filter(column => column.recommended).map(column => column.key);
    selectedTable.columns.forEach(column => {
      if (defaults.length < 5 && !defaults.includes(column.key)) defaults.push(column.key);
    });
    setSelectedColumns(defaults);
    setRelatedTableKey("");
    setDateField(selectedTable.date_fields[0] || "");
    setReport(null);
  }, [selectedTable]);

  const toggleColumn = key => setSelectedColumns(current => current.includes(key)
    ? current.filter(column => column !== key)
    : [...current, key]);

  const generateReport = async event => {
    event.preventDefault();
    if (!selectedColumns.length) {
      setError("Choose at least one column to build your report.");
      return;
    }
    if ((startDate || endDate) && (!dateField || !startDate || !endDate)) {
      setError("Choose a date field and both dates, or clear the date range.");
      return;
    }
    setGenerating(true);
    setError("");
    try {
      const result = await runCustomReport({
        table: tableKey,
        related_table: relatedTableKey || null,
        columns: selectedColumns,
        site_id: selectedTable?.has_site_filter || selectedRelation?.has_site_filter ? siteId || null : null,
        date_field: startDate && endDate ? dateField : null,
        start_date: startDate || null,
        end_date: endDate || null,
        limit: limit === "all" ? "all" : Number(limit)
      });
      setReport(result);
      setPreviewPage(0);
    } catch (err) {
      setError(err.message || "The report could not be generated.");
    } finally {
      setGenerating(false);
    }
  };

  const chooseRelation = key => {
    setRelatedTableKey(key);
    const relation = selectedTable?.relations?.find(item => item.key === key);
    const defaults = selectedTable.columns.filter(column => column.recommended).map(column => column.key);
    selectedTable.columns.forEach(column => { if (defaults.length < 5 && !defaults.includes(column.key)) defaults.push(column.key); });
    if (!relation) {
      setSelectedColumns(defaults);
      setDateField(selectedTable.date_fields[0] || "");
      setReport(null);
      return;
    }
    const relatedDefaults = relation.columns.filter(column => column.recommended).slice(0, 2).map(column => column.key);
    relation.columns.forEach(column => { if (relatedDefaults.length < 2 && !relatedDefaults.includes(column.key)) relatedDefaults.push(column.key); });
    setSelectedColumns([...defaults, ...relatedDefaults]);
    setReport(null);
  };

  const saveCurrentFormat = async () => {
    if (!formatName.trim()) {
      setError("Name this report format before saving it.");
      return;
    }
    if (!selectedColumns.length) {
      setError("Select at least one report detail before saving.");
      return;
    }
    setSavingFormat(true);
    setError("");
    setFormatNotice("");
    try {
      const saved = await saveReportFormat({
        name: formatName.trim(),
        config: {
          table: tableKey, related_table: relatedTableKey || null, columns: selectedColumns,
          site_id: siteId || null, date_field: startDate && endDate ? dateField : null,
          start_date: startDate || null, end_date: endDate || null, limit: limit === "all" ? "all" : Number(limit)
        }
      });
      setSavedFormats(current => [saved, ...current.filter(item => item.id !== saved.id)]);
      setSavedFormatId(String(saved.id));
      setLoadedSavedFormatId(String(saved.id));
      setFormatName(saved.name);
      setFormatNotice(`${saved.name} saved. Saving again with this name will update it.`);
    } catch (err) {
      setError(err.message || "Could not save this report format.");
    } finally {
      setSavingFormat(false);
    }
  };

  const applySavedFormat = () => {
    const saved = savedFormats.find(item => String(item.id) === savedFormatId);
    if (!saved) return;
    const config = saved.config;
    if (config.table !== tableKey) preserveSavedFormatRef.current = true;
    setTableKey(config.table);
    setRelatedTableKey(config.related_table || "");
    setSelectedColumns(config.columns || []);
    setSiteId(config.site_id ? String(config.site_id) : "");
    setDateField(config.date_field || "");
    setStartDate(config.start_date || "");
    setEndDate(config.end_date || "");
    setLimit(String(config.limit || 500));
    setFormatName(saved.name);
    setLoadedSavedFormatId(String(saved.id));
    setReport(null);
    setError("");
  };

  const removeSavedFormat = async () => {
    if (!savedFormatId || !window.confirm("Delete this saved report format?")) return;
    try {
      await deleteReportFormat(savedFormatId);
      setSavedFormats(current => current.filter(item => String(item.id) !== savedFormatId));
      setSavedFormatId("");
      setLoadedSavedFormatId("");
    } catch (err) {
      setError(err.message || "Could not delete the saved format.");
    }
  };

  const labelForColumn = key => availableColumns.find(column => column.key === key)?.label || fieldLabel(key.split(".").at(-1));
  const reportColumns = (report?.columns || []).map(key => availableColumns.find(column => column.key === key) || { key, label: labelForColumn(key) });
  const previewPageSize = 10;
  const previewRows = report?.rows.slice(previewPage * previewPageSize, (previewPage + 1) * previewPageSize) || [];

  return (
    <div className="report-builder mx-auto min-w-0 max-w-[1500px] space-y-5 sm:space-y-7">
      <header className="report-studio-hero relative overflow-hidden rounded-2xl border border-cyan-900/60 bg-gradient-to-br from-slate-950 via-slate-900 to-cyan-950/70 p-5 sm:p-8 shadow-xl shadow-slate-950/10">
        <div className="pointer-events-none absolute -right-12 -top-24 h-64 w-64 rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-300">
              <Sparkles className="h-3.5 w-3.5" /> Report Studio
            </div>
            <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">Create a custom report</h1>
            <p className="mt-2 text-sm leading-6 text-slate-300">Choose records, combine related details from another table, and download the results as a spreadsheet.</p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs text-slate-300">
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2"><ShieldCheck className="h-4 w-4 text-emerald-400" />Secure report data</span>
            <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2"><FileSpreadsheet className="h-4 w-4 text-cyan-300" />CSV export ready</span>
          </div>
        </div>
        <div className="relative mt-7 grid max-w-2xl grid-cols-3 gap-2 sm:gap-3">
          {[
            { n: "01", label: "Choose records", active: Boolean(selectedTable), target: sourceSectionRef },
            { n: "02", label: "Choose information", active: selectedColumns.length > 0, target: fieldsSectionRef },
            { n: "03", label: "View & download", active: Boolean(report), target: reportSectionRef }
          ].map(step => {
            const isActive = step.active;
            return (
              <button key={step.n} type="button" onClick={() => step.target.current?.scrollIntoView({ behavior: "smooth", block: "start" })} className={`report-step flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition hover:border-cyan-400/50 focus:outline-none focus:ring-2 focus:ring-cyan-400/50 ${isActive ? "report-step-active border-cyan-400/25 bg-cyan-400/10" : "border-white/10 bg-white/[0.03]"}`}>
                <span className={`font-mono text-xs font-bold ${isActive ? "text-cyan-300" : "text-slate-500"}`}>{step.n}</span>
                <span className="text-[10px] font-semibold text-slate-300 sm:text-xs">{step.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      <form onSubmit={generateReport} className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <section className="glass-panel grid min-w-0 gap-5 rounded-2xl p-4 sm:grid-cols-2 sm:p-5 xl:col-span-2">
        <div>
          <div className="mb-3 flex items-center gap-2"><BookmarkPlus className="h-4 w-4 text-cyan-400" /><h2 className="text-sm font-bold text-white">Save this report format</h2></div>
          <p className="mb-3 text-xs text-slate-400">Save the selected tables, details, and filters so you can reuse them later.</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input className={inputClass} maxLength={100} placeholder="Format name, e.g. Daily ticket review" value={formatName} onChange={event => setFormatName(event.target.value)} />
            <button type="button" disabled={savingFormat || loadingSchema || !selectedColumns.length} onClick={saveCurrentFormat} className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs font-bold text-cyan-300 hover:bg-cyan-500/15 disabled:opacity-50 sm:min-h-0"><BookmarkPlus className="h-4 w-4" />{savingFormat ? "Saving..." : "Save format"}</button>
          </div>
        </div>
        <div>
          <div className="mb-3 flex items-center gap-2"><Layers3 className="h-4 w-4 text-violet-400" /><h2 className="text-sm font-bold text-white">Reuse a saved format</h2></div>
          <p className="mb-3 text-xs text-slate-400">Load a saved setup, then generate a fresh report from current records.</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <select value={savedFormatId} onChange={event => { setSavedFormatId(event.target.value); setLoadedSavedFormatId(""); }} className={inputClass} disabled={!savedFormats.length || loadingSchema}>
              <option value="">{savedFormats.length ? "Choose a saved format" : "No saved formats yet"}</option>
              {savedFormats.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <div className="flex gap-2 sm:contents">
              <button type="button" disabled={!savedFormatId || loadingSchema} onClick={applySavedFormat} className="min-h-10 flex-1 rounded-xl border border-slate-600 px-4 py-2.5 text-xs font-bold text-slate-200 hover:border-slate-400 disabled:opacity-40 sm:min-h-0 sm:flex-initial">Load</button>
              <button type="button" disabled={!savedFormatId} onClick={removeSavedFormat} title="Delete saved format" aria-label="Delete saved format" className="inline-flex min-h-10 items-center justify-center rounded-xl border border-rose-500/20 px-3 py-2.5 text-rose-300 hover:bg-rose-500/10 disabled:opacity-40 sm:min-h-0"><Trash2 className="h-4 w-4" /></button>
            </div>
          </div>
          {loadedSavedFormatId && (
            <button type="submit" disabled={generating || loadingSchema || !selectedColumns.length} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-cyan-950/30 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50">
              {generating ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />Generating report…</> : <><Play className="h-4 w-4 fill-current" />Generate report<ArrowRight className="h-4 w-4" /></>}
            </button>
          )}
        </div>
        {formatNotice && <p className="sm:col-span-2 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2 text-xs text-emerald-300" role="status">{formatNotice}</p>}
      </section>

        <section ref={sourceSectionRef} className="glass-panel min-w-0 scroll-mt-4 overflow-hidden rounded-2xl xl:col-start-1">
          <div className="flex items-center justify-between gap-3 border-b border-slate-700/60 px-4 py-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3"><span className="shrink-0 rounded-xl bg-violet-500/10 p-2.5 text-violet-400"><Database className="h-5 w-5" /></span><div className="min-w-0"><h2 className="text-sm font-bold text-white">1. What records do you need?</h2><p className="mt-0.5 text-xs text-slate-400">Choose one kind of record for this report.</p></div></div>
            <span className="shrink-0 whitespace-nowrap rounded-full bg-slate-800 px-2.5 py-1 text-[10px] font-bold text-slate-400">{catalog.length} sources</span>
          </div>

          <div className="grid gap-2 p-4 sm:grid-cols-2 sm:p-6 lg:grid-cols-3">
            {loadingSchema ? <div className="col-span-full py-8 text-center text-sm text-slate-400">Loading report data...</div> : schemaError ? <div className="col-span-full rounded-xl border border-rose-500/20 bg-rose-500/[0.06] px-4 py-5 text-center"><p className="text-sm font-semibold text-rose-300">{schemaError}</p><button type="button" onClick={loadSchema} className="mt-3 rounded-lg border border-rose-400/30 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/10">Try again</button></div> : catalog.map(table => {
              const active = table.key === tableKey;
              const rowCountLabel = table.columns.length + " report details";
              return <button key={table.key} type="button" aria-pressed={active} onClick={() => setTableKey(table.key)} className={`report-source-card group rounded-xl border p-3.5 text-left transition focus:outline-none focus:ring-2 focus:ring-cyan-500/40 ${active ? "report-source-card-active border-cyan-400/50 bg-cyan-400/[0.08] shadow-lg shadow-cyan-950/20" : "border-slate-700/70 bg-slate-900/40 hover:border-slate-500 hover:bg-slate-800/60"}`}>
                <div className="flex items-start justify-between gap-2"><span className={`rounded-lg p-2 ${active ? "bg-cyan-400/15 text-cyan-300" : "report-source-icon bg-slate-800 text-slate-400 group-hover:text-slate-200"}`}><Table2 className="h-4 w-4" /></span>{active && <span className="rounded-full bg-cyan-400/15 p-1 text-cyan-300"><Check className="h-3 w-3" /></span>}</div>
                <p className="mt-3 text-sm font-bold text-white">{table.label}</p>
                <p className="mt-1 min-h-8 text-[11px] leading-4 text-slate-400">{sourceDescriptions[table.key]}</p>
                <p className="mt-1 text-[10px] text-slate-500">{rowCountLabel}{table.has_site_filter ? " | Filter by site" : ""}</p>
              </button>;
            })}
          </div>

          {!!selectedTable?.relations?.length && <div className="mx-4 mb-5 rounded-xl border border-violet-500/20 bg-violet-500/[0.04] p-4 sm:mx-6">
            <div className="mb-3 flex items-start gap-3"><span className="rounded-lg bg-violet-500/10 p-2 text-violet-400"><Link2 className="h-4 w-4" /></span><div><h3 className="text-xs font-bold text-white">Combine with a related table <span className="font-normal text-slate-500">(optional)</span></h3><p className="mt-1 text-[11px] leading-4 text-slate-400">We match the tables using their existing relationship. The report keeps fields from both.</p></div></div>
            <label className="block max-w-xl"><span className={labelClass}>Add related details</span><span className="relative block"><select value={relatedTableKey} onChange={event => chooseRelation(event.target.value)} className={`${inputClass} appearance-none pr-9`}><option value="">Do not combine tables</option>{selectedTable.relations.map(relation => <option key={relation.key} value={relation.key}>{relation.label}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-500" /></span></label>
            {selectedRelation && <p className="mt-2 text-[11px] text-violet-300">{selectedRelation.description}</p>}
          </div>}

          {selectedTable && <div ref={fieldsSectionRef} className="scroll-mt-4 border-t border-slate-700/60 p-4 sm:p-6">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div><h2 className="text-sm font-bold text-white">2. What information should appear?</h2><p className="mt-1 text-xs text-slate-400">Choose the details to include. Suggested fields are preselected.</p><span className="mt-2 inline-flex rounded-full border border-cyan-500/20 bg-cyan-500/[0.07] px-2.5 py-1 text-[10px] font-semibold text-cyan-200">{selectedColumns.length} details selected</span></div>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
                <label className="relative col-span-2 min-w-[170px] flex-1 sm:flex-none"><span className="sr-only">Search information</span><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 sm:top-2.5 sm:translate-y-0" /><input className={`${inputClass} py-2 pl-9 text-xs`} placeholder="Search information" value={search} onChange={event => setSearch(event.target.value)} /></label>
                <button type="button" onClick={() => setSelectedColumns(visibleColumns.map(column => column.key))} className="min-h-10 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-300 hover:border-slate-500 hover:text-white sm:min-h-0">Select shown</button>
                <button type="button" onClick={() => setSelectedColumns([])} className="min-h-10 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-400 hover:text-white sm:min-h-0">Clear selection</button>
              </div>
            </div>
            {selectedRelation && <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-violet-500/10 px-2.5 py-1 text-[10px] font-semibold text-violet-300"><Link2 className="h-3 w-3" />Including {selectedRelation.label}</p>}
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {visibleColumns.map(column => {
                const checked = selectedColumns.includes(column.key);
                return <label key={column.key} className={`report-field-option flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition ${checked ? "border-cyan-500/30 bg-cyan-500/[0.07]" : "border-slate-700/60 bg-slate-950/30 hover:border-slate-600"}`}>
                  <input type="checkbox" checked={checked} onChange={() => toggleColumn(column.key)} className="h-4 w-4 shrink-0 accent-cyan-400" />
              <span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold text-slate-200">{column.label}</span></span>
                  {column.recommended && <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-1 text-[9px] font-bold text-emerald-400">Suggested</span>}
                </label>;
              })}
              {!visibleColumns.length && <p className="col-span-full py-5 text-center text-xs text-slate-500">No information matches that search.</p>}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-700/60 pt-3">
              <span className="text-[11px] font-semibold text-slate-400">Your report will show:</span>
              {selectedColumns.length ? selectedColumns.slice(0, 4).map(key => <span key={key} className="report-selected-field rounded-full border border-cyan-500/20 bg-cyan-500/[0.07] px-2.5 py-1 text-[10px] font-medium text-cyan-200">{labelForColumn(key)}</span>) : <span className="text-[11px] text-amber-400">Select at least one item above</span>}
              {selectedColumns.length > 4 && <span className="text-[10px] text-slate-500">+{selectedColumns.length - 4} more</span>}
            </div>
          </div>}
        </section>

        <aside className="glass-panel h-fit min-w-0 rounded-2xl p-4 sm:p-6 xl:sticky xl:top-4 xl:col-start-2">
          <div className="mb-5 flex items-center gap-3"><span className="shrink-0 rounded-xl bg-emerald-500/10 p-2.5 text-emerald-400"><Filter className="h-5 w-5" /></span><div className="min-w-0"><h2 className="text-sm font-bold text-white">3. Narrow the results <span className="font-normal text-slate-500">(optional)</span></h2><p className="mt-0.5 text-xs text-slate-400">Leave these empty to include all matching records.</p></div></div>
          <div className="space-y-4">
            {(selectedTable?.has_site_filter || selectedRelation?.has_site_filter) && <label className="block"><span className={labelClass}>Limit to a parking site</span><span className="relative block"><select value={siteId} onChange={event => setSiteId(event.target.value)} className={`${inputClass} appearance-none pr-9`}><option value="">All sites</option>{sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-500" /></span></label>}
            {!!availableDateFields.length && <div className="report-filter-panel space-y-3 rounded-xl border border-slate-700/60 bg-slate-950/30 p-3.5">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-200"><Clock3 className="h-4 w-4 text-cyan-400" />Only include records from these dates <span className="font-normal text-slate-500">(optional)</span></div>
              <label className="block"><span className={labelClass}>Which date should be checked?</span><span className="relative block"><select className={`${inputClass} appearance-none pr-9`} value={dateField} onChange={event => setDateField(event.target.value)}><option value="">Choose a date</option>{availableDateFields.map(field => <option key={field.key} value={field.key}>{field.label}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-500" /></span></label>
              <div className="grid grid-cols-2 gap-2"><label><span className={labelClass}>From</span><input className={inputClass} type="date" value={startDate} onChange={event => setStartDate(event.target.value)} /></label><label><span className={labelClass}>To</span><input className={inputClass} type="date" value={endDate} onChange={event => setEndDate(event.target.value)} /></label></div>
              <button type="button" onClick={() => { setStartDate(""); setEndDate(""); }} className="inline-flex min-h-10 items-center text-[11px] font-semibold text-slate-500 hover:text-cyan-300 sm:min-h-0">Clear date range</button>
            </div>}
            <label className="block"><span className={labelClass}>Include records</span><span className="relative block"><select value={limit} onChange={event => setLimit(event.target.value)} className={`${inputClass} appearance-none pr-9`}><option value="100">First 100 records</option><option value="250">First 250 records</option><option value="500">First 500 records</option><option value="1000">First 1,000 records</option><option value="all">All matching records</option></select><ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-500" /></span></label>
          </div>
          {error && <div role="alert" className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">{error}</div>}
          <p className="mt-3 text-center text-[10px] leading-4 text-slate-500">Reports use approved fields and are recorded in the audit log.</p>
        </aside>
        {!loadedSavedFormatId && (
          <div className="flex justify-start xl:col-span-2">
            <button type="submit" disabled={generating || loadingSchema || !selectedColumns.length} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-cyan-950/30 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">
              {generating ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />Generating report…</> : <><Play className="h-4 w-4 fill-current" />Generate report<ArrowRight className="h-4 w-4" /></>}
            </button>
          </div>
        )}
      </form>

      <section ref={reportSectionRef} className="glass-panel min-w-0 scroll-mt-4 overflow-hidden rounded-2xl">
        <div className="flex flex-col gap-3 border-b border-slate-700/60 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3"><span className="rounded-xl bg-cyan-500/10 p-2.5 text-cyan-400"><Layers3 className="h-5 w-5" /></span><div><h2 className="text-sm font-bold text-white">Your report</h2><p className="mt-0.5 text-xs text-slate-400">{report ? `${report.row_count.toLocaleString()} records | ${report.columns.length} details` : "Generate the report to see your results here."}</p></div></div>
          <button type="button" disabled={!report?.rows.length} onClick={() => downloadCsv(reportColumns, report.rows, `custom_${report.table}_${new Date().toISOString().slice(0, 10)}.csv`)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-600 px-3.5 py-2 text-xs font-bold text-slate-200 transition hover:border-cyan-500/60 hover:text-cyan-300 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0"><ArrowDownToLine className="h-4 w-4" />Download CSV</button>
        </div>
        {report?.truncated && <div className="border-b border-amber-500/20 bg-amber-500/[0.06] px-4 py-2.5 text-xs text-amber-300 sm:px-6">Showing the first {report.limit.toLocaleString()} matching rows. Narrow the filters to make the report more specific.</div>}
        {report?.rows.length > 0 && reportColumns.length > 1 && <p className="border-b border-slate-700/60 px-4 py-2 text-[11px] text-slate-500 sm:hidden" aria-hidden="true">Swipe the table sideways to see all {reportColumns.length} columns →</p>}
        <div className="overflow-x-auto overscroll-x-contain">
          {report?.rows.length ? <table className="pms-table min-w-max w-full"><thead><tr>{reportColumns.map(column => <th key={column.key} className="whitespace-nowrap">{column.label}</th>)}</tr></thead><tbody>{previewRows.map((row, index) => <tr key={row.id ?? previewPage * previewPageSize + index}>{reportColumns.map(column => <td key={column.key} className="max-w-[280px] truncate text-xs text-slate-300" title={row[column.key] == null ? "" : String(displayReportValue(row[column.key]))}>{row[column.key] == null || row[column.key] === "" ? <span className="text-slate-600">—</span> : String(displayReportValue(row[column.key]))}</td>)}</tr>)}</tbody></table>
            : report ? <div className="flex flex-col items-center px-6 py-14 text-center"><div className="rounded-2xl bg-slate-800/70 p-4 text-slate-400"><Table2 className="h-7 w-7" /></div><h3 className="mt-4 text-sm font-bold text-white">No matching records</h3><p className="mt-1 max-w-sm text-xs text-slate-500">Try another site or date range to find records in this data source.</p></div>
              : <div className="flex flex-col items-center px-6 py-14 text-center"><div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 p-4 text-slate-500"><FileSpreadsheet className="h-7 w-7" /></div><h3 className="mt-4 text-sm font-bold text-slate-300">Your report will appear here</h3><p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">Choose the records and details above, then select Generate report.</p></div>}
        </div>
        {report?.rows.length > 0 && <div className="flex flex-col gap-3 border-t border-slate-700/60 px-4 py-3 text-[11px] text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>Showing {previewPage * previewPageSize + 1}-{Math.min((previewPage + 1) * previewPageSize, report.row_count)} of {report.row_count.toLocaleString()} records · Newest first</span>
          <div className="flex items-center justify-between gap-2 sm:justify-start"><button type="button" disabled={previewPage === 0} onClick={() => setPreviewPage(page => Math.max(0, page - 1))} className="min-h-10 rounded-lg border border-slate-700 px-3 py-1.5 font-semibold text-slate-300 hover:border-slate-500 disabled:opacity-40 sm:min-h-0">Previous</button><span>Page {previewPage + 1} of {Math.ceil(report.row_count / previewPageSize)}</span><button type="button" disabled={(previewPage + 1) * previewPageSize >= report.row_count} onClick={() => setPreviewPage(page => page + 1)} className="min-h-10 rounded-lg border border-slate-700 px-3 py-1.5 font-semibold text-slate-300 hover:border-slate-500 disabled:opacity-40 sm:min-h-0">Next</button></div>
        </div>}
      </section>
    </div>
  );
}
