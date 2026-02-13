import { io, Socket } from 'socket.io-client';
import type { Cluster, ClusterInput, VMStatsRow, NodeStatsRow, WSVMUpdate, WSNodeUpdate } from './types';

// ---- REST helpers ----

const BASE = '/api';

async function apiFetch<T>(url: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${url}`, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// Cluster CRUD
export const listClusters = () => apiFetch<Cluster[]>('/clusters');

export const createCluster = (input: ClusterInput) =>
  apiFetch<Cluster>('/clusters', { method: 'POST', body: JSON.stringify(input) });

export const updateCluster = (id: string, input: Partial<ClusterInput & { enabled: boolean }>) =>
  apiFetch<Cluster>(`/clusters/${id}`, { method: 'PUT', body: JSON.stringify(input) });

export const deleteCluster = (id: string) =>
  apiFetch<{ ok: boolean }>(`/clusters/${id}`, { method: 'DELETE' });

export const testCluster = (id: string) =>
  apiFetch<{ ok: boolean; error?: string; nodeCount?: number }>(`/clusters/${id}/test`, { method: 'POST' });

export const testAdhoc = (input: { ip_address: string; username: string; password: string; ssl_verify?: boolean }) =>
  apiFetch<{ ok: boolean; error?: string; nodeCount?: number }>('/clusters/test-adhoc', { method: 'POST', body: JSON.stringify(input) });

// Stats
export const getVMStats = (clusterId: string, hours: number = 1) =>
  apiFetch<VMStatsRow[]>(`/stats/vm?clusterId=${clusterId}&hours=${hours}`);

export const getNodeStats = (clusterId: string, hours: number = 1) =>
  apiFetch<NodeStatsRow[]>(`/stats/node?clusterId=${clusterId}&hours=${hours}`);

export const getLatestVMStats = (clusterId: string) =>
  apiFetch<VMStatsRow[]>(`/stats/vm/latest?clusterId=${clusterId}`);

export const getLatestNodeStats = (clusterId: string) =>
  apiFetch<NodeStatsRow[]>(`/stats/node/latest?clusterId=${clusterId}`);

// ---- WebSocket ----

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io(window.location.origin, {
      transports: ['websocket', 'polling'],
    });
    socket.on('connect', () => console.log('[WS] Connected:', socket?.id));
    socket.on('disconnect', (r) => console.log('[WS] Disconnected:', r));
  }
  return socket;
}

export function subscribeCluster(clusterId: string): void {
  getSocket().emit('subscribe-cluster', { cluster_id: clusterId });
}

export function unsubscribeCluster(clusterId: string): void {
  getSocket().emit('unsubscribe-cluster', { cluster_id: clusterId });
}

export function onVMStatsUpdate(cb: (data: WSVMUpdate) => void): () => void {
  const s = getSocket();
  s.on('vm-stats-update', cb);
  return () => { s.off('vm-stats-update', cb); };
}

export function onNodeStatsUpdate(cb: (data: WSNodeUpdate) => void): () => void {
  const s = getSocket();
  s.on('node-stats-update', cb);
  return () => { s.off('node-stats-update', cb); };
}
