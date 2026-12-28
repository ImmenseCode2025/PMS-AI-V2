import React, { useEffect, useState } from "react";
import { Brain } from "lucide-react";
import { getTypeRefinerStatus } from "../api";
import { vehicleLabel } from "../lib/vehicleClasses";

// Times from the backend are UTC without a zone suffix.
const fmt = iso => {
  if (!iso) return "—";
  const d = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`);
  return isNaN(d) ? iso : d.toLocaleString();
};
const pct = v => (v == null ? "—" : `${Math.round(v * 100)}%`);

const RESULT_TEXT = {
  published: "New model published",
  kept: "Trained, not published",
  waiting: "Waiting for more examples",
  skipped: "Skipped (no new corrections)",
  failed: "Training failed",
};

// Status of the site-trained vehicle type classifier (retrained from
// operators' "Correct vehicle type" choices every few hours).
export default function TypeRefinerStatus() {
  const [s, setS] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getTypeRefinerStatus().then(setS).catch(e => setError(e?.message || "Could not load status"));
  }, []);

  if (error) return <p className="text-xs vt-err">{error}</p>;
  if (!s) return <p className="text-xs text-slate-500">Loading…</p>;

  const run = s.last_run;
  const model = s.active_model;
  const types = s.refined_types || [];
  return (
    <div className="space-y-3 text-xs">
      <p className="text-[11px] text-slate-400">
        Retrains every {s.interval_hours} hours from vehicle types corrected or confirmed on the ticket and event pages.
        A new model goes live only if it beats the detector on held-out examples.
        {!s.enabled && " Training is turned off (TYPE_REFINER_ENABLED)."}
      </p>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
          <span className="text-[10px] uppercase font-semibold text-slate-500 block">Model in use</span>
          {model ? (
            <>
              <span className="font-semibold text-slate-200 block">
                {model.classes.map(vehicleLabel).join(" / ")}
              </span>
              <span className="text-slate-400 block">
                Held-out accuracy {pct(model.accuracy)} (detector alone {pct(model.detector_accuracy)})
              </span>
              <span className="text-slate-500 block">Trained {fmt(model.trained_at)}</span>
            </>
          ) : (
            <span className="text-slate-300 block">None yet: detector only</span>
          )}
        </div>

        <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
          <span className="text-[10px] uppercase font-semibold text-slate-500 block">Last training run</span>
          {run ? (
            <>
              <span className="font-semibold text-slate-200 block">{RESULT_TEXT[run.result] || run.result}</span>
              <span className="text-slate-400 block">{run.reason}</span>
              <span className="text-slate-500 block">{fmt(run.finished_at || run.started_at)}</span>
              {run.checked_at && (
                <span className="text-slate-500 block">Checked again {fmt(run.checked_at)}: no new corrections</span>
              )}
            </>
          ) : (
            <span className="text-slate-300 block">Not run yet</span>
          )}
          {s.next_run_after && (
            <span className="text-slate-500 block mt-1">Next run after {fmt(s.next_run_after)}</span>
          )}
        </div>

        <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
          <span className="text-[10px] uppercase font-semibold text-slate-500 block">
            Examples with clean image (need {s.min_per_type} per type)
          </span>
          {types.map(t => {
            const n = s.usable_by_type?.[t] || 0;
            const total = s.labelled_by_type?.[t] || 0;
            return (
              <div key={t} className="flex justify-between">
                <span className="text-slate-300">{vehicleLabel(t)}</span>
                <span className={`font-mono ${n >= s.min_per_type ? "vt-ok" : "text-slate-400"}`}>
                  {n}{total > n ? ` (+${total - n} older)` : ""}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
