import React, { useEffect, useMemo, useRef, useState } from "react";

// Hour and minute of a stored UTC timestamp, in Pakistan time.
const PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Karachi",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
export const pakistanHourMinute = dateStr => {
  if (!dateStr) return null;
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(dateStr);
  const d = new Date(hasTimezone ? dateStr : `${dateStr}Z`);
  if (Number.isNaN(d.getTime())) return null;
  const parts = PARTS.formatToParts(d);
  const get = type => Number(parts.find(p => p.type === type)?.value);
  return { hour: get("hour"), minute: get("minute") };
};

const pad = n => String(n).padStart(2, "0");
// 12-hour clock: (9, 5) -> "9:05 AM", (0, 0) -> "12:00 AM", (13, 0) -> "1:00 PM".
export const time12 = (h, m = 0) => `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h < 12 ? "AM" : "PM"}`;
// Short axis label for a whole hour: 0 -> "12 AM", 13 -> "1 PM".
const hour12 = h => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;
export const hourLabel = h => `${time12(h)} – ${time12((h + 1) % 24)}`;

const SERIES = [
  { key: "Entrance", label: "Entry", color: "#10b981" },
  { key: "Exit", label: "Exit", color: "#8b5cf6" }
];

/**
 * Line chart of tickets over time.
 * hour === "" : 24 points, one per hour of the day (all selected days added together).
 * hour = 0-23 : 12 points, 5 minutes each, inside that hour.
 */
export default function HourlyTrendChart({ tickets, getDirection, hour, direction, multiDay, isLight, onSelectHour }) {
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(800);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(entries => setWidth(Math.max(280, entries[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hourMode = hour !== "" && hour !== null && hour !== undefined;
  const selectedHour = hourMode ? Number(hour) : null;
  const series = SERIES.filter(s => !direction || s.key === (direction === "exit" ? "Exit" : "Entrance"));

  const buckets = useMemo(() => {
    const n = hourMode ? 12 : 24;
    const rows = Array.from({ length: n }, (_, i) => ({
      label: hourMode ? time12(selectedHour, i * 5) : hour12(i),
      range: hourMode
        ? `${time12(selectedHour, i * 5)} – ${i === 11 ? time12((selectedHour + 1) % 24) : time12(selectedHour, i * 5 + 5)}`
        : hourLabel(i),
      Entrance: 0,
      Exit: 0
    }));
    for (const t of tickets) {
      const hm = pakistanHourMinute(t.entry_time);
      if (!hm) continue;
      let idx;
      if (hourMode) {
        if (hm.hour !== selectedHour) continue;
        idx = Math.min(11, Math.floor(hm.minute / 5));
      } else {
        idx = hm.hour;
      }
      rows[idx][getDirection(t)] += 1;
    }
    return rows;
  }, [tickets, hourMode, selectedHour, getDirection]);

  const height = 240;
  const pad_ = { top: 16, right: 30, bottom: 32, left: 40 };
  const plotW = width - pad_.left - pad_.right;
  const plotH = height - pad_.top - pad_.bottom;
  const maxVal = Math.max(1, ...buckets.flatMap(b => series.map(s => b[s.key])));
  const step = Math.max(1, Math.ceil(maxVal / 5 / (maxVal > 20 ? 5 : 1)) * (maxVal > 20 ? 5 : 1));
  const yMax = Math.ceil(maxVal / step) * step;
  const x = i => pad_.left + (buckets.length === 1 ? plotW / 2 : (i / (buckets.length - 1)) * plotW);
  const y = v => pad_.top + plotH - (v / yMax) * plotH;
  const ticks = [];
  for (let v = 0; v <= yMax; v += step) ticks.push(v);
  const labelEvery = hourMode ? (width < 700 ? 2 : 1) : width < 520 ? 4 : width < 900 ? 2 : 1;

  const grid = isLight ? "#e2e8f0" : "#1e293b";
  const axisText = isLight ? "#64748b" : "#94a3b8";
  const total = buckets.reduce((sum, b) => sum + series.reduce((s2, s) => s2 + b[s.key], 0), 0);
  const peak = buckets.reduce((best, b) => {
    const v = series.reduce((s2, s) => s2 + b[s.key], 0);
    return v > best.v ? { v, label: b.range } : best;
  }, { v: 0, label: "" });

  return (
    <section className={`rounded-xl border p-4 ${isLight ? "bg-white border-slate-200 shadow-xs" : "bg-slate-900 border-slate-800"}`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className={`text-xs font-bold ${isLight ? "text-slate-700" : "text-slate-200"}`}>
            {hourMode ? `Trend · ${hourLabel(selectedHour)} (every 5 minutes)` : "Hourly trend · 24 hours"}
          </h2>
          {multiDay && (
            <span className={`text-[10px] ${isLight ? "text-slate-500" : "text-slate-400"}`}>all selected days added together</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          {series.map(s => (
            <span key={s.key} className={`flex items-center gap-1.5 ${isLight ? "text-slate-600" : "text-slate-300"}`}>
              <span className="inline-block h-0.5 w-4 rounded" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
          {hourMode && (
            <button onClick={() => onSelectHour("")} className="font-semibold text-emerald-600 hover:underline">
              ← All 24 hours
            </button>
          )}
        </div>
      </div>
      {total > 0 && (
        <p className={`mb-1 text-[11px] ${isLight ? "text-slate-500" : "text-slate-400"}`}>
          {total} vehicles · busiest {hourMode ? "5 minutes" : "hour"}: <span className="font-semibold">{peak.label}</span> ({peak.v})
          {!hourMode && " · click a point to see that hour"}
        </p>
      )}
      <div ref={wrapRef} className="relative w-full">
        <svg width={width} height={height} role="img"
          aria-label={`Vehicle trend: ${buckets.map(b => `${b.label} ${series.map(s => `${s.label} ${b[s.key]}`).join(", ")}`).join("; ")}`}>
          {ticks.map(v => (
            <g key={v}>
              <line x1={pad_.left} x2={width - pad_.right} y1={y(v)} y2={y(v)} stroke={grid} strokeWidth="1" />
              <text x={pad_.left - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill={axisText}>{v}</text>
            </g>
          ))}
          {buckets.map((b, i) => (i % labelEvery === 0 ? (
            <text key={b.label} x={x(i)} y={height - 10} textAnchor="middle" fontSize="11" fill={axisText}>{b.label}</text>
          ) : null))}
          {series.map(s => (
            <g key={s.key}>
              <polyline fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"
                points={buckets.map((b, i) => `${x(i)},${y(b[s.key])}`).join(" ")} />
              {buckets.map((b, i) => (
                <circle key={i} cx={x(i)} cy={y(b[s.key])} r={hover === i ? 4.5 : 2.5} fill={s.color} />
              ))}
            </g>
          ))}
          {hover !== null && (
            <line x1={x(hover)} x2={x(hover)} y1={pad_.top} y2={pad_.top + plotH} stroke={axisText} strokeDasharray="3 3" strokeWidth="1" />
          )}
          {buckets.map((b, i) => {
            const half = buckets.length > 1 ? plotW / (buckets.length - 1) / 2 : plotW / 2;
            return (
              <rect key={i} x={x(i) - half} y={pad_.top} width={half * 2} height={plotH} fill="transparent"
                style={{ cursor: hourMode ? "default" : "pointer" }}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                onClick={() => { if (!hourMode) onSelectHour(String(i)); }}>
                <title>{`${b.range} · ${series.map(s => `${s.label} ${b[s.key]}`).join(" · ")}`}</title>
              </rect>
            );
          })}
        </svg>
        {hover !== null && (
          <div className={`pointer-events-none absolute top-1 rounded-md border px-2 py-1 text-[11px] shadow-sm ${isLight ? "bg-white border-slate-200 text-slate-700" : "bg-slate-950 border-slate-700 text-slate-200"}`}
            style={{ left: Math.min(Math.max(0, x(hover) - 70), width - 150) }}>
            <div className="font-semibold">{buckets[hover].range}</div>
            {series.map(s => (
              <div key={s.key} className="flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                {s.label}: <span className="font-bold tabular-nums">{buckets[hover][s.key]}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
