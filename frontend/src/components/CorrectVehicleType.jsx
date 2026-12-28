import React, { useEffect, useState } from "react";
import { Tag } from "lucide-react";
import { correctEventType, correctTicketType } from "../api";
import { CORRECTABLE_CLASSES, canonicalClass, vehicleLabel } from "../lib/vehicleClasses";

// Lets an operator set the true vehicle type of a counted vehicle. The backend
// updates the event and its ticket (repricing it while unpaid) and keeps the
// vehicle image as a labelled example for training the classifier.
// Pass eventId, or ticketId for a ticket (it uses the ticket's detection event).
export default function CorrectVehicleType({ eventId, ticketId, currentType, onCorrected }) {
  const current = canonicalClass(currentType);
  const [choice, setChoice] = useState(current);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  // Reset only when another vehicle is opened: after a save the parent passes the
  // new type as currentType, and the saved message should stay visible.
  useEffect(() => {
    setChoice(current);
    setResult(null);
    setError("");
  }, [eventId, ticketId]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const res = eventId
        ? await correctEventType(eventId, choice)
        : await correctTicketType(ticketId, choice);
      setResult(res);
      onCorrected?.(res);
    } catch (err) {
      setError(err?.message || "Could not save the vehicle type.");
    } finally {
      setSaving(false);
    }
  };

  const t = result?.ticket;
  // Once saved, the choices are hidden and only a one-line summary stays.
  if (result) {
    const price = !t ? ""
      : !t.repriced ? ` Ticket amount kept at PKR ${t.amount} (paid, synced or cancelled).`
      : t.old_amount !== t.amount ? ` Ticket repriced PKR ${t.old_amount} → ${t.amount}.`
      : "";
    return (
      <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 flex items-start gap-2 text-[11px] vt-ok">
        <Tag className="w-3.5 h-3.5 mt-px shrink-0" />
        <span>
          Vehicle type {result.changed ? "corrected to" : "confirmed as"} <span className="font-semibold">{vehicleLabel(result.vehicle_class)}</span>.
          {price}
        </span>
      </div>
    );
  }

  return (
    <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-2">
      <div className="flex items-center gap-2">
        <Tag className="w-3.5 h-3.5 text-orange-400" />
        <span className="text-xs font-bold text-slate-200">Correct vehicle type</span>
      </div>
      <p className="text-[11px] text-slate-400">
        Detected as <span className="font-semibold text-slate-200">{vehicleLabel(currentType)}</span>.
        Pick the real type; the ticket is repriced while unpaid, and the image is kept to train the detector.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {CORRECTABLE_CLASSES.map(c => (
          <button
            key={c.key}
            type="button"
            onClick={() => setChoice(c.key)}
            className={`vt-chip ${choice === c.key ? "vt-chip-on" : ""}`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] text-slate-500">
          {choice === current ? "Same type: saves it as a confirmed example." : `${vehicleLabel(current)} → ${vehicleLabel(choice)}`}
        </span>
        <button type="button" onClick={save} disabled={saving || !choice} className="btn-primary text-xs disabled:opacity-50">
          {saving ? "Saving…" : choice === current ? "Confirm type" : "Save correction"}
        </button>
      </div>
      {error && <div className="text-[11px] vt-err">{error}</div>}
    </div>
  );
}
