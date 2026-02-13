// ---- Cluster ----
export interface Cluster {
  id: string;
  name: string;
  ip_address: string;
  username: string;
  password: string; // masked from API
  polling_interval_ms: number;
  enabled: number;
  ssl_verify: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClusterInput {
  name: string;
  ip_address: string;
  username: string;
  password: string;
  polling_interval_ms?: number;
  ssl_verify?: boolean;
}

// ---- VM Stats ----
export interface VMStatsRow {
  id: number;
  cluster_id: string;
  vm_uuid: string;
  vm_name: string;
  cpu_usage: number | null;
  iops_read: number | null;
  iops_write: number | null;
  net_rx_bps: number | null;
  net_tx_bps: number | null;
  disk_latency_us: number | null;
  disk_read_bps: number | null;
  disk_write_bps: number | null;
  collected_at: string;
}

// ---- Node Stats ----
export interface NodeStatsRow {
  id: number;
  cluster_id: string;
  node_uuid: string;
  node_name: string;
  cpu_usage: number | null;
  disk_total_bytes: number | null;
  disk_used_bytes: number | null;
  mem_total_bytes: number | null;
  mem_used_bytes: number | null;
  num_sockets: number | null;
  num_cores: number | null;
  num_threads: number | null;
  collected_at: string;
}

// ---- WebSocket payloads ----
export interface NormalizedVMStats {
  vm_uuid: string;
  vm_name: string;
  cpu_usage: number | null;
  iops_read: number | null;
  iops_write: number | null;
  net_rx_bps: number | null;
  net_tx_bps: number | null;
  disk_latency_us: number | null;
  disk_read_bps: number | null;
  disk_write_bps: number | null;
}

export interface NormalizedNodeStats {
  node_uuid: string;
  node_name: string;
  cpu_usage: number | null;
  disk_total_bytes: number | null;
  disk_used_bytes: number | null;
  mem_total_bytes: number | null;
  mem_used_bytes: number | null;
  num_sockets: number | null;
  num_cores: number | null;
  num_threads: number | null;
}

export interface WSVMUpdate {
  cluster_id: string;
  timestamp: string;
  stats: NormalizedVMStats[];
}

export interface WSNodeUpdate {
  cluster_id: string;
  timestamp: string;
  stats: NormalizedNodeStats[];
}
