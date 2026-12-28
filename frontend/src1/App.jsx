import React, { useState, useEffect, lazy, Suspense } from "react";
import Navbar from "./components/Navbar";
import Sidebar from "./components/Sidebar";
import MobileNav from "./components/MobileNav";
import CommandPalette from "./components/CommandPalette";
import SystemHelpModal from "./components/SystemHelpModal";
import LoginView from "./views/LoginView";
import ChangePasswordView from "./views/ChangePasswordView";
import { MfaChallengeView, MfaSetupView } from "./views/MfaViews";

import { getSites, getAlerts, getCurrentUser, login, logout, startMediaTokenRefresh, stopMediaTokenRefresh } from "./api";

// Tab views load on first use, so the sign-in screens don't wait for charts, reports, etc.
const LiveMonitoringView = lazy(() => import("./views/LiveMonitoringView"));
const AIConfigStudioView = lazy(() => import("./views/AIConfigStudioView"));
const ParkingTicketsView = lazy(() => import("./views/ParkingTicketsView"));
const AnalyticsReportsView = lazy(() => import("./views/AnalyticsReportsView"));
const CustomReportsView = lazy(() => import("./views/CustomReportsView"));
const CamerasView = lazy(() => import("./views/CamerasView"));
const SitesView = lazy(() => import("./views/SitesView"));
const AlertsView = lazy(() => import("./views/AlertsView"));
const SettingsView = lazy(() => import("./views/SettingsView"));

export default function App() {
  // Start on Live Monitoring by default for standard operational view
  const [activeTab, setActiveTab] = useState("monitoring");
  const [sites, setSites] = useState([]);
  const [selectedSiteId, setSelectedSiteId] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [alertCount, setAlertCount] = useState(0);
  const [initialConfigCamId, setInitialConfigCamId] = useState(null);
  const [mediaReady, setMediaReady] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState(null);

  // Command Palette & Help Modal State
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Theme Management (Light vs Dark)
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem("pms_theme") || "light";
  });
  const activeRole = currentUser?.role || "";

  useEffect(() => {
    localStorage.setItem("pms_theme", theme);
    // Match the mobile browser / installed-app status bar to the app theme.
    document.querySelectorAll('meta[name="theme-color"]').forEach(meta => {
      meta.setAttribute("content", theme === "light" ? "#ffffff" : "#0b1120");
    });
    if (theme === "light") {
      document.documentElement.classList.add("theme-light");
      document.body.classList.add("theme-light");
    } else {
      document.documentElement.classList.remove("theme-light");
      document.body.classList.remove("theme-light");
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => (prev === "light" ? "dark" : "light"));
  };

  const handleThemeChange = newTheme => {
    setTheme(newTheme);
  };

  // Global Keyboard Shortcuts (Ctrl+K or Cmd+K for Command Hub, ? for Help Guide)
  useEffect(() => {
    const handleGlobalKeyDown = e => {
      const isInput = ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsCommandPaletteOpen(prev => !prev);
      } else if (e.key === "?" && !isInput) {
        e.preventDefault();
        setIsHelpModalOpen(prev => !prev);
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const token = localStorage.getItem("pms_token");
    if (!token) {
      setAuthLoading(false);
      return () => { cancelled = true; };
    }
    getCurrentUser()
      .then(user => { if (!cancelled) setCurrentUser(user); })
      .catch(() => {
        localStorage.removeItem("pms_token");
        if (!cancelled) setCurrentUser(null);
      })
      .finally(() => { if (!cancelled) setAuthLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // Session revoked/expired elsewhere, or the server demands a password change.
  useEffect(() => {
    const onSessionEnded = () => {
      stopMediaTokenRefresh();
      setMediaReady(false);
      setCurrentUser(null);
    };
    const onPasswordChangeRequired = () => {
      setCurrentUser(user => (user ? { ...user, must_change_password: true } : user));
    };
    const onMfaSetupRequired = () => {
      setCurrentUser(user => (user ? { ...user, mfa_setup_required: true } : user));
    };
    window.addEventListener("pms:session-ended", onSessionEnded);
    window.addEventListener("pms:password-change-required", onPasswordChangeRequired);
    window.addEventListener("pms:mfa-setup-required", onMfaSetupRequired);
    return () => {
      window.removeEventListener("pms:session-ended", onSessionEnded);
      window.removeEventListener("pms:password-change-required", onPasswordChangeRequired);
      window.removeEventListener("pms:mfa-setup-required", onMfaSetupRequired);
    };
  }, []);

  // Camera streams, snapshots and the live feed need a signed media token before views render.
  const sessionActive = Boolean(currentUser && !currentUser.must_change_password && !currentUser.mfa_setup_required);
  useEffect(() => {
    if (!sessionActive) return undefined;
    let cancelled = false;
    startMediaTokenRefresh()
      .catch(error => console.warn("Could not obtain media token", error))
      .finally(() => { if (!cancelled) setMediaReady(true); });
    return () => {
      cancelled = true;
      stopMediaTokenRefresh();
      setMediaReady(false);
    };
  }, [sessionActive]);

  const handleMfaVerified = async response => {
    localStorage.setItem("pms_token", response.access_token);
    setMfaChallenge(null);
    setCurrentUser(response.user);
    setActiveTab("monitoring");
    if (typeof response.recovery_codes_remaining === "number" && response.recovery_codes_remaining <= 2) {
      window.alert(`You have ${response.recovery_codes_remaining} recovery codes left. Ask an administrator to reset two-factor authentication to get new ones.`);
    }
  };

  const handleMfaEnabled = user => {
    setCurrentUser(current => ({ ...current, ...user }));
  };

  const handlePasswordChanged = async response => {
    localStorage.setItem("pms_token", response.access_token);
    setCurrentUser(response.user);
    setActiveTab("monitoring");
  };

  const handleLogin = async (username, password) => {
    const response = await login(username, password);
    if (response.mfa_required) {
      setMfaChallenge(response);
      return;
    }
    localStorage.setItem("pms_token", response.access_token);
    setCurrentUser(response.user);
    setActiveTab("monitoring");
  };

  const handleLogout = async () => {
    try { await logout(); } catch (error) { console.warn("Logout request did not complete", error); }
    localStorage.removeItem("pms_token");
    stopMediaTokenRefresh();
    setCurrentUser(null);
    setActiveTab("monitoring");
    setSites([]);
    setAlertCount(0);
  };

  // Load sites and active alerts (one poll at a time, so a slow server doesn't get a pile-up).
  const globalPollInFlight = React.useRef(false);
  const loadGlobalState = async () => {
    if (globalPollInFlight.current) return;
    globalPollInFlight.current = true;
    try {
      const [sitesData, alertsData] = await Promise.all([
        getSites().catch(() => []),
        getAlerts({ status: "Active" }).catch(() => [])
      ]);
      setSites(sitesData);
      setAlertCount(alertsData.length);
    } catch (e) {
      console.error("Failed to load initial data", e);
    } finally {
      globalPollInFlight.current = false;
    }
  };

  useEffect(() => {
    if (!sessionActive) return undefined;
    loadGlobalState();
    const interval = setInterval(loadGlobalState, 10000);
    return () => clearInterval(interval);
  }, [sessionActive]);

  const handleOpenConfigStudio = cameraId => {
    setInitialConfigCamId(cameraId);
    setActiveTab("ai_config");
  };

  const isLight = theme === "light";

  if (authLoading) {
    return <div className="flex h-[100dvh] items-center justify-center bg-slate-950 text-sm font-semibold text-slate-300">Checking your session…</div>;
  }
  if (!currentUser && mfaChallenge) {
    return <MfaChallengeView challenge={mfaChallenge} onVerified={handleMfaVerified} onCancel={() => setMfaChallenge(null)} currentTheme={theme} />;
  }
  if (!currentUser) return <LoginView onLogin={handleLogin} currentTheme={theme} />;
  if (currentUser.must_change_password) {
    return <ChangePasswordView user={currentUser} onChanged={handlePasswordChanged} onLogout={handleLogout} currentTheme={theme} />;
  }
  if (currentUser.mfa_setup_required) {
    return <MfaSetupView user={currentUser} onDone={handleMfaEnabled} onLogout={handleLogout} currentTheme={theme} />;
  }
  if (!mediaReady) {
    return <div className={`flex h-[100dvh] items-center justify-center text-sm font-semibold ${theme === "light" ? "bg-[#f4faf6] text-[#64748b]" : "bg-[#070d1a] text-[#94a3b8]"}`}>Preparing secure session…</div>;
  }

  return (
    <div
      className={`h-[100dvh] safe-x flex flex-col overflow-hidden transition-colors ${
        isLight ? "bg-[#f4faf6] text-slate-800" : "bg-[var(--bg-primary)] text-slate-100"
      }`}
    >
      {/* Top Navbar */}
      <Navbar
        sites={sites}
        selectedSiteId={selectedSiteId}
        onSelectSite={setSelectedSiteId}
        activeRole={activeRole}
        currentUser={currentUser}
        onLogout={handleLogout}
        alertCount={alertCount}
        onOpenAlerts={() => setActiveTab("alerts")}
        currentTheme={theme}
        onToggleTheme={toggleTheme}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onOpenHelp={() => setIsHelpModalOpen(true)}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Sidebar */}
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          activeRole={activeRole}
          alertCount={alertCount}
          currentTheme={theme}
          onOpenHelp={() => setIsHelpModalOpen(true)}
          onLogout={handleLogout}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        />

        {/* Main Content Area - Clean, focused, uncluttered */}
        <main
          className={`flex-1 min-w-0 min-h-0 mobile-nav-offset ${
            activeTab === "monitoring"
              ? "p-2.5 overflow-y-auto overflow-x-hidden lg:overflow-hidden lg:flex lg:flex-col"
              : activeTab === "ai_config"
                ? "p-2.5 overflow-y-auto overflow-x-hidden lg:overflow-hidden lg:flex lg:flex-col"
              : "p-3 sm:p-6 overflow-y-auto overflow-x-hidden"
          } transition-colors ${isLight ? "bg-[#f4faf6]" : ""}`}
        >
          <Suspense fallback={<div className={`p-6 text-sm font-semibold ${isLight ? "text-slate-500" : "text-slate-400"}`}>Loading…</div>}>
          {activeTab === "monitoring" && (
            <LiveMonitoringView
              sites={sites}
              selectedSiteId={selectedSiteId}
              onSelectSite={setSelectedSiteId}
              onOpenConfigStudio={handleOpenConfigStudio}
              currentTheme={theme}
            />
          )}

          {activeTab === "ai_config" && (
            <AIConfigStudioView
              initialCameraId={initialConfigCamId}
              onConfigPublished={() => setActiveTab("monitoring")}
              currentTheme={theme}
            />
          )}

          {activeTab === "tickets" && (
            <ParkingTicketsView selectedSiteId={selectedSiteId} currentTheme={theme} />
          )}

          {activeTab === "analytics" && (
            <AnalyticsReportsView
              selectedSiteId={selectedSiteId}
              onSelectSite={setSelectedSiteId}
              sites={sites}
              currentTheme={theme}
            />
          )}

          {activeTab === "custom_reports" && (
            <CustomReportsView sites={sites} selectedSiteId={selectedSiteId} />
          )}

          {activeTab === "cameras" && (
            <CamerasView
              selectedSiteId={selectedSiteId}
              onOpenConfigStudio={handleOpenConfigStudio}
              currentTheme={theme}
            />
          )}

          {activeTab === "sites" && (
            <SitesView
              onSelectSite={id => {
                setSelectedSiteId(id);
                setActiveTab("monitoring");
              }}
              currentTheme={theme}
            />
          )}

          {activeTab === "alerts" && (
            <AlertsView selectedSiteId={selectedSiteId} currentTheme={theme} />
          )}

          {activeTab === "settings" && (
            <SettingsView currentTheme={theme} onThemeChange={handleThemeChange} currentUser={currentUser} />
          )}
          </Suspense>
        </main>
      </div>

      {/* Phone navigation: bottom tab bar + slide-out menu */}
      <MobileNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activeRole={activeRole}
        currentUser={currentUser}
        alertCount={alertCount}
        currentTheme={theme}
        onToggleTheme={toggleTheme}
        onOpenHelp={() => setIsHelpModalOpen(true)}
        onLogout={handleLogout}
        menuOpen={mobileMenuOpen}
        onMenuOpenChange={setMobileMenuOpen}
      />

      {/* Command Palette Modal (Ctrl + K) */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onSelectTab={setActiveTab}
        onSelectSite={setSelectedSiteId}
        onOpenConfigStudio={handleOpenConfigStudio}
        currentTheme={theme}
        onToggleTheme={toggleTheme}
        sites={sites}
      />

      {/* Human User Guide & System Shortcuts Modal (?) */}
      <SystemHelpModal
        isOpen={isHelpModalOpen}
        onClose={() => setIsHelpModalOpen(false)}
        currentTheme={theme}
      />
    </div>
  );
}
