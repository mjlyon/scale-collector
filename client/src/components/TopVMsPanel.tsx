import React, { useMemo, useState } from 'react';
import type { VMStatsRow } from '../types';

type Metric = 'cpu' | 'iops' | 'latency' | 'network';
type TimeWindow = 60 | 300 | 900; // seconds

interface Props {
  history: VMStatsRow[];
  onSelectVm: (uuid: string) => void;
  selectedVms: string[];
}

interface AggregatedVM {
  vm_uuid: string;
  vm_name: string;
  cpu_usage: number;
  iops_total: number;
  latency_us: number;
  net_total_bps: number;
  sampleCount: number;
}

const TIME_WINDOWS: { label: string; seconds: TimeWindow }[] = [
  { label: '1m', seconds: 60 },
  { label: '5m', seconds: 300 },
  { label: '15m', seconds: 900 },
];

const METRIC_CONFIG: Record<Metric, { label: string; getVal: (vm: AggregatedVM) => number; format: (v: number) => string }> = {
  cpu: {
    label: 'CPU',
    getVal: (vm) => vm.cpu_usage,
    format: (v) => `${v.toFixed(1)}%`,
  },
  iops: {
    label: 'IOPS',
    getVal: (vm) => vm.iops_total,
    format: (v) => v.toFixed(1),
  },
  latency: {
    label: 'Latency',
    getVal: (vm) => vm.latency_us,
    format: (v) => `${v.toFixed(0)} µs`,
  },
  network: {
    label: 'Network',
    getVal: (vm) => vm.net_total_bps,
    format: (v) => {
      if (v >= 1e9) return `${(v / 1e9).toFixed(1)} Gbps`;
      if (v >= 1e6) return `${(v / 1e6).toFixed(1)} Mbps`;
      if (v >= 1e3) return `${(v / 1e3).toFixed(1)} Kbps`;
      return `${v.toFixed(0)} bps`;
    },
  },
};

const METRICS: Metric[] = ['cpu', 'iops', 'latency', 'network'];
const BAR_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6'];
const TOP_N = 5;

export default function TopVMsPanel({ history, onSelectVm, selectedVms }: Props) {
  const [metric, setMetric] = useState<Metric>('cpu');
  const [timeWindow, setTimeWindow] = useState<TimeWindow>(60);
  const config = METRIC_CONFIG[metric];

  // Aggregate VM stats over the selected time window
  const aggregated = useMemo(() => {
    const cutoff = new Date(Date.now() - timeWindow * 1000).toISOString();
    const windowRows = history.filter(r => r.collected_at >= cutoff);

    // Group by VM and average
    const byVm = new Map<string, { name: string; cpu: number[]; iopsR: number[]; iopsW: number[]; lat: number[]; netRx: number[]; netTx: number[] }>();
    for (const r of windowRows) {
      let bucket = byVm.get(r.vm_uuid);
      if (!bucket) {
        bucket = { name: r.vm_name, cpu: [], iopsR: [], iopsW: [], lat: [], netRx: [], netTx: [] };
        byVm.set(r.vm_uuid, bucket);
      }
      if (r.vm_name) bucket.name = r.vm_name; // keep latest name
      if (r.cpu_usage != null) bucket.cpu.push(r.cpu_usage);
      if (r.iops_read != null) bucket.iopsR.push(r.iops_read);
      if (r.iops_write != null) bucket.iopsW.push(r.iops_write);
      if (r.disk_latency_us != null) bucket.lat.push(r.disk_latency_us);
      if (r.net_rx_bps != null) bucket.netRx.push(r.net_rx_bps);
      if (r.net_tx_bps != null) bucket.netTx.push(r.net_tx_bps);
    }

    const avg = (arr: number[]) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

    const result: AggregatedVM[] = [];
    byVm.forEach((b, uuid) => {
      result.push({
        vm_uuid: uuid,
        vm_name: b.name,
        cpu_usage: avg(b.cpu),
        iops_total: avg(b.iopsR) + avg(b.iopsW),
        latency_us: avg(b.lat),
        net_total_bps: avg(b.netRx) + avg(b.netTx),
        sampleCount: Math.max(b.cpu.length, b.iopsR.length, 1),
      });
    });

    return result;
  }, [history, timeWindow]);

  const ranked = useMemo(() => {
    return [...aggregated]
      .filter(vm => config.getVal(vm) > 0)
      .sort((a, b) => config.getVal(b) - config.getVal(a))
      .slice(0, TOP_N);
  }, [aggregated, config]);

  const maxValue = ranked.length > 0 ? config.getVal(ranked[0]) : 1;

  return (
    <div className="chart-card top-vms-panel">
      <div className="top-vms-header">
        <h3 className="chart-title" style={{ marginBottom: 0 }}>Top VMs</h3>
        <div className="top-vms-controls">
          <div className="top-vms-tabs">
            {METRICS.map(m => (
              <button
                key={m}
                className={`top-vms-tab ${metric === m ? 'active' : ''}`}
                onClick={() => setMetric(m)}
              >
                {METRIC_CONFIG[m].label}
              </button>
            ))}
          </div>
          <div className="top-vms-tabs time-tabs">
            {TIME_WINDOWS.map(tw => (
              <button
                key={tw.seconds}
                className={`top-vms-tab ${timeWindow === tw.seconds ? 'active' : ''}`}
                onClick={() => setTimeWindow(tw.seconds)}
              >
                {tw.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="top-vms-list">
        {ranked.length === 0 && (
          <div className="top-vms-empty">No active VMs in last {TIME_WINDOWS.find(t => t.seconds === timeWindow)?.label}</div>
        )}
        {ranked.map((vm, i) => {
          const val = config.getVal(vm);
          const pct = maxValue > 0 ? (val / maxValue) * 100 : 0;
          const isSelected = selectedVms.includes(vm.vm_uuid);
          return (
            <div
              key={vm.vm_uuid}
              className={`top-vms-row ${isSelected ? 'selected' : ''}`}
              onClick={(e) => { e.stopPropagation(); onSelectVm(vm.vm_uuid); }}
            >
              <div className="top-vms-rank">{i + 1}</div>
              <div className="top-vms-info">
                <div className="top-vms-name">{vm.vm_name || vm.vm_uuid}</div>
                <div className="top-vms-bar-track">
                  <div
                    className="top-vms-bar-fill"
                    style={{
                      width: `${Math.max(pct, 2)}%`,
                      backgroundColor: BAR_COLORS[i % BAR_COLORS.length],
                    }}
                  />
                </div>
              </div>
              <div className="top-vms-value">{config.format(val)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
