import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';

interface Series {
  key: string;
  name: string;
  color: string;
}

interface Props {
  title: string;
  unit: string;
  series: Series[];
  data: Record<string, any>[]; // each item must have `time` (Date-compatible) + keys from series
  height?: number;
  yDomain?: [number | string, number | string]; // e.g. [0, 'auto'] to force Y axis starting at 0
}

const COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];

export default function TimeSeriesChart({ title, unit, series, data, height = 240, yDomain }: Props) {
  const formatted = useMemo(() => {
    return data.map(d => ({
      ...d,
      _t: new Date(d.time).toLocaleTimeString(),
    }));
  }, [data]);

  if (formatted.length === 0) {
    return (
      <div className="chart-card">
        <h3 className="chart-title">{title}</h3>
        <div className="chart-empty">Waiting for data...</div>
      </div>
    );
  }

  return (
    <div className="chart-card">
      <h3 className="chart-title">{title}</h3>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={formatted} margin={{ top: 5, right: 20, bottom: 5, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#333" />
          <XAxis dataKey="_t" tick={{ fill: '#aaa', fontSize: 11 }} interval="preserveStartEnd" />
          <YAxis
            tick={{ fill: '#aaa', fontSize: 11 }}
            unit={unit}
            domain={yDomain as any}
            allowDataOverflow={false}
          />
          <Tooltip
            contentStyle={{ background: '#1e1e2e', border: '1px solid #444', borderRadius: 6 }}
            labelStyle={{ color: '#ccc' }}
          />
          {series.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
          {series.map((s, i) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              stroke={s.color || COLORS[i % COLORS.length]}
              dot={false}
              strokeWidth={2}
              isAnimationActive={false}
              connectNulls={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
