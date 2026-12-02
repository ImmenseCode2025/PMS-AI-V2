import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  ScanLine,
  Ticket,
  UserRound
} from "lucide-react";

const FEATURES = [
  { Icon: ScanLine, title: "Live AI vehicle counting", text: "Every gate, every camera, one count per vehicle." },
  { Icon: Ticket, title: "Automatic ticket reconciliation", text: "Spot tickets without vehicles, and vehicles without tickets." },
  { Icon: BarChart3, title: "Traffic analytics & reports", text: "Peak hours, vehicle mix and camera health at a glance." }
];

// Decorative illustration: a lane seen from a CCTV camera, a counting gate and
// a car being detected and counted as it drives through.
function GateScene({ className = "" }) {
  return (
    <svg viewBox="0 0 400 250" className={className} role="img" aria-label="Illustration of a car being detected and counted at a parking gate">
      <defs>
        <linearGradient id="login-scene-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0b3d2e" />
          <stop offset="1" stopColor="#072a20" />
        </linearGradient>
        <pattern id="login-scene-grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M20 0H0V20" fill="none" stroke="#ffffff" strokeOpacity="0.04" />
        </pattern>
        <clipPath id="login-scene-clip">
          <rect x="0" y="0" width="400" height="250" rx="18" />
        </clipPath>
      </defs>
      <g clipPath="url(#login-scene-clip)">
        <rect width="400" height="250" fill="url(#login-scene-bg)" />
        <rect width="400" height="250" fill="url(#login-scene-grid)" />
        {/* Lane */}
        <rect x="120" y="0" width="160" height="250" fill="#0a2e23" />
        <line x1="120" y1="0" x2="120" y2="250" stroke="#facc15" strokeOpacity="0.55" strokeWidth="3" />
        <line x1="280" y1="0" x2="280" y2="250" stroke="#facc15" strokeOpacity="0.55" strokeWidth="3" />
        <line x1="200" y1="0" x2="200" y2="250" stroke="#ffffff" strokeOpacity="0.28" strokeWidth="3" strokeDasharray="14 12" />
        {/* Parked car + guard booth */}
        <rect x="36" y="150" width="46" height="74" rx="10" fill="#94a3b8" fillOpacity="0.5" />
        <rect x="318" y="96" width="50" height="42" rx="6" fill="#f43f5e" fillOpacity="0.16" stroke="#fb7185" strokeOpacity="0.7" strokeDasharray="5 4" />
        {/* Counting gate with its 180° range */}
        <path d="M168 140 A32 32 0 0 0 232 140 Z" fill="#34d399" fillOpacity="0.16" stroke="#34d399" strokeOpacity="0.8" strokeWidth="1.5" />
        <line x1="128" y1="140" x2="272" y2="140" stroke="#f59e0b" strokeWidth="4" strokeLinecap="round" />
        <circle cx="128" cy="140" r="6" fill="#10b981" stroke="#ffffff" strokeWidth="2" />
        <circle cx="272" cy="140" r="6" fill="#f59e0b" stroke="#ffffff" strokeWidth="2" />
        {/* Moving, detected car */}
        <g className="login-car">
          <rect x="174" y="-4" width="52" height="84" rx="6" fill="none" stroke="#34d399" strokeWidth="2" />
          <rect x="174" y="-22" width="62" height="16" rx="4" fill="#065f46" />
          <text x="180" y="-11" fill="#ecfdf5" fontSize="9" fontWeight="700" fontFamily="Plus Jakarta Sans, sans-serif">CAR 96%</text>
          <rect x="180" y="2" width="40" height="72" rx="11" fill="#e2e8f0" />
          <rect x="185" y="12" width="30" height="15" rx="4" fill="#475569" />
          <rect x="185" y="52" width="30" height="11" rx="3" fill="#64748b" />
        </g>
        {/* HUD */}
        <g>
          <rect x="14" y="14" width="96" height="24" rx="12" fill="#020617" fillOpacity="0.55" />
          <circle cx="29" cy="26" r="4" fill="#f43f5e" className="login-live-dot" />
          <text x="40" y="30" fill="#e2e8f0" fontSize="10" fontWeight="700" fontFamily="Plus Jakarta Sans, sans-serif">LIVE · GATE 1</text>
        </g>
        <g className="login-counted">
          <rect x="246" y="186" width="118" height="28" rx="14" fill="#10b981" />
          <path d="M261 200 l5 5 l9 -10" fill="none" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <text x="282" y="204" fill="#ffffff" fontSize="11" fontWeight="800" fontFamily="Plus Jakarta Sans, sans-serif">Counted</text>
        </g>
      </g>
      <rect x="0.5" y="0.5" width="399" height="249" rx="18" fill="none" stroke="#ffffff" strokeOpacity="0.12" />
    </svg>
  );
}

export default function LoginView({ onLogin, currentTheme = "light" }) {
  const isLight = currentTheme === "light";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async event => {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      await onLogin(username.trim(), password);
    } catch (err) {
      setError(err.message || "Could not sign in. Check your details and try again.");
    } finally {
      setLoading(false);
    }
  };

  const trackCapsLock = event => {
    if (typeof event.getModifierState === "function") setCapsLock(event.getModifierState("CapsLock"));
  };

  const fieldClass = `h-12 w-full rounded-xl border pl-11 text-sm outline-none transition focus:border-[#10b981] focus:ring-4 focus:ring-[#10b981]/15 ${
    isLight
      ? "border-[#e2e8f0] bg-[#f8fafc] text-[#0f172a] placeholder:text-[#94a3b8]"
      : "border-[#334155] bg-[#0b1220] text-[#f8fafc] placeholder:text-[#64748b]"
  }`;
  const labelClass = `mb-1.5 block text-xs font-bold ${isLight ? "text-[#334155]" : "text-[#cbd5e1]"}`;

  return (
    <main
      className={`h-[100dvh] w-full overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] ${
        isLight ? "bg-[#f4faf6]" : "bg-[#070d1a]"
      }`}
    >
      <style>{`
        @keyframes login-drive { 0% { transform: translateY(-110px); } 100% { transform: translateY(300px); } }
        @keyframes login-counted { 0%, 38% { opacity: 0; transform: translateY(6px); } 46%, 80% { opacity: 1; transform: translateY(0); } 90%, 100% { opacity: 0; } }
        @keyframes login-blink { 50% { opacity: 0.25; } }
        .login-car { animation: login-drive 5.5s linear infinite; }
        .login-counted { animation: login-counted 5.5s ease-out infinite; }
        .login-live-dot { animation: login-blink 1.4s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .login-car { animation: none; transform: translateY(110px); }
          .login-counted, .login-live-dot { animation: none; opacity: 1; }
        }
      `}</style>

      {/* ---------- Brand panel (desktop / tablet landscape) ---------- */}
      <aside className="relative hidden overflow-hidden bg-[#052e22] text-white lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-[#10b981]/20 blur-3xl" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-40 -left-24 h-[28rem] w-[28rem] rounded-full bg-[#14b8a6]/15 blur-3xl" aria-hidden="true" />

        <div className="relative flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#10b981] to-[#0d9488] shadow-lg shadow-black/20">
            <Cpu className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <p className="text-lg font-black tracking-tight">PMS AI</p>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#6ee7b7]">Parking Management</p>
          </div>
        </div>

        <div className="relative my-10 max-w-xl">
          <h2 className="text-4xl font-black leading-[1.1] tracking-tight xl:text-5xl">
            Every vehicle,<br />
            <span className="bg-gradient-to-r from-[#6ee7b7] to-[#5eead4] bg-clip-text text-transparent">seen and counted.</span>
          </h2>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-[#a7f3d0]/80">
            AI analytics on your CCTV cameras, matched against parking tickets in real time.
          </p>
          <GateScene className="mt-8 w-full max-w-lg drop-shadow-2xl" />
        </div>

        <ul className="relative grid gap-4 xl:grid-cols-3">
          {FEATURES.map(({ Icon, title, text }) => (
            <li key={title} className="flex gap-3 xl:flex-col xl:gap-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[#6ee7b7]">
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-bold">{title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-[#a7f3d0]/70">{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </aside>

      {/* ---------- Sign-in ---------- */}
      <section className="flex min-h-full flex-col safe-pb lg:items-center lg:justify-center lg:px-10">
        {/* Phone / tablet-portrait brand band */}
        <div className="relative overflow-hidden bg-[#052e22] px-6 pb-16 pt-[calc(2.25rem+env(safe-area-inset-top))] text-white lg:hidden">
          <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-[#10b981]/25 blur-3xl" aria-hidden="true" />
          <div className="relative mx-auto flex max-w-md items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#10b981] to-[#0d9488] shadow-lg shadow-black/20">
              <Cpu className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <p className="text-lg font-black tracking-tight">PMS AI</p>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#6ee7b7]">Parking Management</p>
            </div>
          </div>
          <p className="relative mx-auto mt-5 max-w-md text-2xl font-black leading-tight tracking-tight">
            Every vehicle, <span className="text-[#6ee7b7]">seen and counted.</span>
          </p>
        </div>

        <div
          className={`relative -mt-8 flex-1 rounded-t-[28px] px-6 pb-8 pt-8 sm:px-10 lg:mt-0 lg:w-full lg:max-w-[440px] lg:flex-none lg:rounded-[28px] lg:border lg:p-10 lg:shadow-2xl ${
            isLight
              ? "bg-white lg:border-[#e2efe6] lg:shadow-[#064e3b]/10"
              : "bg-[#0f172a] lg:border-[#1e293b] lg:shadow-black/40"
          }`}
        >
          <div className="mx-auto w-full max-w-md lg:max-w-none">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#059669]">Welcome back</p>
            <h1 className={`mt-1.5 text-[26px] font-black tracking-tight ${isLight ? "text-[#0f172a]" : "text-white"}`}>
              Sign in to your account
            </h1>
            <p className={`mt-1.5 text-sm leading-relaxed ${isLight ? "text-[#64748b]" : "text-[#94a3b8]"}`}>
              Use your work credentials to open the operations dashboard.
            </p>

            <form onSubmit={submit} className="mt-7 space-y-5" noValidate={false}>
              <label className="block">
                <span className={labelClass}>Username or email</span>
                <span className="relative block">
                  <UserRound className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94a3b8]" aria-hidden="true" />
                  <input
                    required
                    autoFocus
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    value={username}
                    onChange={event => setUsername(event.target.value)}
                    placeholder="name@example.com"
                    className={`${fieldClass} pr-3`}
                  />
                </span>
              </label>

              <label className="block">
                <span className={labelClass}>Password</span>
                <span className="relative block">
                  <LockKeyhole className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94a3b8]" aria-hidden="true" />
                  <input
                    required
                    autoComplete="current-password"
                    enterKeyHint="go"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={event => setPassword(event.target.value)}
                    onKeyDown={trackCapsLock}
                    onKeyUp={trackCapsLock}
                    onBlur={() => setCapsLock(false)}
                    placeholder="Enter your password"
                    aria-describedby={capsLock ? "login-capslock" : undefined}
                    className={`${fieldClass} pr-12`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(value => !value)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className={`absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg transition ${
                      isLight ? "text-[#94a3b8] hover:text-[#059669]" : "text-[#64748b] hover:text-[#34d399]"
                    }`}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </span>
                {capsLock && (
                  <span id="login-capslock" className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[#d97706]">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Caps Lock is on
                  </span>
                )}
              </label>

              {error && (
                <p
                  role="alert"
                  className={`flex items-start gap-2 rounded-xl border px-3.5 py-3 text-xs font-medium ${
                    isLight ? "border-[#fecdd3] bg-[#fff1f2] text-[#be123c]" : "border-[#f43f5e]/30 bg-[#f43f5e]/10 text-[#fda4af]"
                  }`}
                >
                  <AlertTriangle className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#059669] to-[#0d9488] px-4 text-sm font-bold text-white shadow-lg shadow-[#064e3b]/20 transition hover:from-[#10b981] hover:to-[#14b8a6] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#10b981]/30 disabled:cursor-wait disabled:opacity-70"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Signing in…
                  </>
                ) : (
                  <>
                    Sign in <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </form>

            {/* Compact feature reminder on phones / tablets */}
            <ul className={`mt-8 grid gap-3 border-t pt-6 lg:hidden ${isLight ? "border-[#f1f5f9]" : "border-[#1e293b]"}`}>
              {FEATURES.map(({ Icon, title }) => (
                <li key={title} className={`flex items-center gap-3 text-xs font-semibold ${isLight ? "text-[#475569]" : "text-[#94a3b8]"}`}>
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${isLight ? "bg-[#ecfdf5] text-[#059669]" : "bg-[#10b981]/10 text-[#34d399]"}`}>
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  {title}
                </li>
              ))}
            </ul>

            <p className={`mt-8 flex items-center justify-center gap-2 text-[11px] ${isLight ? "text-[#94a3b8]" : "text-[#64748b]"}`}>
              <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
              Access is managed by your system administrator.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
