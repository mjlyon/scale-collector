import React, { useMemo, useState, useCallback } from 'react';
import type { VMStatsRow } from '../types';
import TimeSeriesChart from './TimeSeriesChart';
import TopVMsPanel from './TopVMsPanel';

interface Props {
  clusterId: string;
  history: VMStatsRow[];
}

const MAX_COMPARE = 3;

const VM_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];

function fmtNum(v: number | null, decimals: number = 1): string {
  if (v === null || v === undefined) return '—';
  return v.toFixed(decimals);
}

function fmtBps(v: number | null): string {
  if (v === null || v === undefined) return '—';
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)} GB/s`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)} MB/s`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)} KB/s`;
  return `${v.toFixed(0)} B/s`;
}

function fmtBits(v: number | null): string {
  if (v === null || v === undefined) return '—';
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)} Gbps`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)} Mbps`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)} Kbps`;
  return `${v.toFixed(0)} bps`;
}

export default function VMDashboard({ clusterId, history }: Props) {
  const [sortCol, setSortCol] = useState<string>('cpu_usage');
  const [sortAsc, setSortAsc] = useState(false);
  const [selectedVms, setSelectedVms] = useState<string[]>([]);

  // Group latest row per VM
  const latestByVm = useMemo(() => {
    const map = new Map<string, VMStatsRow>();
    for (const row of history) {
      const existing = map.get(row.vm_uuid);
      if (!existing || row.collected_at > existing.collected_at) {
        map.set(row.vm_uuid, row);
      }
    }
    return Array.from(map.values());
  }, [history]);

  // Sort
  const sorted = useMemo(() => {
    return [...latestByVm].sort((a, b) => {
      const av = (a as any)[sortCol];
      const bv = (b as any)[sortCol];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      const cmp = typeof av === 'string' ? av.localeCompare(bv) : av - bv;
      return sortAsc ? cmp : -cmp;
    });
  }, [latestByVm, sortCol, sortAsc]);

  const toggleSort = (col: string) => {
    if (sortCol === col) setSortAsc(!sortAsc);
    else { setSortCol(col); setSortAsc(false); }
  };

  // Toggle VM selection (max 3)
  const toggleVmSelect = (vmUuid: string) => {
    setSelectedVms(prev => {
      if (prev.includes(vmUuid)) {
        return prev.filter(id => id !== vmUuid);
      }
      if (prev.length >= MAX_COMPARE) {
        // Replace oldest selection
        return [...prev.slice(1), vmUuid];
      }
      return [...prev, vmUuid];
    });
  };

  const clearSelection = () => setSelectedVms([]);

  // Build VM name lookup
  const vmNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const vm of latestByVm) {
      m.set(vm.vm_uuid, vm.vm_name || vm.vm_uuid);
    }
    return m;
  }, [latestByVm]);

  // Compare mode: build multi-line chart data with one series per selected VM
  const compareChartData = useMemo(() => {
    if (selectedVms.length === 0) return null;

    // Group history by timestamp, keyed by VM UUID
    const timestamps = new Set<string>();
    const byTimeAndVm = new Map<string, Map<string, VMStatsRow>>();

    for (const r of history) {
      if (!selectedVms.includes(r.vm_uuid)) continue;
      timestamps.add(r.collected_at);
      let vmMap = byTimeAndVm.get(r.collected_at);
      if (!vmMap) { vmMap = new Map(); byTimeAndVm.set(r.collected_at, vmMap); }
      vmMap.set(r.vm_uuid, r);
    }

    const sortedTimes = Array.from(timestamps).sort();

    // CPU data
    const cpuData = sortedTimes.map(time => {
      const vmMap = byTimeAndVm.get(time)!;
      const point: Record<string, any> = { time };
      for (const uuid of selectedVms) {
        const r = vmMap.get(uuid);
        point[uuid] = r?.cpu_usage ?? null;
      }
      return point;
    });

    // IOPS data (read + write per VM)
    const iopsData = sortedTimes.map(time => {
      const vmMap = byTimeAndVm.get(time)!;
      const point: Record<string, any> = { time };
      for (const uuid of selectedVms) {
        const r = vmMap.get(uuid);
        point[`${uuid}_read`] = r?.iops_read ?? null;
        point[`${uuid}_write`] = r?.iops_write ?? null;
      }
      return point;
    });

    // Network data
    const netData = sortedTimes.map(time => {
      const vmMap = byTimeAndVm.get(time)!;
      const point: Record<string, any> = { time };
      for (const uuid of selectedVms) {
        const r = vmMap.get(uuid);
        point[`${uuid}_rx`] = r?.net_rx_bps != null ? r.net_rx_bps / 1e6 : null;
        point[`${uuid}_tx`] = r?.net_tx_bps != null ? r.net_tx_bps / 1e6 : null;
      }
      return point;
    });

    // Latency data
    const latencyData = sortedTimes.map(time => {
      const vmMap = byTimeAndVm.get(time)!;
      const point: Record<string, any> = { time };
      for (const uuid of selectedVms) {
        const r = vmMap.get(uuid);
        point[uuid] = r?.disk_latency_us ?? null;
      }
      return point;
    });

    // Disk throughput data
    const diskData = sortedTimes.map(time => {
      const vmMap = byTimeAndVm.get(time)!;
      const point: Record<string, any> = { time };
      for (const uuid of selectedVms) {
        const r = vmMap.get(uuid);
        point[`${uuid}_read`] = r?.disk_read_bps != null ? r.disk_read_bps / 1e6 : null;
        point[`${uuid}_write`] = r?.disk_write_bps != null ? r.disk_write_bps / 1e6 : null;
      }
      return point;
    });

    // Build series arrays
    const cpuSeries = selectedVms.map((uuid, i) => ({
      key: uuid, name: vmNameMap.get(uuid) ?? uuid, color: VM_COLORS[i % VM_COLORS.length],
    }));

    const iopsSeries = selectedVms.flatMap((uuid, i) => [
      { key: `${uuid}_read`, name: `${vmNameMap.get(uuid) ?? uuid} Read`, color: VM_COLORS[i * 2 % VM_COLORS.length] },
      { key: `${uuid}_write`, name: `${vmNameMap.get(uuid) ?? uuid} Write`, color: VM_COLORS[(i * 2 + 1) % VM_COLORS.length] },
    ]);

    const netSeries = selectedVms.flatMap((uuid, i) => [
      { key: `${uuid}_rx`, name: `${vmNameMap.get(uuid) ?? uuid} Rx`, color: VM_COLORS[i * 2 % VM_COLORS.length] },
      { key: `${uuid}_tx`, name: `${vmNameMap.get(uuid) ?? uuid} Tx`, color: VM_COLORS[(i * 2 + 1) % VM_COLORS.length] },
    ]);

    const latencySeries = selectedVms.map((uuid, i) => ({
      key: uuid, name: vmNameMap.get(uuid) ?? uuid, color: VM_COLORS[i % VM_COLORS.length],
    }));

    const diskSeries = selectedVms.flatMap((uuid, i) => [
      { key: `${uuid}_read`, name: `${vmNameMap.get(uuid) ?? uuid} Read`, color: VM_COLORS[i * 2 % VM_COLORS.length] },
      { key: `${uuid}_write`, name: `${vmNameMap.get(uuid) ?? uuid} Write`, color: VM_COLORS[(i * 2 + 1) % VM_COLORS.length] },
    ]);

    return { cpuData, cpuSeries, iopsData, iopsSeries, netData, netSeries, latencyData, latencySeries, diskData, diskSeries };
  }, [history, selectedVms, vmNameMap]);

  // Single VM time series (when exactly 1 selected)
  const singleVmData = useMemo(() => {
    if (selectedVms.length !== 1) return null;
    const uuid = selectedVms[0];
    return history
      .filter(r => r.vm_uuid === uuid)
      .map(r => ({
        time: r.collected_at,
        cpu: r.cpu_usage,
        iopsRead: r.iops_read,
        iopsWrite: r.iops_write,
        netRx: r.net_rx_bps != null ? r.net_rx_bps / 1e6 : null,
        netTx: r.net_tx_bps != null ? r.net_tx_bps / 1e6 : null,
        diskLatency: r.disk_latency_us ?? null,
        diskRead: r.disk_read_bps != null ? r.disk_read_bps / 1e6 : null,
        diskWrite: r.disk_write_bps != null ? r.disk_write_bps / 1e6 : null,
      }));
  }, [history, selectedVms]);

  // Aggregate time series (all VMs summed/averaged per timestamp) — shown when nothing selected
  const aggTimeSeries = useMemo(() => {
    if (selectedVms.length > 0) return [];
    const byTime = new Map<string, { cpu: number[]; iopsR: number[]; iopsW: number[]; netRx: number[]; netTx: number[]; latency: number[]; diskR: number[]; diskW: number[] }>();
    for (const r of history) {
      let bucket = byTime.get(r.collected_at);
      if (!bucket) { bucket = { cpu: [], iopsR: [], iopsW: [], netRx: [], netTx: [], latency: [], diskR: [], diskW: [] }; byTime.set(r.collected_at, bucket); }
      if (r.cpu_usage != null) bucket.cpu.push(r.cpu_usage);
      if (r.iops_read != null) bucket.iopsR.push(r.iops_read);
      if (r.iops_write != null) bucket.iopsW.push(r.iops_write);
      if (r.net_rx_bps != null) bucket.netRx.push(r.net_rx_bps / 1e6);
      if (r.net_tx_bps != null) bucket.netTx.push(r.net_tx_bps / 1e6);
      if (r.disk_latency_us != null) bucket.latency.push(r.disk_latency_us);
      if (r.disk_read_bps != null) bucket.diskR.push(r.disk_read_bps / 1e6);
      if (r.disk_write_bps != null) bucket.diskW.push(r.disk_write_bps / 1e6);
    }
    const avg = (arr: number[]) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
    return Array.from(byTime.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([time, b]) => ({
        time,
        cpu: avg(b.cpu),
        iopsRead: avg(b.iopsR),
        iopsWrite: avg(b.iopsW),
        netRx: avg(b.netRx),
        netTx: avg(b.netTx),
        diskLatency: avg(b.latency),
        diskRead: avg(b.diskR),
        diskWrite: avg(b.diskW),
      }));
  }, [history, selectedVms]);

  // Determine what to render for charts
  const isCompareMode = selectedVms.length > 1;
  const isSingleMode = selectedVms.length === 1;
  const selectedNames = selectedVms.map(id => vmNameMap.get(id) ?? id);
  const chartLabel = isCompareMode
    ? `Comparing: ${selectedNames.join(' vs ')}`
    : isSingleMode
      ? selectedNames[0]
      : 'All VMs (Average)';

  // Compute column count for compare mode grid
  const compareGridCols = selectedVms.length <= 2 ? selectedVms.length : 3;

  return (
    <div className="vm-dashboard">
      <h2>
        VM Performance
        {selectedVms.length > 0 && (
          <button className="btn btn-sm" onClick={clearSelection}>
            Clear Selection ({selectedVms.length}/{MAX_COMPARE})
          </button>
        )}
        {selectedVms.length === 0 && (
          <span className="compare-hint">Click rows to compare up to {MAX_COMPARE} VMs</span>
        )}
      </h2>

      {/* ---- Charts ---- */}
      <div className="charts-label">{chartLabel}</div>

      {/* Aggregate or single view */}
      {!isCompareMode && (
        <div className="charts-grid">
          <TimeSeriesChart
            title="CPU Usage"
            unit="%"
            series={[{ key: 'cpu', name: 'CPU', color: '#3b82f6' }]}
            data={isSingleMode && singleVmData ? singleVmData : aggTimeSeries}
          />
          <TimeSeriesChart
            title="IOPS"
            unit=""
            series={[
              { key: 'iopsRead', name: 'Read', color: '#22c55e' },
              { key: 'iopsWrite', name: 'Write', color: '#ef4444' },
            ]}
            data={isSingleMode && singleVmData ? singleVmData : aggTimeSeries}
          />
          <TimeSeriesChart
            title="Network Throughput"
            unit=" Mbps"
            series={[
              { key: 'netRx', name: 'Rx', color: '#06b6d4' },
              { key: 'netTx', name: 'Tx', color: '#f59e0b' },
            ]}
            data={isSingleMode && singleVmData ? singleVmData : aggTimeSeries}
          />
          <TimeSeriesChart
            title="Disk Latency"
            unit=" µs"
            series={[{ key: 'diskLatency', name: 'Latency', color: '#8b5cf6' }]}
            data={isSingleMode && singleVmData ? singleVmData : aggTimeSeries}
            yDomain={[0, 'auto']}
          />
          <TimeSeriesChart
            title="Disk Throughput"
            unit=" MB/s"
            series={[
              { key: 'diskRead', name: 'Read', color: '#22c55e' },
              { key: 'diskWrite', name: 'Write', color: '#ef4444' },
            ]}
            data={isSingleMode && singleVmData ? singleVmData : aggTimeSeries}
          />
          <TopVMsPanel history={history} onSelectVm={toggleVmSelect} selectedVms={selectedVms} />
        </div>
      )}

      {/* Compare mode: overlay all selected VMs on shared charts */}
      {isCompareMode && compareChartData && (
        <div className="charts-grid">
          <TimeSeriesChart
            title="CPU Usage"
            unit="%"
            series={compareChartData.cpuSeries}
            data={compareChartData.cpuData}
          />
          <TimeSeriesChart
            title="IOPS"
            unit=""
            series={compareChartData.iopsSeries}
            data={compareChartData.iopsData}
          />
          <TimeSeriesChart
            title="Network Throughput"
            unit=" Mbps"
            series={compareChartData.netSeries}
            data={compareChartData.netData}
          />
          <TimeSeriesChart
            title="Disk Latency"
            unit=" µs"
            series={compareChartData.latencySeries}
            data={compareChartData.latencyData}
            yDomain={[0, 'auto']}
          />
          <TimeSeriesChart
            title="Disk Throughput"
            unit=" MB/s"
            series={compareChartData.diskSeries}
            data={compareChartData.diskData}
          />
          <TopVMsPanel history={history} onSelectVm={toggleVmSelect} selectedVms={selectedVms} />
        </div>
      )}

      {/* ---- Summary Table ---- */}
      <div className="table-container" style={{ marginTop: 20 }}>
        <table className="stats-table">
          <thead>
            <tr>
              <th style={{ width: 32, textAlign: 'center' }}></th>
              <Th col="vm_name" label="VM Name" sortCol={sortCol} sortAsc={sortAsc} toggle={toggleSort} />
              <Th col="cpu_usage" label="CPU %" sortCol={sortCol} sortAsc={sortAsc} toggle={toggleSort} />
              <Th col="iops_read" label="IOPS Read" sortCol={sortCol} sortAsc={sortAsc} toggle={toggleSort} />
              <Th col="iops_write" label="IOPS Write" sortCol={sortCol} sortAsc={sortAsc} toggle={toggleSort} />
              <Th col="net_rx_bps" label="Net Rx" sortCol={sortCol} sortAsc={sortAsc} toggle={toggleSort} />
              <Th col="net_tx_bps" label="Net Tx" sortCol={sortCol} sortAsc={sortAsc} toggle={toggleSort} />
              <Th col="disk_latency_us" label="Latency" sortCol={sortCol} sortAsc={sortAsc} toggle={toggleSort} />
              <Th col="disk_read_bps" label="Disk Read" sortCol={sortCol} sortAsc={sortAsc} toggle={toggleSort} />
              <Th col="disk_write_bps" label="Disk Write" sortCol={sortCol} sortAsc={sortAsc} toggle={toggleSort} />
            </tr>
          </thead>
          <tbody>
            {sorted.map((vm, idx) => {
              const isSelected = selectedVms.includes(vm.vm_uuid);
              const selIndex = selectedVms.indexOf(vm.vm_uuid);
              const selColor = isSelected ? VM_COLORS[selIndex % VM_COLORS.length] : undefined;
              return (
                <tr
                  key={vm.vm_uuid}
                  className={`clickable ${isSelected ? 'selected' : ''}`}
                  onClick={() => toggleVmSelect(vm.vm_uuid)}
                >
                  <td style={{ textAlign: 'center' }}>
                    <span
                      className="row-select-indicator"
                      style={{
                        display: 'inline-block',
                        width: 12,
                        height: 12,
                        borderRadius: '50%',
                        border: `2px solid ${isSelected ? selColor : '#555'}`,
                        background: isSelected ? selColor : 'transparent',
                      }}
                    />
                  </td>
                  <td className="vm-name">{vm.vm_name || vm.vm_uuid}</td>
                  <td className={cpuClass(vm.cpu_usage)}>{fmtNum(vm.cpu_usage)}%</td>
                  <td>{fmtNum(vm.iops_read, 1)}</td>
                  <td>{fmtNum(vm.iops_write, 1)}</td>
                  <td>{fmtBits(vm.net_rx_bps)}</td>
                  <td>{fmtBits(vm.net_tx_bps)}</td>
                  <td>{vm.disk_latency_us != null ? `${vm.disk_latency_us.toFixed(0)} µs` : '—'}</td>
                  <td>{fmtBps(vm.disk_read_bps)}</td>
                  <td>{fmtBps(vm.disk_write_bps)}</td>
                </tr>
              );
            })}
            {sorted.length === 0 && (
              <tr><td colSpan={10} className="muted center">Waiting for VM data...</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---- Helpers ----

function cpuClass(v: number | null): string {
  if (v === null) return '';
  if (v > 80) return 'val-high';
  if (v > 50) return 'val-warn';
  return 'val-ok';
}

function Th({ col, label, sortCol, sortAsc, toggle }: {
  col: string; label: string; sortCol: string; sortAsc: boolean; toggle: (c: string) => void;
}) {
  const arrow = sortCol === col ? (sortAsc ? ' ▲' : ' ▼') : '';
  return <th onClick={() => toggle(col)} className="sortable">{label}{arrow}</th>;
}
