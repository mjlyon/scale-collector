import React from 'react';

interface Props {
  label: string;
  used: number;
  total: number;
  unit?: string;
}

function fmt(bytes: number, unit?: string): string {
  if (unit) return `${bytes.toFixed(1)} ${unit}`;
  // Auto-format bytes
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${bytes.toFixed(0)} B`;
}

export default function GaugeBar({ label, used, total, unit }: Props) {
  const pct = total > 0 ? (used / total) * 100 : 0;
  const free = total - used;

  let barColor = '#22c55e';
  if (pct > 85) barColor = '#ef4444';
  else if (pct > 70) barColor = '#f59e0b';

  return (
    <div className="gauge-bar">
      <div className="gauge-label">
        <span>{label}</span>
        <span className="gauge-pct">{pct.toFixed(1)}%</span>
      </div>
      <div className="gauge-track">
        <div
          className="gauge-fill"
          style={{ width: `${Math.min(pct, 100)}%`, backgroundColor: barColor }}
        />
      </div>
      <div className="gauge-detail">
        <span>Used: {fmt(used, unit)}</span>
        <span>Free: {fmt(free, unit)}</span>
        <span>Total: {fmt(total, unit)}</span>
      </div>
    </div>
  );
}
