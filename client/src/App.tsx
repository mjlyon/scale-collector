import React, { useState, useEffect, useCallback } from 'react';
import type { Cluster, VMStatsRow, NodeStatsRow, NormalizedVMStats, NormalizedNodeStats } from './types';
import * as api from './api';
import ClusterManager from './components/ClusterManager';
import PollingControl from './components/PollingControl';
import VMDashboard from './components/VMDashboard';
import NodeDashboard from './components/NodeDashboard';
import StatusIndicator from './components/StatusIndicator';
import './App.css';

type View = 'dashboard' | 'nodes' | 'settings';

interface TimeRangeOption {
  label: string;
  hours: number;
  maxRows: number; // in-memory buffer cap for this range
}

const TIME_RANGES: TimeRangeOption[] = [
  { label: '5m',  hours: 0.083,  maxRows: 2000 },
  { label: '15m', hours: 0.25,   maxRows: 4000 },
  { label: '1h',  hours: 1,      maxRows: 10000 },
  { label: '6h',  hours: 6,      maxRows: 30000 },
  { label: '24h', hours: 24,     maxRows: 60000 },
  { label: '7d',  hours: 168,    maxRows: 100000 },
];

export default function App() {
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<View>('dashboard');
  const [timeRange, setTimeRange] = useState<TimeRangeOption>(TIME_RANGES[2]); // default 1h

  // Live data buffers (append-only rolling window kept in memory)
  const [vmHistory, setVmHistory] = useState<VMStatsRow[]>([]);
  const [nodeHistory, setNodeHistory] = useState<NodeStatsRow[]>([]);

  // ---- Fetch cluster list ----
  const refreshClusters = useCallback(async () => {
    try {
      const list = await api.listClusters();
      setClusters(list);
      // Auto-select first cluster if nothing selected
      if (list.length > 0 && !list.find(c => c.id === selectedId)) {
        setSelectedId(list[0].id);
      }
    } catch (err) {
      console.error('Failed to load clusters:', err);
    }
  }, [selectedId]);

  useEffect(() => { refreshClusters(); }, []);

  // ---- Load historical data when cluster or time range changes ----
  useEffect(() => {
    if (!selectedId) { setVmHistory([]); setNodeHistory([]); return; }

    let cancelled = false;
    (async () => {
      try {
        const [vm, node] = await Promise.all([
          api.getVMStats(selectedId, timeRange.hours),
          api.getNodeStats(selectedId, timeRange.hours),
        ]);
        if (!cancelled) {
          setVmHistory(vm);
          setNodeHistory(node);
        }
      } catch (err) {
        console.error('Failed to load stats:', err);
      }
    })();

    return () => { cancelled = true; };
  }, [selectedId, timeRange]);

  // ---- WebSocket subscriptions ----
  useEffect(() => {
    if (!selectedId) return;

    api.subscribeCluster(selectedId);

    const offVm = api.onVMStatsUpdate((data) => {
      if (data.cluster_id !== selectedId) return;
      const newRows: VMStatsRow[] = data.stats.map((s: NormalizedVMStats, i: number) => ({
        id: Date.now() + i,
        cluster_id: data.cluster_id,
        vm_uuid: s.vm_uuid,
        vm_name: s.vm_name,
        cpu_usage: s.cpu_usage,
        iops_read: s.iops_read,
        iops_write: s.iops_write,
        net_rx_bps: s.net_rx_bps,
        net_tx_bps: s.net_tx_bps,
        disk_latency_us: s.disk_latency_us,
        disk_read_bps: s.disk_read_bps,
        disk_write_bps: s.disk_write_bps,
        collected_at: data.timestamp,
      }));
      setVmHistory(prev => {
        const combined = [...prev, ...newRows];
        const max = timeRange.maxRows;
        return combined.length > max ? combined.slice(-max) : combined;
      });
    });

    const offNode = api.onNodeStatsUpdate((data) => {
      if (data.cluster_id !== selectedId) return;
      const newRows: NodeStatsRow[] = data.stats.map((s: NormalizedNodeStats, i: number) => ({
        id: Date.now() + i,
        cluster_id: data.cluster_id,
        node_uuid: s.node_uuid,
        node_name: s.node_name,
        cpu_usage: s.cpu_usage,
        disk_total_bytes: s.disk_total_bytes,
        disk_used_bytes: s.disk_used_bytes,
        mem_total_bytes: s.mem_total_bytes,
        mem_used_bytes: s.mem_used_bytes,
        num_sockets: s.num_sockets ?? null,
        num_cores: s.num_cores ?? null,
        num_threads: s.num_threads ?? null,
        collected_at: data.timestamp,
      }));
      setNodeHistory(prev => {
        const combined = [...prev, ...newRows];
        const max = timeRange.maxRows;
        return combined.length > max ? combined.slice(-max) : combined;
      });
    });

    return () => {
      api.unsubscribeCluster(selectedId);
      offVm();
      offNode();
    };
  }, [selectedId, timeRange]);

  // Periodically refresh cluster list to pick up status changes
  useEffect(() => {
    const iv = setInterval(refreshClusters, 15000);
    return () => clearInterval(iv);
  }, [refreshClusters]);

  const selected = clusters.find(c => c.id === selectedId) ?? null;

  return (
    <div className="app">
      {/* ---- HEADER ---- */}
      <header className="header">
        <div className="header-left">
          <h1 className="logo">Scale Collector</h1>
        </div>
        <div className="cluster-tabs">
          {clusters.map(c => (
            <button
              key={c.id}
              className={`cluster-tab ${c.id === selectedId ? 'active' : ''}`}
              onClick={() => setSelectedId(c.id)}
            >
              <StatusIndicator error={c.last_error} />
              <span>{c.name}</span>
            </button>
          ))}
          {clusters.length === 0 && (
            <span className="no-clusters">No clusters configured</span>
          )}
        </div>
        {/* ---- GLOBAL TIME RANGE SELECTOR ---- */}
        <div className="time-range-selector">
          {TIME_RANGES.map(tr => (
            <button
              key={tr.label}
              className={`time-range-btn ${timeRange.label === tr.label ? 'active' : ''}`}
              onClick={() => setTimeRange(tr)}
            >
              {tr.label}
            </button>
          ))}
        </div>
      </header>

      <div className="body">
        {/* ---- SIDEBAR ---- */}
        <nav className="sidebar">
          <button className={view === 'dashboard' ? 'active' : ''} onClick={() => setView('dashboard')}>
            VM Dashboard
          </button>
          <button className={view === 'nodes' ? 'active' : ''} onClick={() => setView('nodes')}>
            Node Dashboard
          </button>
          <button className={view === 'settings' ? 'active' : ''} onClick={() => setView('settings')}>
            Settings
          </button>
        </nav>

        {/* ---- MAIN ---- */}
        <main className="main">
          {view === 'dashboard' && (
            selectedId
              ? <VMDashboard clusterId={selectedId} history={vmHistory} />
              : <EmptyState />
          )}
          {view === 'nodes' && (
            selectedId
              ? <NodeDashboard clusterId={selectedId} history={nodeHistory} />
              : <EmptyState />
          )}
          {view === 'settings' && (
            <div className="settings-page">
              <ClusterManager clusters={clusters} onChanged={refreshClusters} />
              {selected && (
                <PollingControl cluster={selected} onChanged={refreshClusters} />
              )}
            </div>
          )}
        </main>
      </div>

      {/* ---- FOOTER ---- */}
      <footer className="footer">
        <span>
          {selected
            ? `Viewing: ${selected.name} (${selected.ip_address}) — Polling every ${selected.polling_interval_ms / 1000}s`
            : 'No cluster selected'}
        </span>
        <span>{vmHistory.length} VM samples, {nodeHistory.length} node samples in memory — Range: {timeRange.label}</span>
      </footer>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="empty-state">
      <h2>No cluster selected</h2>
      <p>Add a cluster in Settings or click a cluster tab above to get started.</p>
    </div>
  );
}
