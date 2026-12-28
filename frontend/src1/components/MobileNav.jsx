import React, { useEffect, useRef } from "react";
import { Menu, X, Sun, Moon, HelpCircle, LogOut, ShieldCheck } from "lucide-react";
import { visibleMenuSections } from "./Sidebar";

// Preferred bottom-bar destinations, in order; the first four the role can
// open are shown, and everything else lives in the slide-out menu.
const PRIMARY_ORDER = ["monitoring", "tickets", "cameras", "alerts", "analytics", "custom_reports"];
const SHORT_LABELS = {
  monitoring: "Live",
  tickets: "Tickets",
  cameras: "Cameras",
  alerts: "Alerts",
  analytics: "Analytics",
  custom_reports: "Reports"
};

/**
 * Phone navigation (below the md breakpoint): a bottom tab bar plus a
 * slide-out drawer holding every section and the account actions.
 */
export default function MobileNav({
  activeTab,
  onSelectTab,
  activeRole,
  currentUser,
  alertCount = 0,
  currentTheme = "dark",
  onToggleTheme,
  onOpenHelp,
  onLogout,
  menuOpen,
  onMenuOpenChange
}) {
  const isLight = currentTheme === "light";
  const sections = visibleMenuSections(activeRole, alertCount);
  const allItems = sections.flatMap(section => section.items);
  const primary = PRIMARY_ORDER
    .map(id => allItems.find(item => item.id === id))
    .filter(Boolean)
    .slice(0, 4);
  const activeInPrimary = primary.some(item => item.id === activeTab);
  const closeButtonRef = useRef(null);

  // Close on Escape and move focus into the drawer when it opens.
  useEffect(() => {
    if (!menuOpen) return undefined;
    closeButtonRef.current?.focus();
    const onKey = e => { if (e.key === "Escape") onMenuOpenChange(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, onMenuOpenChange]);

  const go = id => {
    onSelectTab(id);
    onMenuOpenChange(false);
  };

  const barTone = isLight
    ? "bg-white/95 border-[#d8e8dc]"
    : "bg-[#0b1120]/95 border-[#1e293b]";
  const idleTone = isLight ? "text-[#64748b]" : "text-[#94a3b8]";
  const activeTone = isLight ? "text-[#047857]" : "text-[#22d3ee]";

  return (
    <>
      {/* Bottom tab bar */}
      <nav
        aria-label="Primary"
        className={`md:hidden fixed inset-x-0 bottom-0 z-40 border-t backdrop-blur-md safe-pb safe-x ${barTone}`}
      >
        <ul className="grid h-16" style={{ gridTemplateColumns: `repeat(${primary.length + 1}, minmax(0, 1fr))` }}>
          {primary.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  data-nav={item.id}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => go(item.id)}
                  className={`relative flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] font-semibold ${isActive ? activeTone : idleTone}`}
                >
                  {isActive && <span className={`absolute top-0 h-0.5 w-8 rounded-full ${isLight ? "bg-[#059669]" : "bg-[#22d3ee]"}`} aria-hidden="true" />}
                  <span className="relative">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    {item.id === "alerts" && alertCount > 0 && (
                      <span className="absolute -right-2.5 -top-1.5 min-w-[16px] rounded-full bg-[#f43f5e] px-1 text-center text-[9px] font-bold leading-4 text-white">
                        {alertCount > 99 ? "99+" : alertCount}
                      </span>
                    )}
                  </span>
                  {SHORT_LABELS[item.id] || item.label}
                </button>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              data-nav="menu"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              onClick={() => onMenuOpenChange(!menuOpen)}
              className={`relative flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] font-semibold ${!activeInPrimary || menuOpen ? activeTone : idleTone}`}
            >
              {!activeInPrimary && !menuOpen && <span className={`absolute top-0 h-0.5 w-8 rounded-full ${isLight ? "bg-[#059669]" : "bg-[#22d3ee]"}`} aria-hidden="true" />}
              <Menu className="h-5 w-5" aria-hidden="true" />
              Menu
            </button>
          </li>
        </ul>
      </nav>

      {/* Slide-out menu */}
      <div
        className={`md:hidden fixed inset-0 z-50 transition-opacity duration-200 ${menuOpen ? "opacity-100" : "pointer-events-none opacity-0"}`}
        aria-hidden={!menuOpen}
        inert={!menuOpen}
      >
        <div className="absolute inset-0 bg-[#020617]/60 backdrop-blur-sm" onClick={() => onMenuOpenChange(false)} />
        <div
          id="mobile-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          className={`absolute inset-y-0 left-0 flex w-[85%] max-w-xs flex-col shadow-2xl transition-transform duration-200 safe-pt safe-pb ${
            menuOpen ? "translate-x-0" : "-translate-x-full"
          } ${isLight ? "bg-white text-[#1e293b]" : "bg-[#0b1120] text-[#f1f5f9]"}`}
        >
          <div className={`flex items-center gap-3 border-b px-4 py-4 ${isLight ? "border-[#e2e8f0]" : "border-[#1e293b]"}`}>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#059669] text-sm font-bold text-white">
              {(currentUser?.full_name || currentUser?.username || "U").charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{currentUser?.full_name || currentUser?.username}</p>
              <p className={`flex items-center gap-1 text-xs font-semibold ${isLight ? "text-[#047857]" : "text-[#22d3ee]"}`}>
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {activeRole}
              </p>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={() => onMenuOpenChange(false)}
              aria-label="Close menu"
              className={`rounded-lg p-2 ${isLight ? "text-[#64748b] hover:bg-[#f1f5f9]" : "text-[#94a3b8] hover:bg-[#1e293b]"}`}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label="All sections">
            {sections.map(section => (
              <div key={section.title} className="mb-3">
                <p className={`px-3 pb-1 text-[11px] font-bold uppercase tracking-wider ${isLight ? "text-[#94a3b8]" : "text-[#64748b]"}`}>
                  {section.title}
                </p>
                {section.items.map(item => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-nav={item.id}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => go(item.id)}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold ${
                        isActive
                          ? isLight ? "bg-[#ecfdf5] text-[#065f46]" : "bg-[#22d3ee]/10 text-[#22d3ee]"
                          : isLight ? "text-[#334155] hover:bg-[#f8fafc]" : "text-[#cbd5e1] hover:bg-[#1e293b]"
                      }`}
                    >
                      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span className="flex-1 text-left">{item.label}</span>
                      {item.alertBadge > 0 && (
                        <span className="rounded-full bg-[#f43f5e] px-2 py-0.5 text-[11px] font-bold text-white">{item.alertBadge}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className={`grid grid-cols-3 gap-2 border-t px-3 py-3 ${isLight ? "border-[#e2e8f0]" : "border-[#1e293b]"}`}>
            {[
              { label: isLight ? "Dark mode" : "Light mode", Icon: isLight ? Moon : Sun, onClick: onToggleTheme },
              { label: "Help", Icon: HelpCircle, onClick: () => { onMenuOpenChange(false); onOpenHelp?.(); } },
              { label: "Sign out", Icon: LogOut, onClick: () => { onMenuOpenChange(false); onLogout?.(); }, danger: true }
            ].map(({ label, Icon, onClick, danger }) => (
              <button
                key={label}
                type="button"
                onClick={onClick}
                className={`flex flex-col items-center gap-1 rounded-xl py-2.5 text-[11px] font-semibold ${
                  danger
                    ? "text-[#e11d48] hover:bg-[#e11d48]/10"
                    : isLight ? "text-[#475569] hover:bg-[#f1f5f9]" : "text-[#cbd5e1] hover:bg-[#1e293b]"
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
