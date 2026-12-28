import React, { useState } from "react";
import {
  Sliders,
  Save,
  HardDrive,
  Cpu,
  Server,
  CheckCircle2,
  Sun,
  Moon,
  Palette,
  Check
} from "lucide-react";
import confetti from "canvas-confetti";
import AccessRoleManagement from "../components/AccessRoleManagement";
import TypeRefinerStatus from "../components/TypeRefinerStatus";

export default function SettingsView({ currentTheme = "dark", onThemeChange, currentUser }) {
  const [savedMessage, setSavedMessage] = useState(false);
  const [selectedTheme, setSelectedTheme] = useState(currentTheme);
  const isLight = currentTheme === "light";
  // Neutral surface for inactive controls, readable in whichever theme is applied.
  const inactiveControl = isLight
    ? "bg-slate-100 text-slate-600 hover:bg-slate-200"
    : "bg-slate-800 text-slate-300 hover:bg-slate-700";

  // Settings form state
  const [settings, setSettings] = useState({
    timeZone: "Asia/Karachi",
    dateFormat: "YYYY-MM-DD HH:mm:ss",
    modelName: "YOLOE-26l open-vocabulary (car incl. SUV, jeep and pickups, van incl. buses, truck, bike, rickshaw)",
    defaultConf: 0.45,
    defaultIou: 0.50,
    trackingMaxAge: 30,
    dedupSeconds: 3.0,
    snapshotRetentionDays: 30,
    clipRetentionDays: 7,
    maxStorageGb: 500,
    autoCleanup: true,
    pmsApiUrl: "https://pms-core.immensecode.com/api/v2/transactions",
    anprThreshold: 0.85
  });

  const handleApplyTheme = (theme) => {
    setSelectedTheme(theme);
    if (onThemeChange) {
      onThemeChange(theme);
    }
  };

  const handleSave = (e) => {
    e.preventDefault();
    if (onThemeChange) {
      onThemeChange(selectedTheme);
    }
    setSavedMessage(true);
    confetti({ particleCount: 60, spread: 50 });
    setTimeout(() => setSavedMessage(false), 3000);
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Title */}
      <div className="glass-panel p-4 md:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="shrink-0 p-2.5 rounded-xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
            <Sliders className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100">System Administration & Settings</h2>
            <p className="text-xs text-slate-400">
              Customize visual appearance themes, global AI defaults, video evidence retention schedules, and PMS integration parameters.
            </p>
          </div>
        </div>

        {savedMessage && (
          <span className="badge badge-emerald text-xs">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Settings Updated Successfully!
          </span>
        )}
      </div>

      {/* SECTION: Theme & Appearance (Light vs Dark) */}
      <div className="glass-panel p-4 md:p-6 space-y-5 border-l-4 border-l-emerald-500">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wider">
              Visual Appearance & Theme Settings
            </h3>
          </div>
          <span className="text-xs font-semibold text-slate-400">
            Active: <strong className="text-emerald-500 capitalize">{selectedTheme} Mode</strong>
          </span>
        </div>

        <p className="text-xs text-slate-400">
          Select your preferred application color theme. The Light theme matches the Karachi Metropolitan Corporation (KMC) / AJCL clean institutional mint palette with emerald badges and white table cards.
        </p>

        {/* Theme Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-5">
          {/* Light Theme Card */}
          <div
            onClick={() => handleApplyTheme("light")}
            className={`p-4 md:p-5 rounded-2xl cursor-pointer transition-all duration-200 border-2 relative flex flex-col justify-between ${
              selectedTheme === "light"
                ? "border-emerald-500 bg-emerald-500/5 shadow-lg shadow-emerald-500/10"
                : "border-slate-800 hover:border-slate-700 bg-slate-900/60"
            }`}
          >
            {selectedTheme === "light" && (
              <div className="absolute top-4 right-4 w-6 h-6 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow-md">
                <Check className="w-4 h-4" />
              </div>
            )}

            <div>
              <div className="flex items-center gap-2.5 pr-8 xl:pr-0">
                <div className="p-2 rounded-xl bg-emerald-100 text-emerald-700">
                  <Sun className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Light Theme (KMC / AJCL Institutional)
                  </h4>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                    Matches Attached Screenshot
                  </span>
                </div>
              </div>

              {/* Theme Mockup Preview */}
              <div className="mt-4 p-3 rounded-xl bg-[#f0f7f2] border border-[#d8e8dc] text-slate-800 text-[11px] space-y-2">
                <div className="flex items-center justify-between pb-1.5 border-b border-[#d8e8dc]">
                  <span className="font-bold text-slate-800">Parking Ticket</span>
                  <span className="px-3 py-0.5 rounded-full bg-[#3cb779] text-white text-[10px] font-bold">Search</span>
                </div>
                <div className="bg-white p-2 rounded-lg border border-[#e2ece5] flex items-center justify-between gap-2 shadow-xs">
                  <span className="font-mono text-slate-700 font-semibold">7530Y26163399</span>
                  <span className="text-slate-500 font-mono truncate">Hyper Star</span>
                  <span className="px-3 py-0.5 rounded-full bg-[#d3e9b3] text-[#076e40] border border-[#c2e29c] font-bold text-[10px]">Active</span>
                </div>
              </div>

              {/* Color Swatches */}
              <div className="flex items-center gap-2 mt-4">
                <span className="text-[11px] text-slate-400 font-medium">Palette:</span>
                <span className="w-4 h-4 rounded-full bg-[#f0f7f2] border border-slate-300" title="Mint Background (#f0f7f2)"></span>
                <span className="w-4 h-4 rounded-full bg-white border border-slate-300" title="Card Surface (White)"></span>
                <span className="w-4 h-4 rounded-full bg-[#3cb779]" title="Action Button (#3cb779)"></span>
                <span className="w-4 h-4 rounded-full bg-[#d3e9b3] border border-[#c2e29c]" title="Active Status Pill (#d3e9b3 / #076e40)"></span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleApplyTheme("light")}
              className={`w-full mt-4 min-h-11 md:min-h-0 py-2 px-3 rounded-xl text-xs font-bold transition-colors ${
                selectedTheme === "light"
                  ? "bg-[#3cb779] hover:bg-[#32a76c] text-white shadow-sm"
                  : inactiveControl
              }`}
            >
              {selectedTheme === "light" ? "Active Theme" : "Select Light Theme"}
            </button>
          </div>

          {/* Dark Theme Card */}
          <div
            onClick={() => handleApplyTheme("dark")}
            className={`p-4 md:p-5 rounded-2xl cursor-pointer transition-all duration-200 border-2 relative flex flex-col justify-between ${
              selectedTheme === "dark"
                ? "border-cyan-500 bg-cyan-500/5 shadow-lg shadow-cyan-500/10"
                : "border-slate-800 hover:border-slate-700 bg-slate-900/60"
            }`}
          >
            {selectedTheme === "dark" && (
              <div className="absolute top-4 right-4 w-6 h-6 rounded-full bg-cyan-500 text-white flex items-center justify-center shadow-md">
                <Check className="w-4 h-4" />
              </div>
            )}

            <div>
              <div className="flex items-center gap-2.5 pr-8 xl:pr-0">
                <div className="p-2 rounded-xl bg-cyan-500/20 text-cyan-400">
                  <Moon className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Dark Theme (Industrial AI Cyberdeck)
                  </h4>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isLight ? "bg-slate-100 text-slate-600" : "bg-slate-800 text-slate-300"}`}>
                    Night Monitoring Control Room
                  </span>
                </div>
              </div>

              {/* Theme Mockup Preview */}
              <div className="mt-4 p-3 rounded-xl bg-[#080d1a] border border-slate-800 text-slate-200 text-[11px] space-y-2">
                <div className="flex items-center justify-between pb-1.5 border-b border-slate-800">
                  <span className="font-bold text-slate-200">Live Monitoring</span>
                  <span className="px-2 py-0.5 rounded bg-cyan-600 text-white text-[10px] font-bold">15.0 FPS</span>
                </div>
                <div className="bg-[#121c2f] p-2 rounded-lg border border-slate-700/60 flex items-center justify-between gap-2 shadow-xs">
                  <span className="font-mono text-cyan-400 font-semibold">EVT-20261026</span>
                  <span className="text-slate-400 font-mono truncate">North Gate</span>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-bold text-[10px]">Forward</span>
                </div>
              </div>

              {/* Color Swatches */}
              <div className="flex items-center gap-2 mt-4">
                <span className="text-[11px] text-slate-400 font-medium">Palette:</span>
                <span className="w-4 h-4 rounded-full bg-[#080d1a] border border-slate-700" title="Deep Obsidian (#080d1a)"></span>
                <span className="w-4 h-4 rounded-full bg-[#121c2f] border border-slate-700" title="Dark Card Surface"></span>
                <span className="w-4 h-4 rounded-full bg-[#38bdf8]" title="Cyan Neon Accent (#38bdf8)"></span>
                <span className="w-4 h-4 rounded-full bg-[#10b981]" title="Emerald Live Dot"></span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleApplyTheme("dark")}
              className={`w-full mt-4 min-h-11 md:min-h-0 py-2 px-3 rounded-xl text-xs font-bold transition-colors ${
                selectedTheme === "dark"
                  ? "bg-cyan-600 text-white shadow-sm"
                  : inactiveControl
              }`}
            >
              {selectedTheme === "dark" ? "Active Theme" : "Select Dark Theme"}
            </button>
          </div>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Section 1: AI & Inference Defaults */}
        <div className="glass-panel p-4 md:p-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
            <Cpu className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wider">AI Computer Vision Defaults</h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Inference Model</label>
              <input
                type="text"
                disabled
                value={settings.modelName}
                className="w-full bg-slate-900/60 border border-slate-800 rounded-lg p-2.5 text-xs text-slate-400 font-mono"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Default Confidence Threshold</label>
              <input
                type="number"
                step="0.05"
                min="0.2"
                max="0.95"
                value={settings.defaultConf}
                onChange={e => setSettings({ ...settings, defaultConf: parseFloat(e.target.value) })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white font-mono"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Tracking Persistence Max Age (Frames)</label>
              <input
                type="number"
                value={settings.trackingMaxAge}
                onChange={e => setSettings({ ...settings, trackingMaxAge: parseInt(e.target.value) })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white font-mono"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Deduplication Gate Cooldown (Seconds)</label>
              <input
                type="number"
                step="0.5"
                value={settings.dedupSeconds}
                onChange={e => setSettings({ ...settings, dedupSeconds: parseFloat(e.target.value) })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white font-mono"
              />
            </div>
          </div>
        </div>

        {/* Section 1b: Site-trained vehicle type classifier */}
        <div className="glass-panel p-4 md:p-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
            <Cpu className="w-4 h-4 text-orange-400" />
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wider">Vehicle Type Learning</h3>
          </div>
          <TypeRefinerStatus />
        </div>

        {/* Section 2: Video Evidence & Retention Policy */}
        <div className="glass-panel p-4 md:p-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
            <HardDrive className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wider">Storage Management & Retention Policy</h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Snapshot Evidence Retention</label>
              <select
                value={settings.snapshotRetentionDays}
                onChange={e => setSettings({ ...settings, snapshotRetentionDays: parseInt(e.target.value) })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white"
              >
                <option value={15}>15 Days</option>
                <option value={30}>30 Days (Recommended)</option>
                <option value={60}>60 Days</option>
                <option value={90}>90 Days</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Short Clip Retention</label>
              <select
                value={settings.clipRetentionDays}
                onChange={e => setSettings({ ...settings, clipRetentionDays: parseInt(e.target.value) })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white"
              >
                <option value={7}>7 Days</option>
                <option value={14}>14 Days</option>
                <option value={30}>30 Days</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Maximum Disk Quota (GB)</label>
              <input
                type="number"
                value={settings.maxStorageGb}
                onChange={e => setSettings({ ...settings, maxStorageGb: parseInt(e.target.value) })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white font-mono"
              />
            </div>
          </div>
        </div>

        {/* Section 3: Authoritative PMS Integration */}
        <div className="glass-panel p-4 md:p-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
            <Server className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-100 uppercase tracking-wider">Authoritative PMS Integration Settings</h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">PMS Transaction Endpoint</label>
              <input
                type="text"
                value={settings.pmsApiUrl}
                onChange={e => setSettings({ ...settings, pmsApiUrl: e.target.value })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white font-mono"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">ANPR / LPR Match Confidence Cutoff</label>
              <input
                type="number"
                step="0.05"
                value={settings.anprThreshold}
                onChange={e => setSettings({ ...settings, anprThreshold: parseFloat(e.target.value) })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white font-mono"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-3">
          <button type="submit" className="btn-primary w-full justify-center min-h-11 md:w-auto md:min-h-0">
            <Save className="w-4 h-4" />
            Save All Settings
          </button>
        </div>
      </form>
      <AccessRoleManagement currentUser={currentUser} />
    </div>
  );
}
