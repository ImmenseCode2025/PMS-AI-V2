import React, { useState } from "react";
import {
  LayoutDashboard,
  Layers,
  Ticket,
  BarChart3,
  FileChartColumn,
  Camera,
  Building2,
  AlertCircle,
  Sliders,
  LogOut,
  HelpCircle,
  PanelLeftClose,
  PanelLeftOpen
} from "lucide-react";

// Navigation shared by the desktop sidebar and the mobile menu.
export function getMenuSections(alertCount = 0) {
  return [
    {
      title: "Operations",
      items: [
        {
          id: "monitoring",
          label: "Live Monitoring",
          icon: LayoutDashboard,
          roles: ["Super Admin", "Administrator", "Site Manager", "Monitoring Operator", "Analyst", "Auditor"]
        },
        {
          id: "tickets",
          label: "Parking Tickets",
          icon: Ticket,
          roles: ["Super Admin", "Administrator", "Site Manager", "Monitoring Operator", "Analyst", "Auditor"]
        },
      ]
    },
    {
      title: "AI & Cameras",
      items: [
        {
          id: "cameras",
          label: "CCTV Cameras",
          icon: Camera,
          roles: ["Super Admin", "Administrator", "Site Manager", "Monitoring Operator", "Analyst", "Auditor"]
        },
        {
          id: "ai_config",
          label: "AI Studio",
          icon: Layers,
          roles: ["Super Admin", "Administrator", "Site Manager"]
        }
      ]
    },
    {
      title: "Insights",
      items: [
        {
          id: "analytics",
          label: "Analytics & Trends",
          icon: BarChart3,
          roles: ["Super Admin", "Administrator", "Site Manager", "Analyst", "Auditor"]
        },
        {
          id: "custom_reports",
          label: "Custom Report Builder",
          icon: FileChartColumn,
          roles: ["Super Admin", "Administrator", "Site Manager", "Analyst", "Auditor", "Monitoring Operator"]
        },
        {
          id: "alerts",
          label: "Alerts",
          icon: AlertCircle,
          alertBadge: alertCount,
          roles: ["Super Admin", "Administrator", "Site Manager", "Monitoring Operator", "Auditor"]
        },
      ]
    },
    {
      title: "System",
      items: [
        {
          id: "sites",
          label: "Parking Sites",
          icon: Building2,
          roles: ["Super Admin", "Administrator", "Site Manager"]
        },
        {
          id: "settings",
          label: "Settings",
          icon: Sliders,
          roles: ["Super Admin", "Administrator"]
        }
      ]
    }
  ];
}

export function visibleMenuSections(activeRole, alertCount = 0) {
  return getMenuSections(alertCount)
    .map(section => ({
      ...section,
      items: section.items.filter(item => item.roles.includes(activeRole) || activeRole === "Super Admin")
    }))
    .filter(section => section.items.length > 0);
}

export default function Sidebar({
  activeTab,
  onSelectTab,
  activeRole,
  alertCount = 0,
  currentTheme = "dark",
  onOpenHelp,
  onLogout
}) {
  const isLight = currentTheme === "light";
  const [collapsed, setCollapsed] = useState(false);

  const menuSections = getMenuSections(alertCount);

  return (
    <aside
      className={`border-r hidden md:flex flex-col justify-between py-3 shrink-0 select-none transition-all duration-200 ${
        collapsed ? "w-16" : "w-16 lg:w-56"
      } ${
        isLight
          ? "bg-white border-slate-200 text-slate-800"
          : "bg-[#090e1a] border-slate-800 text-slate-100"
      }`}
    >
      <div className="px-2 flex-1 flex flex-col min-h-0">
        {/* Collapse toggle */}
        <div className="flex items-center justify-between px-2 pb-2 mb-1 border-b border-slate-100 dark:border-slate-800">
          {!collapsed && (
            <span className="hidden lg:inline text-[11px] font-bold tracking-wider uppercase text-slate-400">Menu</span>
          )}
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="hidden lg:block p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors ml-auto"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {/* Menu Items */}
        <nav className="flex-1 overflow-y-auto space-y-3 scrollbar-none py-1">
          {menuSections.map((section, sIdx) => {
            const visibleItems = section.items.filter(
              item => item.roles.includes(activeRole) || activeRole === "Super Admin"
            );

            if (visibleItems.length === 0) return null;

            return (
              <div key={sIdx} className="space-y-0.5">
                {!collapsed && (
                  <p className="hidden lg:block px-2 text-[10px] font-bold tracking-wider uppercase text-slate-400 mb-1">
                    {section.title}
                  </p>
                )}

                {visibleItems.map(item => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;

                  return (
                    <button
                      key={item.id}
                      onClick={() => onSelectTab(item.id)}
                      title={item.label}
                      data-nav={item.id}
                      aria-current={isActive ? "page" : undefined}
                      className={`w-full flex items-center ${
                        collapsed ? "justify-center p-2" : "justify-center lg:justify-between p-2 lg:px-2.5 lg:py-1.5"
                      } text-xs font-semibold rounded-lg transition-all duration-150 ${
                        isActive
                          ? isLight
                            ? "bg-emerald-50 text-emerald-800 font-bold border border-emerald-200"
                            : "bg-cyan-500/10 text-cyan-400 font-bold border border-cyan-500/30"
                          : isLight
                            ? "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                            : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive
                              ? isLight
                                ? "text-emerald-700"
                                : "text-cyan-400"
                              : "text-slate-400"
                          }`}
                        />
                        {!collapsed && <span className="hidden lg:inline truncate">{item.label}</span>}
                      </div>

                      {!collapsed && item.alertBadge > 0 && (
                        <span className="hidden lg:inline-flex text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-rose-500 text-white animate-pulse">
                          {item.alertBadge}
                        </span>
                      )}

                      {collapsed && item.alertBadge > 0 && (
                        <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Footer: User Guide & Logout */}
      <div className="px-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1">
        <button
          onClick={onOpenHelp}
          className={`flex-1 flex items-center justify-center gap-1.5 p-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors`}
          title="User Guide"
        >
          <HelpCircle className="w-3.5 h-3.5" />
          {!collapsed && <span className="hidden lg:inline">User Guide</span>}
        </button>

        <button
          type="button"
          onClick={onLogout}
          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
          title="Log Out"
        >
          <LogOut className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
}
