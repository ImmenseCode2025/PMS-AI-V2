import React, { useState } from "react";
import { Check, Circle, Eye, EyeOff, KeyRound, LogOut } from "lucide-react";
import { changePassword } from "../api";
import AuthCard, { AuthAlert, PrimaryButton, authStyles } from "../components/AuthCard";

const RULES = [
  { test: p => p.length >= 12, label: "At least 12 characters" },
  { test: p => /[a-z]/.test(p), label: "A lowercase letter" },
  { test: p => /[A-Z]/.test(p), label: "An uppercase letter" },
  { test: p => /\d/.test(p), label: "A number" },
  { test: p => /[^A-Za-z0-9]/.test(p), label: "A symbol" },
];

// Shown when the account still uses a temporary, default or weak password (ISO 27001 A.5.17).
export default function ChangePasswordView({ user, onChanged, onLogout, currentTheme = "light" }) {
  const isLight = currentTheme === "light";
  const s = authStyles(isLight);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const allRulesMet = RULES.every(rule => rule.test(next));
  const mismatch = confirm.length > 0 && next !== confirm;
  const canSubmit = current && allRulesMet && next === confirm && !saving;

  const handleSubmit = async event => {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      const response = await changePassword(current, next);
      await onChanged(response);
    } catch (err) {
      setError(err.message || "Could not change the password.");
      setSaving(false);
    }
  };

  const type = show ? "text" : "password";

  return (
    <AuthCard
      isLight={isLight}
      icon={KeyRound}
      eyebrow="Account security"
      title="Choose a new password"
      subtitle={`${user?.full_name || user?.username}, your current password is temporary or doesn't meet the security policy.`}
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <label className="block">
          <span className={s.label}>Current password</span>
          <input type={type} autoComplete="current-password" required className={s.field} value={current} onChange={e => setCurrent(e.target.value)} />
        </label>
        <label className="block">
          <span className={s.label}>New password</span>
          <span className="relative block">
            <input type={type} autoComplete="new-password" required className={`${s.field} pr-12`} value={next} onChange={e => setNext(e.target.value)} />
            <button type="button" onClick={() => setShow(v => !v)} aria-label={show ? "Hide passwords" : "Show passwords"} className={`absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg ${s.muted}`}>
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </span>
        </label>
        <ul className={`grid grid-cols-1 gap-1.5 rounded-xl border p-3 text-xs sm:grid-cols-2 ${s.panel}`} aria-label="Password requirements">
          {RULES.map(rule => {
            const ok = rule.test(next);
            return (
              <li key={rule.label} className={`flex items-center gap-2 ${ok ? "font-semibold text-[#059669]" : s.muted}`}>
                {ok ? <Check className="h-3.5 w-3.5" /> : <Circle className="h-3 w-3" />}{rule.label}
              </li>
            );
          })}
          <li className={`flex items-center gap-2 sm:col-span-2 ${s.muted}`}><Circle className="h-3 w-3" />Must not contain your username or email</li>
        </ul>
        <label className="block">
          <span className={s.label}>Confirm new password</span>
          <input type={type} autoComplete="new-password" required className={s.field} value={confirm} onChange={e => setConfirm(e.target.value)} />
          {mismatch && <span className="mt-1.5 block text-[11px] font-semibold text-[#e11d48]">The passwords don't match yet.</span>}
        </label>
        <AuthAlert isLight={isLight}>{error}</AuthAlert>
        <PrimaryButton type="submit" busy={saving} busyLabel="Saving…" disabled={!canSubmit}>Change password</PrimaryButton>
        <button type="button" onClick={onLogout} className={`mx-auto flex items-center gap-1.5 text-sm font-semibold ${s.muted} hover:underline`}>
          <LogOut className="h-4 w-4" aria-hidden="true" />Sign out
        </button>
      </form>
    </AuthCard>
  );
}
