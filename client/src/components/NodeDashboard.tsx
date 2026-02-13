import React, { useMemo, useState } from 'react';
import type { NodeStatsRow } from '../types';
import TimeSeriesChart from './TimeSeriesChart';
import GaugeBar from './GaugeBar';

interface Props {
  clusterId: string;
  history: NodeStatsRow[];
}

const MAX_COMPARE = 3;
const NODE_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];

export default function NodeDashboard({ clusterId, history }: Props) {
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);

  // Latest row per node
  const latestByNode = useMemo(() => {
    const map = new Map<string, NodeStatsRow>();
    for (const row of history) {
      const existing = map.get(row.node_uuid);
      if (!existing || row.collected_at > existing.collected_at) {
        map.set(row.node_uuid, row);
      }
    }
    return Array.from(map.values()).sort((a, b) => (a.node_name || '').localeCompare(b.node_name || ''));
  }, [history]);

  // Node name lookup
  const nodeNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of latestByNode) {
      m.set(n.node_uuid, n.node_name || n.node_uuid);
    }
    return m;
  }, [latestByNode]);

  // Toggle node selection (max 3)
  const toggleNodeSelect = (nodeUuid: string) => {
    setSelectedNodes(prev => {
      if (prev.includes(nodeUuid)) {
        return prev.filter(id => id !== nodeUuid);
      }
      if (prev.length >= MAX_COMPARE) {
        return [...prev.slice(1), nodeUuid];
      }
      return [...prev, nodeUuid];
    });
  };

  const clearSelection = () => setSelectedNodes([]);

  // Build per-node CPU time series
  const { cpuData, cpuSeries } = useMemo(() => {
    const nodeOrder = latestByNode.map(n => n.node_uuid);

    if (selectedNodes.length > 0) {
      // Only selected nodes
      const timestamps = new Set<string>();
      const byTimeAndNode = new Map<string, Map<string, number>>();

      for (const r of history) {
        if (!selectedNodes.includes(r.node_uuid)) continue;
        if (r.cpu_usage === null) continue;
        timestamps.add(r.collected_at);
        let nodeMap = byTimeAndNode.get(r.collected_at);
        if (!nodeMap) { nodeMap = new Map(); byTimeAndNode.set(r.collected_at, nodeMap); }
        nodeMap.set(r.node_uuid, r.cpu_usage);
      }

      const sortedTimes = Array.from(timestamps).sort();
      const data = sortedTimes.map(time => {
        const nodeMap = byTimeAndNode.get(time)!;
        const point: Record<string, any> = { time };
        for (const uuid of selectedNodes) {
          point[uuid] = nodeMap.get(uuid) ?? null;
        }
        return point;
      });

      const series = selectedNodes.map((uuid, i) => ({
        key: uuid,
        name: nodeNameMap.get(uuid) ?? uuid,
        color: NODE_COLORS[i % NODE_COLORS.length],
      }));

      return { cpuData: data, cpuSeries: series };
    }

    // All nodes view
    const timestamps = new Set<string>();
    const byTimeAndNode = new Map<string, Map<string, number>>();

    for (const r of history) {
      if (r.cpu_usage === null) continue;
      timestamps.add(r.collected_at);
      let nodeMap = byTimeAndNode.get(r.collected_at);
      if (!nodeMap) { nodeMap = new Map(); byTimeAndNode.set(r.collected_at, nodeMap); }
      nodeMap.set(r.node_uuid, r.cpu_usage);
    }

    const sortedTimes = Array.from(timestamps).sort();
    const data = sortedTimes.map(time => {
      const nodeMap = byTimeAndNode.get(time)!;
      const point: Record<string, any> = { time };
      for (const uuid of nodeOrder) {
        point[uuid] = nodeMap.get(uuid) ?? null;
      }
      return point;
    });

    const series = nodeOrder.map((uuid, i) => ({
      key: uuid,
      name: nodeNameMap.get(uuid) ?? uuid,
      color: NODE_COLORS[i % NODE_COLORS.length],
    }));

    return { cpuData: data, cpuSeries: series };
  }, [history, latestByNode, selectedNodes, nodeNameMap]);

  const isCompareMode = selectedNodes.length > 1;
  const isSingleMode = selectedNodes.length === 1;
  const selectedNames = selectedNodes.map(id => nodeNameMap.get(id) ?? id);

  const chartTitle = isCompareMode
    ? `CPU — Comparing: ${selectedNames.join(' vs ')}`
    : isSingleMode
      ? `CPU — ${selectedNames[0]}`
      : 'CPU Usage (All Nodes)';

  return (
    <div className="node-dashboard">
      <h2>
        Node Performance
        {selectedNodes.length > 0 && (
          <button className="btn btn-sm" onClick={clearSelection}>
            Clear Selection ({selectedNodes.length}/{MAX_COMPARE})
          </button>
        )}
        {selectedNodes.length === 0 && (
          <span className="compare-hint">Click cards to compare up to {MAX_COMPARE} nodes</span>
        )}
      </h2>

      {/* ---- CPU Chart with per-node lines ---- */}
      <TimeSeriesChart
        title={chartTitle}
        unit="%"
        series={cpuSeries}
        data={cpuData}
        height={240}
      />

      {/* ---- Node Cards ---- */}
      <div className="node-cards">
        {latestByNode.map(node => {
          const diskUsed = node.disk_used_bytes ?? 0;
          const diskTotal = node.disk_total_bytes ?? 0;
          const memUsed = node.mem_used_bytes ?? 0;
          const memTotal = node.mem_total_bytes ?? 0;
          const isSelected = selectedNodes.includes(node.node_uuid);
          const selIndex = selectedNodes.indexOf(node.node_uuid);
          const selColor = isSelected ? NODE_COLORS[selIndex % NODE_COLORS.length] : undefined;

          return (
            <div
              key={node.node_uuid}
              className={`node-card ${isSelected ? 'selected' : ''}`}
              style={isSelected ? { borderColor: selColor, boxShadow: `0 0 0 1px ${selColor}` } : undefined}
              onClick={() => toggleNodeSelect(node.node_uuid)}
            >
              <div className="node-card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    className="row-select-indicator"
                    style={{
                      display: 'inline-block',
                      width: 12,
                      height: 12,
                      borderRadius: '50%',
                      border: `2px solid ${isSelected ? selColor : '#555'}`,
                      background: isSelected ? selColor : 'transparent',
                      flexShrink: 0,
                    }}
                  />
                  <strong>{node.node_name || node.node_uuid}</strong>
                </div>
                <span className={`cpu-badge ${cpuLevel(node.cpu_usage)}`}>
                  CPU: {node.cpu_usage !== null ? `${node.cpu_usage.toFixed(1)}%` : '—'}
                </span>
              </div>

              {/* CPU topology info */}
              {(node.num_sockets != null || node.num_cores != null || node.num_threads != null) && (
                <div className="node-hw-info">
                  {node.num_sockets != null && <span>{node.num_sockets} Socket{node.num_sockets !== 1 ? 's' : ''}</span>}
                  {node.num_cores != null && <span>{node.num_cores} Core{node.num_cores !== 1 ? 's' : ''}</span>}
                  {node.num_threads != null && <span>{node.num_threads} Thread{node.num_threads !== 1 ? 's' : ''}</span>}
                </div>
              )}

              <GaugeBar
                label="Disk"
                used={diskUsed}
                total={diskTotal}
              />

              <GaugeBar
                label="Memory"
                used={memUsed}
                total={memTotal}
              />

              <div className="node-card-footer">
                Last updated: {new Date(node.collected_at).toLocaleTimeString()}
              </div>
            </div>
          );
        })}

        {latestByNode.length === 0 && (
          <p className="muted">Waiting for node data...</p>
        )}
      </div>
    </div>
  );
}

function cpuLevel(v: number | null): string {
  if (v === null) return '';
  if (v > 85) return 'high';
  if (v > 70) return 'warn';
  return 'ok';
}
