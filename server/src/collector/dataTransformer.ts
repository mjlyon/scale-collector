/**
 * Transform raw Scale Computing REST API responses into normalized metrics.
 *
 * Actual field names discovered from /rest/v1/VirDomainStats:
 *   { uuid, cpuUsage, rxBitRate, txBitRate, vsdStats: [{ uuid, rates: [{
 *       millireadsPerSecond, milliwritesPerSecond,
 *       readKibibytesPerSecond, writeKibibytesPerSecond,
 *       meanReadLatencyMicroseconds, meanWriteLatencyMicroseconds }] }] }
 *
 * Actual field names from /rest/v1/Node:
 *   { uuid, lanIP, cpuUsage, memSize, totalMemUsageBytes,
 *     drives: [{ capacityBytes, usedBytes }], capacity,
 *     numSockets, numCores, numThreads }
 */

export interface NormalizedVMStats {
  vm_uuid: string;
  vm_name: string;
  cpu_usage: number | null;       // percentage 0-100
  iops_read: number | null;       // ops/sec
  iops_write: number | null;
  net_rx_bps: number | null;      // bits per second (rxBitRate)
  net_tx_bps: number | null;      // bits per second (txBitRate)
  disk_latency_us: number | null; // microseconds (average of read+write)
  disk_read_bps: number | null;   // bytes per second
  disk_write_bps: number | null;  // bytes per second
}

export interface NormalizedNodeStats {
  node_uuid: string;
  node_name: string;
  cpu_usage: number | null;         // percentage 0-100
  disk_total_bytes: number | null;
  disk_used_bytes: number | null;
  mem_total_bytes: number | null;
  mem_used_bytes: number | null;
  num_sockets: number | null;
  num_cores: number | null;
  num_threads: number | null;
}

// ---------------------------------------------------------------------------
// VirDomainStats transformer
// ---------------------------------------------------------------------------

export function transformVMStats(raw: any[], vmNameMap?: Map<string, string>): NormalizedVMStats[] {
  if (!Array.isArray(raw)) return [];

  return raw.map((vm) => {
    const vmUuid = vm.uuid ?? vm.UUID ?? '';

    // CPU: cpuUsage is a 0-1 fraction for VMs → multiply by 100
    let cpuUsage: number | null = null;
    if (vm.cpuUsage !== undefined && vm.cpuUsage !== null) {
      cpuUsage = Number(vm.cpuUsage);
      if (!isNaN(cpuUsage) && cpuUsage >= 0 && cpuUsage <= 1) {
        cpuUsage = cpuUsage * 100;
      }
    }

    // Network: rxBitRate / txBitRate (bits per second)
    const netRx = safeNum(vm.rxBitRate);
    const netTx = safeNum(vm.txBitRate);

    // Aggregate disk stats from vsdStats[].rates[]
    let totalIopsRead = 0;
    let totalIopsWrite = 0;
    let totalDiskReadBps = 0;
    let totalDiskWriteBps = 0;
    let totalLatencyUs = 0;
    let latencyCount = 0;
    let hasVsdData = false;

    const vsdStats = Array.isArray(vm.vsdStats) ? vm.vsdStats : [];
    for (const vsd of vsdStats) {
      const rates = Array.isArray(vsd.rates) ? vsd.rates : [];
      // Find the best rate entry: prefer decaySeconds === 0 (instantaneous), fall back to first
      let rate = rates.find((r: any) => r.decaySeconds === 0) ?? rates[0];
      if (!rate) continue;

      hasVsdData = true;

      // IOPS: millireads/milliwrites per second → divide by 1000 for ops/sec
      const iopsR = (safeNum(rate.millireadsPerSecond) ?? 0) / 1000;
      const iopsW = (safeNum(rate.milliwritesPerSecond) ?? 0) / 1000;
      totalIopsRead += iopsR;
      totalIopsWrite += iopsW;

      // Disk throughput: KiB/s fields (* 1024 → bytes/sec)
      const diskReadKiB = safeNum(rate.readKibibytesPerSecond) ?? 0;
      const diskWriteKiB = safeNum(rate.writeKibibytesPerSecond) ?? 0;
      let vsdReadBps = diskReadKiB * 1024;
      let vsdWriteBps = diskWriteKiB * 1024;

      // Fallback: when KiB/s is 0 but IOPS > 0, compute from IOPS × meanSizeBytes
      // (the API can truncate sub-KiB throughput to 0)
      const meanReadSize = safeNum(rate.meanReadSizeBytes) ?? 0;
      const meanWriteSize = safeNum(rate.meanWriteSizeBytes) ?? 0;
      if (vsdReadBps === 0 && iopsR > 0 && meanReadSize > 0) {
        vsdReadBps = iopsR * meanReadSize;
      }
      if (vsdWriteBps === 0 && iopsW > 0 && meanWriteSize > 0) {
        vsdWriteBps = iopsW * meanWriteSize;
      }

      totalDiskReadBps += vsdReadBps;
      totalDiskWriteBps += vsdWriteBps;

      // Latency: average of read + write latency in microseconds
      const readLat = safeNum(rate.meanReadLatencyMicroseconds) ?? 0;
      const writeLat = safeNum(rate.meanWriteLatencyMicroseconds) ?? 0;
      if (readLat > 0 || writeLat > 0) {
        const count = (readLat > 0 ? 1 : 0) + (writeLat > 0 ? 1 : 0);
        totalLatencyUs += (readLat + writeLat);
        latencyCount += count;
      }
    }

    // VM name: look up from VirDomain name map, fall back to UUID
    const vmName = vmNameMap?.get(vmUuid) ?? '';

    return {
      vm_uuid: vmUuid,
      vm_name: vmName,
      cpu_usage: cpuUsage,
      iops_read: hasVsdData ? totalIopsRead : null,
      iops_write: hasVsdData ? totalIopsWrite : null,
      net_rx_bps: netRx,
      net_tx_bps: netTx,
      disk_latency_us: latencyCount > 0 ? totalLatencyUs / latencyCount : (hasVsdData ? 0 : null),
      disk_read_bps: hasVsdData ? totalDiskReadBps : null,
      disk_write_bps: hasVsdData ? totalDiskWriteBps : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Node transformer
// ---------------------------------------------------------------------------

export function transformNodeStats(raw: any[]): NormalizedNodeStats[] {
  if (!Array.isArray(raw)) return [];

  return raw.map((node) => {
    // CPU: cpuUsage is already a percentage (0-100) for nodes
    const cpuUsage = safeNum(node.cpuUsage);

    // Disk: sum capacityBytes and usedBytes across all drives
    let diskTotal = 0;
    let diskUsed = 0;
    const drives = Array.isArray(node.drives) ? node.drives : [];
    for (const drive of drives) {
      diskTotal += safeNum(drive.capacityBytes) ?? 0;
      diskUsed += safeNum(drive.usedBytes) ?? 0;
    }

    // Memory: memSize = total physical RAM, totalMemUsageBytes = used
    const memTotal = safeNum(node.memSize);
    const memUsed = safeNum(node.totalMemUsageBytes);

    // CPU topology: sockets, cores, threads from Node object
    // Scale API may expose these as numSockets, numCores, numThreads or similar
    const numSockets = safeNum(node.numSockets) ?? safeNum(node.sockets) ?? safeNum(node.cpuSockets);
    const numCores = safeNum(node.numCores) ?? safeNum(node.cores) ?? safeNum(node.cpuCores);
    const numThreads = safeNum(node.numThreads) ?? safeNum(node.threads) ?? safeNum(node.cpuThreads);

    return {
      node_uuid: node.uuid ?? node.UUID ?? '',
      node_name: node.lanIP ?? node.name ?? node.hostname ?? `peer-${node.peerID ?? '?'}`,
      cpu_usage: cpuUsage,
      disk_total_bytes: drives.length > 0 ? diskTotal : null,
      disk_used_bytes: drives.length > 0 ? diskUsed : null,
      mem_total_bytes: memTotal,
      mem_used_bytes: memUsed,
      num_sockets: numSockets,
      num_cores: numCores,
      num_threads: numThreads,
    };
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function safeNum(val: any): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return isNaN(n) ? null : n;
}
