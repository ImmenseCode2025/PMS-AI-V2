import React, { useState } from "react";
import {
  Building2,
  Bell,
  Cpu,
  Sun,
  Moon,
  Search,
  HelpCircle,
  ShieldCheck,
  LogOut
} from "lucide-react";
import { getAlerts } from "../api";

export default function Navbar({
  sites = [],
  selectedSiteId,
  onSelectSite,
  activeRole,
  currentUser,
  onLogout,
  alertCount = 0,
  onOpenAlerts,
  currentTheme = "dark",
  onToggleTheme,
  onOpenCommandPalette,
  onOpenHelp
}) {
  const isLight = currentTheme === "light";
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [recentAlerts, setRecentAlerts] = useState([]);
  const [loadingAlerts, setLoadingAlerts] = useState(false);

  const toggleAlerts = async () => {
    if (alertsOpen) {
      setAlertsOpen(false);
      return;
    }
    setAlertsOpen(true);
    setLoadingAlerts(true);
    try {
      const alerts = await getAlerts({ status: "Active", limit: 5 });
      setRecentAlerts(Array.isArray(alerts) ? alerts : []);
    } catch (error) {
      console.error("Could not load active alerts", error);
      setRecentAlerts([]);
    } finally {
      setLoadingAlerts(false);
    }
  };

  return (
    <header
      className={`app-header shrink-0 border-b px-3 sm:px-5 gap-2 flex items-center justify-between sticky top-0 z-40 transition-colors ${
        isLight
          ? "bg-white/95 border-[#d8e8dc] text-slate-800 backdrop-blur-md"
          : "bg-[#0b1120]/95 border-slate-800 text-slate-100 backdrop-blur-md"
      }`}
    >
      {/* Left: Brand & Facility Selector */}
      <div className="flex items-center gap-2 sm:gap-4 min-w-0 flex-1 md:flex-none">
        <div className="flex items-center gap-2.5 shrink-0">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center font-black text-white text-xs shadow-sm ${
              isLight
                ? "bg-gradient-to-tr from-emerald-600 to-green-500"
                : "bg-gradient-to-tr from-cyan-500 to-blue-600"
            }`}
          >
            <Cpu className="w-4 h-4" />
          </div>
          <span
            className={`hidden sm:inline font-black text-base tracking-tight ${
              isLight ? "text-slate-900" : "text-white"
            }`}
          >
            PMS AI
          </span>
        </div>

        <div className={`hidden sm:block h-4 w-[1px] ${isLight ? "bg-slate-200" : "bg-slate-800"}`} />

        {/* Facility Selector */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1 md:flex-none">
          <Building2 className={`w-3.5 h-3.5 shrink-0 ${isLight ? "text-emerald-600" : "text-cyan-400"}`} />
          <select
            aria-label="Parking site"
            value={selectedSiteId || ""}
            onChange={e => onSelectSite(e.target.value ? Number(e.target.value) : null)}
            className={`w-full md:w-auto min-w-0 md:max-w-[260px] truncate text-xs font-semibold rounded-lg px-2.5 py-1.5 md:py-1 focus:outline-none cursor-pointer transition-colors ${
              isLight
                ? "bg-slate-50 text-slate-700 border border-slate-200 hover:border-emerald-400"
                : "bg-slate-900 text-slate-300 border border-slate-700 hover:border-slate-600"
            }`}
          >
            <option value="">All Sites ({sites.length})</option>
            {sites.map(s => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Center: Global Quick Search */}
      <div
        onClick={onOpenCommandPalette}
        className={`hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-lg border cursor-pointer transition-all w-64 xl:w-80 ${
          isLight
            ? "bg-slate-50 text-slate-500 border-slate-200 hover:border-emerald-400 hover:bg-white"
            : "bg-slate-900 text-slate-400 border-slate-800 hover:border-slate-700"
        }`}
        title="Search anything (Ctrl+K)"
      >
        <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <span className="text-xs truncate flex-1">Search cameras, tickets, plates...</span>
        <kbd className="text-[10px] font-mono font-medium px-1.5 py-0.2 rounded bg-white dark:bg-slate-800 border dark:border-slate-700 text-slate-400">
          Ctrl K
        </kbd>
      </div>

      {/* Right: Actions & User Info */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Search (phones/tablets: the search field above is hidden) */}
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Search"
          className={`lg:hidden p-2 rounded-lg border transition-colors ${
            isLight
              ? "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-white"
          }`}
        >
          <Search className="w-4 h-4" />
        </button>

        {/* Help Guide */}
        <button
          onClick={onOpenHelp}
          className={`hidden md:inline-flex p-1.5 rounded-lg border transition-colors ${
            isLight
              ? "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              : "bg-slate-900 text-slate-300 border-slate-800 hover:text-white"
          }`}
          title="User Guide & Help (?)"
        >
          <HelpCircle className="w-4 h-4" />
        </button>

        {/* Theme Toggle */}
        <button
          onClick={onToggleTheme}
          className={`hidden md:inline-flex p-1.5 rounded-lg border transition-colors ${
            isLight
              ? "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              : "bg-slate-900 text-amber-400 border-slate-800 hover:text-amber-300"
          }`}
          title={isLight ? "Dark Theme" : "Light Theme"}
        >
          {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>

        {/* Alerts Bell */}
        <div className="relative">
          <button
            type="button"
            onClick={toggleAlerts}
            aria-label={`Open alerts, ${alertCount} active`}
            aria-expanded={alertsOpen}
            className={`relative p-2 md:p-1.5 rounded-lg border transition-colors ${
              isLight
                ? "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                : "bg-slate-900 text-slate-300 border-slate-800 hover:text-white"
            }`}
            title="Alerts"
          >
            <Bell className="w-4 h-4" />
            {alertCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 bg-rose-500 text-[9px] font-bold text-white rounded-full flex items-center justify-center animate-pulse">
                {alertCount}
              </span>
            )}
          </button>
          {alertsOpen && (
            <div className={`fixed inset-x-2 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full z-50 sm:mt-2 sm:w-80 overflow-hidden rounded-xl border shadow-xl ${
              isLight ? "border-slate-200 bg-white" : "border-slate-700 bg-slate-900"
            }`}>
              <div className={`flex items-center justify-between border-b px-4 py-3 ${
                isLight ? "border-slate-200" : "border-slate-800"
              }`}>
                <span className={`text-sm font-bold ${isLight ? "text-slate-900" : "text-white"}`}>Active alerts</span>
                <span className="text-[10px] text-slate-500">{alertCount} active</span>
              </div>
              <div className="max-h-72 overflow-y-auto">
                {loadingAlerts ? (
                  <p className="px-4 py-6 text-center text-xs text-slate-500">Loading alerts…</p>
                ) : recentAlerts.length ? recentAlerts.map(alert => (
                  <button
                    type="button"
                    key={alert.id}
                    onClick={() => { setAlertsOpen(false); onOpenAlerts?.(); }}
                    className={`block w-full border-b px-4 py-3 text-left last:border-0 ${
                      isLight ? "border-slate-100 hover:bg-slate-50" : "border-slate-800 hover:bg-slate-800/70"
                    }`}
                  >
                    <span className={`block text-xs font-semibold ${isLight ? "text-slate-800" : "text-slate-100"}`}>{alert.alert_type}</span>
                    <span className={`mt-1 block text-[11px] ${isLight ? "text-slate-600" : "text-slate-400"}`}>{alert.message}</span>
                    <span className="mt-1 block text-[10px] text-slate-500">{alert.camera_name || alert.site_name || "System"}</span>
                  </button>
                )) : (
                  <p className="px-4 py-6 text-center text-xs text-slate-500">
                    {alertCount ? "No active alerts could be loaded." : "No active alerts."}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => { setAlertsOpen(false); onOpenAlerts?.(); }}
                className={`w-full px-4 py-2.5 text-xs font-bold text-cyan-600 hover:bg-cyan-500/10 dark:text-cyan-300 ${
                  isLight ? "border-t border-slate-200" : "border-t border-slate-800"
                }`}
              >
                View all alerts
              </button>
            </div>
          )}
        </div>

        <div className={`hidden md:block h-4 w-[1px] ${isLight ? "bg-slate-200" : "bg-slate-800"} mx-1`} />

        {/* Signed-in User & Role */}
        <div
          title={currentUser?.email || ""}
          className={`hidden lg:flex items-center gap-1.5 border rounded-lg px-2 py-1 text-xs font-semibold ${
            isLight
              ? "bg-slate-50 border-slate-200 text-emerald-700"
              : "bg-slate-900 border-slate-800 text-cyan-400"
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span className="max-w-28 truncate font-bold">{activeRole}</span>
        </div>

        {/* Avatar */}
        <div className="hidden md:flex w-7 h-7 rounded-full bg-emerald-600 text-white items-center justify-center text-xs font-bold" title={currentUser?.full_name || currentUser?.username}>
          {(currentUser?.full_name || currentUser?.username || "U").charAt(0).toUpperCase()}
        </div>
        <button type="button" onClick={onLogout} title="Sign out" aria-label="Sign out" className={`hidden md:inline-flex p-1.5 rounded-lg border transition-colors ${
          isLight ? "bg-white text-slate-600 border-slate-200 hover:text-rose-600" : "bg-slate-900 text-slate-300 border-slate-800 hover:text-rose-400"
        }`}>
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
