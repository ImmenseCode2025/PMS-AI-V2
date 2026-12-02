import React, { useState, useEffect, useRef } from "react";
import {
  Search,
  LayoutDashboard,
  Ticket,
  Camera,
  Layers,
  BarChart3,
  FileSpreadsheet,
  AlertCircle,
  Building2,
  Sliders,
  Sun,
  Moon,
  ArrowRight,
  X
} from "lucide-react";
import { getCameras, getTickets } from "../api";

export default function CommandPalette({
  isOpen,
  onClose,
  onSelectTab,
  onSelectSite,
  onOpenConfigStudio,
  currentTheme,
  onToggleTheme,
  activeRole,
  sites = []
}) {
  const [query, setQuery] = useState("");
  const [cameras, setCameras] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef(null);

  const isLight = currentTheme === "light";

  // Fetch quick search data when opened
  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);

      Promise.all([
        getCameras().catch(() => []),
        getTickets({ limit: 15 }).catch(() => [])
      ]).then(([cams, tkts]) => {
        setCameras(cams);
        setTickets(tkts);
      });
    }
  }, [isOpen]);

  // Handle keyboard navigation within the palette
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (!isOpen) return;

      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex(prev => (prev < filteredItems.length - 1 ? prev + 1 : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex(prev => (prev > 0 ? prev - 1 : filteredItems.length - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (filteredItems[selectedIndex]) {
          filteredItems[selectedIndex].action();
          onClose();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  if (!isOpen) return null;

  // Base navigation pages
  const pageItems = [
    {
      category: "Navigation",
      tab: "monitoring",
      title: "Live Monitoring Grid",
      subtitle: "Multi-camera CCTV MJPEG streams and telemetry counters",
      icon: LayoutDashboard,
      action: () => onSelectTab("monitoring")
    },
    {
      category: "Navigation",
      tab: "tickets",
      title: "Parking Tickets & AI Recon",
      subtitle: "Official PMS tickets, automated cross-check & discrepancies",
      icon: Ticket,
      action: () => onSelectTab("tickets")
    },
    {
      category: "Navigation",
      tab: "cameras",
      title: "CCTV Cameras & Health",
      subtitle: "IP streams, independent AI workers & registration form",
      icon: Camera,
      action: () => onSelectTab("cameras")
    },
    {
      category: "Navigation",
      tab: "ai_config",
      title: "AI Configuration Studio",
      subtitle: "Interactive canvas calibration for virtual counting gates & ROIs",
      icon: Layers,
      action: () => onSelectTab("ai_config")
    },
    {
      category: "Navigation",
      tab: "analytics",
      title: "Traffic Analytics & Reports",
      subtitle: "24-hour volume curves, class splits & 1-click CSV export",
      icon: BarChart3,
      action: () => onSelectTab("analytics")
    },
    {
      category: "Navigation",
      tab: "custom_reports",
      title: "Custom Report Builder",
      subtitle: "Create a downloadable report with the information you choose",
      icon: FileSpreadsheet,
      action: () => onSelectTab("custom_reports")
    },
    {
      category: "Navigation",
      tab: "alerts",
      title: "Alerts & Discrepancies",
      subtitle: "FPS drops, disconnects, barrier bypass warnings",
      icon: AlertCircle,
      action: () => onSelectTab("alerts")
    },
    {
      category: "Navigation",
      tab: "sites",
      title: "Parking Sites Facilities",
      subtitle: "Authoritative PMS locations & occupancy capacity",
      icon: Building2,
      action: () => onSelectTab("sites")
    },
    {
      category: "Navigation",
      tab: "settings",
      title: "System Settings",
      subtitle: "Retention policies, quotas & PMS database endpoints",
      icon: Sliders,
      action: () => onSelectTab("settings")
    }
  ];
  const allowedByRole = {
    "Super Admin": ["monitoring", "tickets", "cameras", "ai_config", "analytics", "custom_reports", "alerts", "sites", "settings"],
    Administrator: ["monitoring", "tickets", "cameras", "ai_config", "analytics", "custom_reports", "alerts", "sites", "settings"],
    "Site Manager": ["monitoring", "tickets", "cameras", "ai_config", "analytics", "custom_reports", "alerts", "sites"],
    "Monitoring Operator": ["monitoring", "tickets", "cameras", "custom_reports", "alerts"],
    Analyst: ["monitoring", "tickets", "cameras", "analytics", "custom_reports"],
    Auditor: ["monitoring", "tickets", "cameras", "analytics", "custom_reports", "alerts"]
  };
  const permittedPages = pageItems.filter(item => (allowedByRole[activeRole] || []).includes(item.tab));

  // Quick Action items
  const actionItems = [
    {
      category: "Actions",
      title: isLight ? "Switch to Dark Control Room Theme" : "Switch to Clean Light Theme",
      subtitle: "Toggle visual interface contrast mode",
      icon: isLight ? Moon : Sun,
      action: () => onToggleTheme()
    }
  ];

  // Camera items
  const cameraItems = cameras.map(cam => ({
    category: "CCTV Cameras",
    title: `${cam.name} (${cam.code})`,
    subtitle: `${cam.location} • Status: ${cam.stream_status} • FPS: ${cam.fps || 15}`,
    icon: Camera,
    action: () => {
      onSelectTab("cameras");
      if (onOpenConfigStudio && (allowedByRole[activeRole] || []).includes("ai_config")) onOpenConfigStudio(cam.id);
    }
  }));

  // Site items
  const siteItems = sites.map(s => ({
    category: "Parking Sites",
    title: `${s.name} (${s.code})`,
    subtitle: `${s.city} • Capacity: ${s.total_capacity} bays • Occupancy: ${s.current_occupancy || 0}`,
    icon: Building2,
    action: () => {
      onSelectSite(s.id);
      onSelectTab("monitoring");
    }
  }));
  const permittedSiteItems = (allowedByRole[activeRole] || []).includes("sites") ? siteItems : [];

  // Ticket items
  const ticketItems = tickets.map(t => ({
    category: "Parking Tickets",
    title: `Ticket ${t.ticket_number} • Plate: ${t.vehicle_registration || "N/A"}`,
    subtitle: `Vehicle: ${t.vehicle_type} • Status: ${t.ticket_status} • AI Match: ${t.ai_match_status}`,
    icon: Ticket,
    action: () => onSelectTab("tickets")
  }));

  const allItems = [...permittedPages, ...actionItems, ...cameraItems, ...permittedSiteItems, ...ticketItems];

  const q = query.trim().toLowerCase();
  const filteredItems = q
    ? allItems.filter(
        item =>
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q)
      )
    : allItems.slice(0, 12);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pt-20 sm:px-4 sm:pb-0 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className={`flex flex-col max-h-full sm:max-h-none w-full max-w-2xl rounded-2xl border shadow-2xl overflow-hidden transition-all duration-150 ${
          isLight
            ? "bg-white border-[#d8e8dc] text-slate-800"
            : "bg-[#0f172a] border-slate-700 text-white"
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Search Input Bar */}
        <div
          className={`shrink-0 flex items-center gap-3 pl-4 pr-2 py-2 sm:px-4 sm:py-3.5 border-b ${
            isLight ? "border-slate-100 bg-slate-50/50" : "border-slate-800 bg-slate-900/50"
          }`}
        >
          <Search className={`w-5 h-5 shrink-0 ${isLight ? "text-emerald-600" : "text-cyan-400"}`} />
          <input
            ref={inputRef}
            type="text"
            placeholder="Search pages, cameras, sites, license plates, tickets, actions... (or Esc to close)"
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            className={`flex-1 min-w-0 bg-transparent text-sm font-medium focus:outline-none placeholder:text-slate-400 ${
              isLight ? "text-slate-900" : "text-white"
            }`}
          />
          <button
            onClick={onClose}
            aria-label="Close search"
            className="shrink-0 p-3 sm:p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results List */}
        <div className="min-h-0 flex-1 sm:flex-none max-h-96 overflow-y-auto overscroll-contain p-2 space-y-1">
          {filteredItems.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              <p className="font-semibold">No results matching "{query}"</p>
              <p className="mt-1">Try searching by camera name, plate number (e.g. KHI-412), or site name.</p>
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === selectedIndex;

              return (
                <div
                  key={`${item.category}-${item.title}-${idx}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    item.action();
                    onClose();
                  }}
                  className={`flex items-center justify-between p-3 rounded-xl cursor-pointer transition-colors ${
                    isSelected
                      ? isLight
                        ? "bg-emerald-50 text-emerald-950 border border-emerald-200"
                        : "bg-slate-800 text-white border border-cyan-500/30"
                      : isLight
                        ? "hover:bg-slate-50 text-slate-700"
                        : "hover:bg-slate-800/60 text-slate-300"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`p-2 rounded-lg shrink-0 ${
                        isSelected
                          ? isLight
                            ? "bg-emerald-600 text-white"
                            : "bg-cyan-500 text-slate-950"
                          : isLight
                            ? "bg-slate-100 text-slate-600"
                            : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs truncate">{item.title}</span>
                        <span
                          className={`text-[9px] px-1.5 py-0.2 rounded-full font-semibold uppercase tracking-wider shrink-0 ${
                            isLight
                              ? "bg-slate-200/80 text-slate-600"
                              : "bg-slate-900 text-slate-400 border border-slate-700"
                          }`}
                        >
                          {item.category}
                        </span>
                      </div>
                      <p className={`text-[11px] truncate mt-0.5 ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                        {item.subtitle}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 ml-3">
                    {isSelected && (
                      <span className="hidden sm:flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-cyan-400">
                        <span>Press</span>
                        <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-900 font-mono text-[9px] border dark:border-slate-700">
                          ↵
                        </kbd>
                      </span>
                    )}
                    <ArrowRight className="w-3.5 h-3.5 opacity-60" />
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer shortcuts */}
        <div
          className={`shrink-0 px-4 py-2.5 border-t flex items-center justify-between text-[11px] ${
            isLight ? "border-slate-100 bg-slate-50 text-slate-500" : "border-slate-800 bg-slate-900 text-slate-400"
          }`}
        >
          <div className="hidden sm:flex items-center gap-4">
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border text-[9px] font-mono">↑</kbd>
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border text-[9px] font-mono">↓</kbd>
              <span>to navigate</span>
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border text-[9px] font-mono">↵</kbd>
              <span>to select</span>
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border text-[9px] font-mono">esc</kbd>
              <span>to close</span>
            </span>
          </div>
          <span className="font-semibold text-emerald-600 dark:text-cyan-400">PMS AI Command Hub</span>
        </div>
      </div>
    </div>
  );
}
