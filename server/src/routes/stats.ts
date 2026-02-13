import { Router, Request, Response } from 'express';
import { queryAll } from '../database';

export function createStatsRouter(): Router {
  const router = Router();

  // VM stats for a cluster (history)
  router.get('/vm', (req: Request, res: Response) => {
    const { clusterId, hours } = req.query;
    if (!clusterId) return res.status(400).json({ error: 'clusterId is required' });

    const hoursBack = Math.min(168, Math.max(0.01, Number(hours) || 1));
    const cutoff = new Date(Date.now() - hoursBack * 60 * 60 * 1000).toISOString();

    const rows = queryAll(
      `SELECT * FROM vm_stats WHERE cluster_id = ? AND collected_at >= ? ORDER BY collected_at ASC`,
      [clusterId as string, cutoff]
    );
    res.json(rows);
  });

  // Node stats for a cluster (history)
  router.get('/node', (req: Request, res: Response) => {
    const { clusterId, hours } = req.query;
    if (!clusterId) return res.status(400).json({ error: 'clusterId is required' });

    const hoursBack = Math.min(168, Math.max(0.01, Number(hours) || 1));
    const cutoff = new Date(Date.now() - hoursBack * 60 * 60 * 1000).toISOString();

    const rows = queryAll(
      `SELECT * FROM node_stats WHERE cluster_id = ? AND collected_at >= ? ORDER BY collected_at ASC`,
      [clusterId as string, cutoff]
    );
    res.json(rows);
  });

  // Latest VM stats snapshot (one row per VM)
  router.get('/vm/latest', (req: Request, res: Response) => {
    const { clusterId } = req.query;
    if (!clusterId) return res.status(400).json({ error: 'clusterId is required' });

    const rows = queryAll(
      `SELECT vs.* FROM vm_stats vs
       INNER JOIN (
         SELECT vm_uuid, MAX(collected_at) as max_time
         FROM vm_stats WHERE cluster_id = ? GROUP BY vm_uuid
       ) latest ON vs.vm_uuid = latest.vm_uuid AND vs.collected_at = latest.max_time
       WHERE vs.cluster_id = ?
       ORDER BY vs.vm_name`,
      [clusterId as string, clusterId as string]
    );
    res.json(rows);
  });

  // Latest Node stats snapshot (one row per node)
  router.get('/node/latest', (req: Request, res: Response) => {
    const { clusterId } = req.query;
    if (!clusterId) return res.status(400).json({ error: 'clusterId is required' });

    const rows = queryAll(
      `SELECT ns.* FROM node_stats ns
       INNER JOIN (
         SELECT node_uuid, MAX(collected_at) as max_time
         FROM node_stats WHERE cluster_id = ? GROUP BY node_uuid
       ) latest ON ns.node_uuid = latest.node_uuid AND ns.collected_at = latest.max_time
       WHERE ns.cluster_id = ?
       ORDER BY ns.node_name`,
      [clusterId as string, clusterId as string]
    );
    res.json(rows);
  });

  return router;
}
