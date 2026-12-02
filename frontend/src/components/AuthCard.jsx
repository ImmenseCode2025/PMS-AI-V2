import React from "react";
import { AlertTriangle, Cpu, Loader2 } from "lucide-react";

// Shared frame for the sign-in follow-up screens (password change, two-factor setup and challenge).
// Uses explicit colours like LoginView so the global light-theme class overrides don't apply.

export const authStyles = isLight => ({
  page: isLight ? "bg-[#f4faf6]" : "bg-[#070d1a]",
  card: isLight
    ? "bg-white border-[#e2efe6] shadow-[#064e3b]/10"
    : "bg-[#0f172a] border-[#1e293b] shadow-black/40",
  title: isLight ? "text-[#0f172a]" : "text-white",
  body: isLight ? "text-[#475569]" : "text-[#cbd5e1]",
  muted: isLight ? "text-[#64748b]" : "text-[#94a3b8]",
  label: `mb-1.5 block text-xs font-bold ${isLight ? "text-[#334155]" : "text-[#cbd5e1]"}`,
  field: `h-12 w-full rounded-xl border px-4 text-sm outline-none transition focus:border-[#10b981] focus:ring-4 focus:ring-[#10b981]/15 ${
    isLight
      ? "border-[#e2e8f0] bg-[#f8fafc] text-[#0f172a] placeholder:text-[#94a3b8]"
      : "border-[#334155] bg-[#0b1220] text-[#f8fafc] placeholder:text-[#64748b]"
  }`,
  codeField: `h-14 w-full rounded-xl border px-4 text-center font-mono text-2xl font-bold tracking-[0.45em] outline-none transition focus:border-[#10b981] focus:ring-4 focus:ring-[#10b981]/15 ${
    isLight
      ? "border-[#e2e8f0] bg-[#f8fafc] text-[#0f172a] placeholder:text-[#cbd5e1]"
      : "border-[#334155] bg-[#0b1220] text-[#f8fafc] placeholder:text-[#334155]"
  }`,
  panel: isLight ? "border-[#e2e8f0] bg-[#f8fafc]" : "border-[#334155] bg-[#0b1220]",
  secondaryButton: `inline-flex h-11 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition ${
    isLight
      ? "border-[#e2e8f0] text-[#334155] hover:border-[#10b981] hover:text-[#059669]"
      : "border-[#334155] text-[#cbd5e1] hover:border-[#10b981] hover:text-[#34d399]"
  }`,
  link: isLight ? "text-[#059669] hover:text-[#047857]" : "text-[#34d399] hover:text-[#6ee7b7]",
});

export function PrimaryButton({ busy, busyLabel, children, className = "", ...props }) {
  return (
    <button
      {...props}
      className={`flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#059669] to-[#0d9488] px-4 text-sm font-bold text-white shadow-lg shadow-[#064e3b]/20 transition hover:from-[#10b981] hover:to-[#14b8a6] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#10b981]/30 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{busyLabel}</> : children}
    </button>
  );
}

export function AuthAlert({ isLight, tone = "error", children }) {
  if (!children) return null;
  const tones = {
    error: isLight ? "border-[#fecdd3] bg-[#fff1f2] text-[#be123c]" : "border-[#f43f5e]/30 bg-[#f43f5e]/10 text-[#fda4af]",
    info: isLight ? "border-[#bae6fd] bg-[#f0f9ff] text-[#0369a1]" : "border-[#38bdf8]/30 bg-[#38bdf8]/10 text-[#7dd3fc]",
  };
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl border px-3.5 py-3 text-xs font-medium ${tones[tone]}`}>
      <AlertTriangle className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export default function AuthCard({ isLight, icon: Icon, eyebrow, title, subtitle, wide = false, children }) {
  const s = authStyles(isLight);
  return (
    <main className={`flex min-h-[100dvh] w-full flex-col overflow-y-auto px-4 py-8 sm:py-12 ${s.page}`}>
      {/* my-auto centres vertically without clipping when the content is taller than the screen */}
      <div className={`mx-auto my-auto w-full min-w-0 ${wide ? "max-w-[760px]" : "max-w-[460px]"}`}>
        <div className="mb-6 flex items-center justify-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#10b981] to-[#0d9488] text-white shadow-lg shadow-[#064e3b]/20">
            <Cpu className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className={`text-base font-black tracking-tight ${s.title}`}>PMS AI</p>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#059669]">Parking Management</p>
          </div>
        </div>
        <section className={`rounded-[28px] border p-6 shadow-2xl sm:p-10 ${s.card}`}>
          <div className="flex items-start gap-4">
            {Icon && (
              <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${isLight ? "bg-[#ecfdf5] text-[#059669]" : "bg-[#10b981]/10 text-[#34d399]"}`}>
                <Icon className="h-6 w-6" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0">
              {eyebrow && <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#059669]">{eyebrow}</p>}
              <h1 className={`mt-0.5 text-[22px] font-black leading-tight tracking-tight sm:text-[26px] ${s.title}`}>{title}</h1>
              {subtitle && <p className={`mt-1.5 text-sm leading-relaxed ${s.muted}`}>{subtitle}</p>}
            </div>
          </div>
          <div className="mt-7">{children}</div>
        </section>
      </div>
    </main>
  );
}
