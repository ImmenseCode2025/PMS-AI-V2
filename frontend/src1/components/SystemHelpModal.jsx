import React from "react";
import {
  HelpCircle,
  X,
  LayoutDashboard,
  Layers,
  Ticket,
  Camera,
  ShieldCheck,
  Sparkles,
  Command,
} from "lucide-react";

export default function SystemHelpModal({ isOpen, onClose, currentTheme = "dark" }) {
  if (!isOpen) return null;

  const isLight = currentTheme === "light";

  const shortcuts = [
    { key: "Ctrl + K", desc: "Open global Command Search to find any camera, ticket, or page" },
    { key: "?", desc: "Open this system user guide & shortcuts modal" },
    { key: "Esc", desc: "Close any open dialog or modal" }
  ];

  const modules = [
    {
      title: "1. Live Monitoring Grid",
      icon: LayoutDashboard,
      desc: "Watch real-time CCTV streams in 1x1, 2x2, or 3x3 grids. Spotlights active cameras, shows AI bounding boxes and vehicle trajectory tails, and flashes directional movement counters."
    },
    {
      title: "2. Visual AI Calibration Studio",
      icon: Layers,
      desc: "Draw virtual counting gates and polygon ROIs directly over clean CCTV video frames without code changes. Set exclusion zones (shaded red) to eliminate pedestrian or booth noise."
    },
    {
      title: "3. Parking Tickets & AI Reconciliation",
      icon: Ticket,
      desc: "Reconciles official PMS ticketing tokens with AI vehicle crossings within a ±10 minute window. Automatically flags potential tailgating (event without ticket) or missing detections."
    },
    {
      title: "4. Camera Management & Worker Health",
      icon: Camera,
      desc: "Manages IP CCTV RTSP streams, registers new cameras mapped to PMS companies and sites, monitors inference FPS, and restarts isolated AI worker threads."
    }
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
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
        {/* Header */}
        <div
          className={`shrink-0 py-3 pl-4 pr-2 sm:p-5 border-b flex items-center justify-between gap-2 ${
            isLight ? "border-slate-100 bg-slate-50/60" : "border-slate-800 bg-slate-900/60"
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`shrink-0 p-2.5 rounded-xl border ${
                isLight
                  ? "bg-emerald-50 text-emerald-600 border-emerald-200"
                  : "bg-cyan-500/10 text-cyan-400 border-cyan-500/30"
              }`}
            >
              <HelpCircle className="w-5 h-5" />
            </div>
            <div>
              <h3 className={`text-sm sm:text-base font-bold ${isLight ? "text-slate-900" : "text-white"}`}>
                PMS AI — Human User Guide & Cheat Sheet
              </h3>
              <p className={`text-xs ${isLight ? "text-slate-500" : "text-slate-400"}`}>
                Quick orientation on modules, workflows, and keyboard shortcuts
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close help"
            className="shrink-0 p-2.5 sm:p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="min-h-0 flex-1 sm:flex-none p-4 sm:p-6 sm:max-h-[75vh] overflow-y-auto overscroll-contain space-y-6 text-xs">
          {/* Module Explanations */}
          <div>
            <h4 className="font-bold uppercase tracking-wider text-[11px] text-emerald-600 dark:text-cyan-400 mb-3 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              Core Modules & Daily Workflows
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {modules.map((m, idx) => {
                const Icon = m.icon;
                return (
                  <div
                    key={idx}
                    className={`p-3.5 rounded-xl border transition-colors ${
                      isLight
                        ? "bg-slate-50 border-slate-200/80 hover:border-emerald-300"
                        : "bg-slate-900/80 border-slate-800 hover:border-cyan-500/40"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-1.5">
                      <div
                        className={`p-1.5 rounded-lg ${
                          isLight ? "bg-emerald-100 text-emerald-800" : "bg-cyan-500/20 text-cyan-300"
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <span className="font-bold text-xs">{m.title}</span>
                    </div>
                    <p className={`leading-relaxed ${isLight ? "text-slate-600" : "text-slate-400"}`}>
                      {m.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Keyboard Shortcuts */}
          <div>
            <h4 className="font-bold uppercase tracking-wider text-[11px] text-emerald-600 dark:text-cyan-400 mb-3 flex items-center gap-1.5">
              <Command className="w-3.5 h-3.5" />
              Keyboard Shortcuts & Quick Actions
            </h4>
            <div
              className={`rounded-xl border divide-y overflow-hidden ${
                isLight ? "border-slate-200 divide-slate-100 bg-white" : "border-slate-800 divide-slate-800 bg-slate-900/60"
              }`}
            >
              {shortcuts.map((s, idx) => (
                <div key={idx} className="p-3 flex items-center justify-between gap-3">
                  <span className={isLight ? "text-slate-700" : "text-slate-300"}>{s.desc}</span>
                  <kbd
                    className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-lg font-mono font-bold text-[10px] border shadow-xs ${
                      isLight
                        ? "bg-slate-100 border-slate-300 text-slate-800"
                        : "bg-slate-800 border-slate-700 text-cyan-300"
                    }`}
                  >
                    {s.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>

          {/* Roles Breakdown */}
          <div
            className={`p-4 rounded-xl border ${
              isLight ? "bg-emerald-50/60 border-emerald-200" : "bg-slate-900/90 border-slate-800"
            }`}
          >
            <div className="flex items-center gap-2 mb-2 font-bold text-xs text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              <span>Multi-Role Access Control</span>
            </div>
            <p className={`text-[11px] leading-relaxed ${isLight ? "text-slate-600" : "text-slate-400"}`}>
              Use the Role Switcher in the top header to simulate different operator views. <strong>Super Admin</strong> can manage all workers, cameras, and system settings; <strong>Site Manager</strong> handles local calibrations and ticket discrepancies; <strong>Operator</strong> monitors live CCTV grids and acknowledges alerts; and <strong>Auditor</strong> has read-only immutable access.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div
          className={`shrink-0 p-3 sm:p-4 border-t flex items-center justify-end ${
            isLight ? "border-slate-100 bg-slate-50" : "border-slate-800 bg-slate-900"
          }`}
        >
          <button
            onClick={onClose}
            className={`w-full sm:w-auto min-h-11 sm:min-h-0 justify-center px-5 py-2 rounded-xl text-xs font-bold transition-all shadow-sm ${
              isLight ? "bg-[#3cb779] hover:bg-[#32a76c] text-white" : "btn-primary"
            }`}
          >
            Got It, Proceed
          </button>
        </div>
      </div>
    </div>
  );
}
