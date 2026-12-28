import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Copy, Download, KeyRound, LogOut, ShieldCheck, Smartphone } from "lucide-react";
import { mfaEnable, mfaSetup, verifyMfa } from "../api";
import AuthCard, { AuthAlert, PrimaryButton, authStyles } from "../components/AuthCard";
import qrcode from "../lib/qrcode-generator.js";

// Draw the enrolment QR in the browser from the otpauth URI, so it works even when the
// server could not generate one (e.g. the Python "qrcode" package is missing). Returns an
// SVG string, or null if the URI is absent or encoding fails (the manual key still works).
function buildQrSvg(otpauthUri) {
  if (!otpauthUri) return null;
  try {
    const qr = qrcode(0, "M"); // auto version, ~15% error correction
    qr.addData(otpauthUri);
    qr.make();
    return qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
  } catch {
    return null;
  }
}

// ISO 27001 A.8.5 - two-factor sign-in screens.

const CODE_LENGTH = 6;

function CodeInput({ isLight, value, onChange, onComplete, autoFocus = true, disabled }) {
  const s = authStyles(isLight);
  return (
    <input
      autoFocus={autoFocus}
      required
      disabled={disabled}
      aria-label="6-digit authentication code"
      className={s.codeField}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={CODE_LENGTH}
      placeholder="••••••"
      value={value}
      onChange={event => {
        const digits = event.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH);
        onChange(digits);
        if (digits.length === CODE_LENGTH && onComplete) onComplete(digits);
      }}
    />
  );
}

/** Second sign-in step: authenticator code or a recovery code. */
export function MfaChallengeView({ challenge, onVerified, onCancel, currentTheme = "light" }) {
  const isLight = currentTheme === "light";
  const s = authStyles(isLight);
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async value => {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const response = await verifyMfa(challenge.mfa_token, value.trim());
      await onVerified(response);
    } catch (err) {
      setError(err.message || "Could not verify the code.");
      setCode("");
      setBusy(false);
    }
  };

  return (
    <AuthCard
      isLight={isLight}
      icon={ShieldCheck}
      eyebrow="Two-step verification"
      title={useRecovery ? "Enter a recovery code" : "Enter your authentication code"}
      subtitle={useRecovery
        ? "Use one of the recovery codes you saved when you set up two-factor authentication. Each code works once."
        : `Open your authenticator app and enter the 6-digit code for PMS AI (${challenge.username}).`}
    >
      <form onSubmit={event => { event.preventDefault(); submit(code); }} className="space-y-5">
        {useRecovery ? (
          <label className="block">
            <span className={s.label}>Recovery code</span>
            <input
              autoFocus
              required
              className={`${s.field} font-mono tracking-widest`}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={11}
              placeholder="xxxxx-xxxxx"
              value={code}
              onChange={event => setCode(event.target.value.trim())}
            />
          </label>
        ) : (
          <CodeInput isLight={isLight} value={code} onChange={setCode} onComplete={submit} disabled={busy} />
        )}
        <AuthAlert isLight={isLight}>{error}</AuthAlert>
        <PrimaryButton type="submit" busy={busy} busyLabel="Verifying…" disabled={busy || (useRecovery ? code.length < 10 : code.length !== CODE_LENGTH)}>
          Verify and sign in
        </PrimaryButton>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <button type="button" onClick={onCancel} className={`inline-flex items-center gap-1.5 font-semibold ${s.muted} hover:underline`}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />Back to sign in
          </button>
          <button type="button" onClick={() => { setUseRecovery(v => !v); setCode(""); setError(""); }} className={`font-semibold ${s.link}`}>
            {useRecovery ? "Use authenticator app" : "Use a recovery code"}
          </button>
        </div>
      </form>
    </AuthCard>
  );
}

/** Mandatory enrolment for roles that require MFA (and optional enrolment for others). */
export function MfaSetupView({ user, onDone, onLogout, currentTheme = "light" }) {
  const isLight = currentTheme === "light";
  const s = authStyles(isLight);
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState(null);
  const [enabledUser, setEnabledUser] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [saved, setSaved] = useState(false);
  const started = useRef(false);

  // Prefer a QR drawn in the browser from the otpauth URI; fall back to the server's SVG.
  const qrSvg = useMemo(
    () => buildQrSvg(setup?.otpauth_uri) || setup?.qr_svg || null,
    [setup?.otpauth_uri, setup?.qr_svg]
  );

  useEffect(() => {
    // Request the key once per screen (StrictMode mounts effects twice in development).
    if (started.current) return;
    started.current = true;
    mfaSetup()
      .then(setSetup)
      .catch(err => setError(err.message || "Could not start two-factor setup."));
  }, []);

  const confirm = async value => {
    if (busy || !setup) return;
    setError("");
    setBusy(true);
    try {
      const result = await mfaEnable(value);
      setRecoveryCodes(result.recovery_codes);
      setEnabledUser(result.user);
    } catch (err) {
      setError(err.message || "That code is not valid.");
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      window.setTimeout(() => setCopied(""), 2000);
    } catch {
      setError("Copy is blocked in this browser; select the text instead.");
    }
  };

  if (recoveryCodes) {
    const codesText = recoveryCodes.join("\n");
    const downloadCodes = () => {
      const blob = new Blob([`PMS AI recovery codes for ${user.username}\nEach code works once. Keep them somewhere safe.\n\n${codesText}\n`], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `pms-ai-recovery-codes-${user.username}.txt`;
      link.click();
      URL.revokeObjectURL(url);
      setSaved(true);
    };
    return (
      <AuthCard
        isLight={isLight}
        icon={KeyRound}
        eyebrow="Two-factor authentication is on"
        title="Save your recovery codes"
        subtitle="If you lose your phone, each of these codes lets you sign in once. They won't be shown again."
      >
        <ul className={`grid grid-cols-2 gap-2 rounded-2xl border p-4 ${s.panel}`}>
          {recoveryCodes.map(item => (
            <li key={item} className={`rounded-lg px-3 py-2 text-center font-mono text-sm font-semibold ${isLight ? "bg-white text-[#0f172a]" : "bg-[#0f172a] text-white"}`}>{item}</li>
          ))}
        </ul>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button type="button" onClick={() => { copy(codesText, "codes"); setSaved(true); }} className={s.secondaryButton}>
            {copied === "codes" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied === "codes" ? "Copied" : "Copy codes"}
          </button>
          <button type="button" onClick={downloadCodes} className={s.secondaryButton}>
            <Download className="h-4 w-4" />Download
          </button>
        </div>
        <label className={`mt-6 flex items-start gap-3 text-sm ${s.body}`}>
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#059669]" checked={saved} onChange={event => setSaved(event.target.checked)} />
          I have stored these codes somewhere safe (a password manager or printed copy).
        </label>
        <PrimaryButton type="button" className="mt-5" disabled={!saved} onClick={() => onDone(enabledUser)}>
          Continue to PMS AI
        </PrimaryButton>
      </AuthCard>
    );
  }

  const stepBadge = n => (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#10b981] to-[#0d9488] text-xs font-bold text-white">{n}</span>
  );

  return (
    <AuthCard
      isLight={isLight}
      wide
      icon={Smartphone}
      eyebrow={user.mfa_required ? "Required for your role" : "Account security"}
      title="Set up two-factor authentication"
      subtitle="Add PMS AI to an authenticator app on your phone. You'll enter a code from the app each time you sign in."
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-8 md:grid-cols-[240px_minmax(0,1fr)]">
        {/* QR + manual key */}
        <div className="min-w-0 space-y-4">
          <div className={`mx-auto flex aspect-square w-full max-w-[240px] items-center justify-center rounded-2xl border bg-white p-3 ${isLight ? "border-[#e2e8f0]" : "border-[#334155]"}`}>
            {qrSvg ? (
              <img alt="QR code to add PMS AI to your authenticator app" className="block h-full w-full max-w-full object-contain" src={`data:image/svg+xml;utf8,${encodeURIComponent(qrSvg)}`} />
            ) : (
              <span className="px-4 text-center text-xs text-[#64748b]">
                {error ? "Unavailable" : setup ? "QR code unavailable. Enter the key below in your authenticator app instead." : "Generating QR code…"}
              </span>
            )}
          </div>
          {setup && (
            <div>
              <span className={s.label}>Can't scan? Enter this key</span>
              <div className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${s.panel}`}>
                <code className={`min-w-0 flex-1 break-all font-mono text-[13px] font-semibold leading-relaxed ${s.title}`}>
                  {setup.secret.match(/.{1,4}/g).join(" ")}
                </code>
                <button type="button" onClick={() => copy(setup.secret, "key")} aria-label="Copy key" className={`rounded-lg p-1.5 ${s.link}`}>
                  {copied === "key" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </button>
              </div>
              <p className={`mt-1.5 text-[11px] ${s.muted}`}>Time-based (TOTP), 6 digits, 30 seconds.</p>
            </div>
          )}
        </div>

        {/* Steps + confirm */}
        <form onSubmit={event => { event.preventDefault(); confirm(code); }} className="flex min-w-0 flex-col gap-5">
          <ol className={`space-y-4 text-sm ${s.body}`}>
            <li className="flex gap-3">{stepBadge(1)}<span><strong className={s.title}>Install an authenticator app</strong><br />Microsoft Authenticator, Google Authenticator or Authy.</span></li>
            <li className="flex gap-3">{stepBadge(2)}<span><strong className={s.title}>Add an account</strong><br />Tap <em>+</em> in the app and scan the QR code, or type the key.</span></li>
            <li className="flex gap-3">{stepBadge(3)}<span><strong className={s.title}>Enter the 6-digit code</strong><br />Type the code the app shows for PMS AI.</span></li>
          </ol>
          <CodeInput isLight={isLight} value={code} onChange={setCode} onComplete={confirm} autoFocus={false} disabled={busy || !setup} />
          <AuthAlert isLight={isLight}>{error}</AuthAlert>
          <PrimaryButton type="submit" busy={busy} busyLabel="Checking…" disabled={busy || code.length !== CODE_LENGTH || !setup}>
            Turn on two-factor authentication
          </PrimaryButton>
          <button type="button" onClick={onLogout} className={`inline-flex items-center justify-center gap-1.5 self-center text-sm font-semibold ${s.muted} hover:underline`}>
            <LogOut className="h-4 w-4" aria-hidden="true" />Sign out
          </button>
        </form>
      </div>
    </AuthCard>
  );
}
