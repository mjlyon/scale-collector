import { queryAll, queryOne, execute, saveToFile, runRetention } from '../database';
import { ScaleApiClient } from './scaleApiClient';
import { transformVMStats, transformNodeStats, NormalizedVMStats, NormalizedNodeStats } from './dataTransformer';
import type { Server as IOServer } from 'socket.io';

interface ClusterRow {
  id: string;
  name: string;
  ip_address: string;
  username: string;
  password: string;
  polling_interval_ms: number;
  enabled: number;
  ssl_verify: number;
}

interface ActiveCluster {
  id: string;
  client: ScaleApiClient;
  timer: ReturnType<typeof setInterval> | null;
  intervalMs: number;
}

export class PollingEngine {
  private active = new Map<string, ActiveCluster>();
  private io: IOServer;
  private retentionTimer: ReturnType<typeof setInterval> | null = null;

  constructor(io: IOServer) {
    this.io = io;
  }

  /** Load all enabled clusters from the DB and start polling */
  start(): void {
    const clusters = queryAll('SELECT * FROM clusters WHERE enabled = 1') as ClusterRow[];

    for (const c of clusters) {
      this.startCluster(c);
    }

    // Run retention every hour
    this.retentionTimer = setInterval(() => {
      try {
        runRetention(7);
      } catch (err) {
        console.error('[Retention] Error:', err);
      }
    }, 60 * 60 * 1000);

    console.log(`[Poller] Started polling ${clusters.length} cluster(s)`);
  }

  stop(): void {
    for (const [id] of this.active) {
      this.stopCluster(id);
    }
    if (this.retentionTimer) {
      clearInterval(this.retentionTimer);
      this.retentionTimer = null;
    }
  }

  /** Start (or restart) polling for a single cluster */
  startCluster(cluster: ClusterRow): void {
    // Stop if already active
    this.stopCluster(cluster.id);

    const client = new ScaleApiClient({
      ip_address: cluster.ip_address,
      username: cluster.username,
      password: cluster.password,
      ssl_verify: cluster.ssl_verify === 1,
    });

    const ac: ActiveCluster = {
      id: cluster.id,
      client,
      timer: null,
      intervalMs: cluster.polling_interval_ms,
    };

    // Poll immediately, then on interval
    this.pollOnce(ac);
    ac.timer = setInterval(() => this.pollOnce(ac), ac.intervalMs);

    this.active.set(cluster.id, ac);
    console.log(`[Poller] Cluster "${cluster.name}" (${cluster.ip_address}) polling every ${ac.intervalMs / 1000}s`);
  }

  stopCluster(clusterId: string): void {
    const ac = this.active.get(clusterId);
    if (ac) {
      if (ac.timer) clearInterval(ac.timer);
      ac.client.destroy();
      this.active.delete(clusterId);
    }
  }

  /** Check if a cluster is actively being polled */
  isActive(clusterId: string): boolean {
    return this.active.has(clusterId);
  }

  // -----------------------------------------------------------------------

  private async pollOnce(ac: ActiveCluster): Promise<void> {
    const now = new Date().toISOString();

    try {
      // Fetch VM stats, VM list (for names), and Node stats in parallel
      const [rawVm, rawVmList, rawNode] = await Promise.all([
        ac.client.getVMStats().catch(err => { console.warn(`[Poller] VM stats error for ${ac.id}:`, err.message); return []; }),
        ac.client.getVMList().catch(err => { console.warn(`[Poller] VM list error for ${ac.id}:`, err.message); return []; }),
        ac.client.getNodeStats().catch(err => { console.warn(`[Poller] Node stats error for ${ac.id}:`, err.message); return []; }),
      ]);

      // Build uuid→name map from VirDomain list
      const vmNameMap = new Map<string, string>();
      if (Array.isArray(rawVmList)) {
        for (const vm of rawVmList) {
          const uuid = vm.uuid ?? vm.UUID ?? '';
          const name = vm.name ?? vm.Name ?? '';
          if (uuid && name) vmNameMap.set(uuid, name);
        }
      }

      // Debug: log sample vsdStats rate keys on first poll to help diagnose zero disk values
      if (Array.isArray(rawVm) && rawVm.length > 0) {
        const sampleVm = rawVm[0];
        const vsdArr = Array.isArray(sampleVm.vsdStats) ? sampleVm.vsdStats : [];
        if (vsdArr.length > 0) {
          const sampleRate = Array.isArray(vsdArr[0].rates) ? vsdArr[0].rates[0] : null;
          if (sampleRate) {
            console.log(`[Poller][Debug] Sample rate keys for ${ac.id}:`, Object.keys(sampleRate).join(', '));
          }
        }
      }

      const vmStats = transformVMStats(rawVm, vmNameMap);
      const nodeStats = transformNodeStats(rawNode);

      // Persist VM stats
      for (const s of vmStats) {
        execute(
          `INSERT INTO vm_stats (cluster_id, vm_uuid, vm_name, cpu_usage, iops_read, iops_write,
            net_rx_bps, net_tx_bps, disk_latency_us, disk_read_bps, disk_write_bps, collected_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ac.id, s.vm_uuid, s.vm_name, s.cpu_usage, s.iops_read, s.iops_write,
           s.net_rx_bps, s.net_tx_bps, s.disk_latency_us, s.disk_read_bps, s.disk_write_bps, now]
        );
      }

      // Persist Node stats
      for (const s of nodeStats) {
        execute(
          `INSERT INTO node_stats (cluster_id, node_uuid, node_name, cpu_usage,
            disk_total_bytes, disk_used_bytes, mem_total_bytes, mem_used_bytes,
            num_sockets, num_cores, num_threads, collected_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ac.id, s.node_uuid, s.node_name, s.cpu_usage,
           s.disk_total_bytes, s.disk_used_bytes, s.mem_total_bytes, s.mem_used_bytes,
           s.num_sockets, s.num_cores, s.num_threads, now]
        );
      }

      // Clear last_error on success
      execute('UPDATE clusters SET last_error = NULL, updated_at = ? WHERE id = ?', [now, ac.id]);

      // Broadcast via Socket.IO
      this.io.to(`cluster:${ac.id}`).emit('vm-stats-update', {
        cluster_id: ac.id,
        timestamp: now,
        stats: vmStats,
      });

      this.io.to(`cluster:${ac.id}`).emit('node-stats-update', {
        cluster_id: ac.id,
        timestamp: now,
        stats: nodeStats,
      });

    } catch (err: any) {
      const msg = err.message || String(err);
      console.error(`[Poller] Error polling cluster ${ac.id}:`, msg);
      try {
        execute('UPDATE clusters SET last_error = ?, updated_at = ? WHERE id = ?', [msg, now, ac.id]);
      } catch (_) { /* ignore db errors in error handler */ }

      this.io.to(`cluster:${ac.id}`).emit('cluster-status-change', {
        cluster_id: ac.id,
        error: msg,
        timestamp: now,
      });
    }
  }
}
