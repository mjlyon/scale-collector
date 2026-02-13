import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { queryAll, queryOne, execute, saveToFile } from '../database';
import { ScaleApiClient } from '../collector/scaleApiClient';
import type { PollingEngine } from '../collector/pollingEngine';

/** Safely extract route param as string */
function param(req: Request, name: string): string {
  const v = req.params[name];
  return Array.isArray(v) ? v[0] : (v ?? '');
}

export function createClusterRouter(poller: PollingEngine): Router {
  const router = Router();

  // List all clusters (password masked)
  router.get('/', (_req: Request, res: Response) => {
    const clusters = queryAll('SELECT * FROM clusters ORDER BY name');
    const masked = clusters.map(c => ({ ...c, password: '********' }));
    res.json(masked);
  });

  // Get single cluster
  router.get('/:id', (req: Request, res: Response) => {
    const cluster = queryOne('SELECT * FROM clusters WHERE id = ?', [param(req, 'id')]);
    if (!cluster) return res.status(404).json({ error: 'Cluster not found' });
    res.json({ ...cluster, password: '********' });
  });

  // Create cluster
  router.post('/', (req: Request, res: Response) => {
    const { name, ip_address, username, password, polling_interval_ms, ssl_verify } = req.body;

    if (!name || !ip_address || !username || !password) {
      return res.status(400).json({ error: 'name, ip_address, username, and password are required' });
    }

    const interval = Math.max(5000, Math.min(300000, Number(polling_interval_ms) || 5000));
    const id = uuidv4();
    const now = new Date().toISOString();

    try {
      execute(
        `INSERT INTO clusters (id, name, ip_address, username, password, polling_interval_ms, enabled, ssl_verify, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        [id, name.trim(), ip_address.trim(), username, password, interval, ssl_verify ? 1 : 0, now, now]
      );

      const cluster = queryOne('SELECT * FROM clusters WHERE id = ?', [id]);
      saveToFile();

      // Start polling for the new cluster
      poller.startCluster(cluster);

      res.status(201).json({ ...cluster, password: '********' });
    } catch (err: any) {
      if (err.message?.includes('UNIQUE') || err.message?.includes('unique')) {
        return res.status(409).json({ error: 'A cluster with that name already exists' });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // Update cluster
  router.put('/:id', (req: Request, res: Response) => {
    const existing = queryOne('SELECT * FROM clusters WHERE id = ?', [param(req, 'id')]);
    if (!existing) return res.status(404).json({ error: 'Cluster not found' });

    const { name, ip_address, username, password, polling_interval_ms, enabled, ssl_verify } = req.body;

    const updatedName = name?.trim() || existing.name;
    const updatedIp = ip_address?.trim() || existing.ip_address;
    const updatedUser = username || existing.username;
    const updatedPass = password || existing.password;
    const updatedInterval = polling_interval_ms != null
      ? Math.max(5000, Math.min(300000, Number(polling_interval_ms)))
      : existing.polling_interval_ms;
    const updatedEnabled = enabled !== undefined ? (enabled ? 1 : 0) : existing.enabled;
    const updatedSsl = ssl_verify !== undefined ? (ssl_verify ? 1 : 0) : existing.ssl_verify;
    const now = new Date().toISOString();

    try {
      execute(
        `UPDATE clusters SET name=?, ip_address=?, username=?, password=?, polling_interval_ms=?,
          enabled=?, ssl_verify=?, updated_at=?
        WHERE id=?`,
        [updatedName, updatedIp, updatedUser, updatedPass, updatedInterval, updatedEnabled, updatedSsl, now, param(req, 'id')]
      );

      const updated = queryOne('SELECT * FROM clusters WHERE id = ?', [param(req, 'id')]);
      saveToFile();

      // Restart polling with new config
      if (updated.enabled) {
        poller.startCluster(updated);
      } else {
        poller.stopCluster(param(req, 'id'));
      }

      res.json({ ...updated, password: '********' });
    } catch (err: any) {
      if (err.message?.includes('UNIQUE') || err.message?.includes('unique')) {
        return res.status(409).json({ error: 'A cluster with that name already exists' });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // Delete cluster
  router.delete('/:id', (req: Request, res: Response) => {
    const existing = queryOne('SELECT * FROM clusters WHERE id = ?', [param(req, 'id')]);
    if (!existing) return res.status(404).json({ error: 'Cluster not found' });

    poller.stopCluster(param(req, 'id'));
    execute('DELETE FROM vm_stats WHERE cluster_id = ?', [param(req, 'id')]);
    execute('DELETE FROM node_stats WHERE cluster_id = ?', [param(req, 'id')]);
    execute('DELETE FROM clusters WHERE id = ?', [param(req, 'id')]);
    saveToFile();
    res.json({ ok: true });
  });

  // Test connection
  router.post('/:id/test', async (req: Request, res: Response) => {
    const cluster = queryOne('SELECT * FROM clusters WHERE id = ?', [param(req, 'id')]);
    if (!cluster) return res.status(404).json({ error: 'Cluster not found' });

    const client = new ScaleApiClient({
      ip_address: cluster.ip_address,
      username: cluster.username,
      password: cluster.password,
      ssl_verify: cluster.ssl_verify === 1,
    });

    const result = await client.testConnection();
    client.destroy();
    res.json(result);
  });

  // Debug: dump raw API response for a cluster (temporary — helps map fields)
  router.get('/:id/debug-raw', async (req: Request, res: Response) => {
    const cluster = queryOne('SELECT * FROM clusters WHERE id = ?', [param(req, 'id')]);
    if (!cluster) return res.status(404).json({ error: 'Cluster not found' });

    const client = new ScaleApiClient({
      ip_address: cluster.ip_address,
      username: cluster.username,
      password: cluster.password,
      ssl_verify: cluster.ssl_verify === 1,
    });

    try {
      const [vmStats, nodeStats] = await Promise.all([
        client.getVMStats().catch((e: any) => ({ error: e.message })),
        client.getNodeStats().catch((e: any) => ({ error: e.message })),
      ]);
      client.destroy();

      // Extract detailed vsdStats info for disk throughput debugging
      let vsdDebug: any = null;
      if (Array.isArray(vmStats)) {
        // Find a VM with vsdStats that has rates
        const vmWithVsd = vmStats.find((vm: any) =>
          Array.isArray(vm.vsdStats) && vm.vsdStats.length > 0 &&
          Array.isArray(vm.vsdStats[0].rates) && vm.vsdStats[0].rates.length > 0
        );
        if (vmWithVsd) {
          const vsd = vmWithVsd.vsdStats[0];
          vsdDebug = {
            vmUuid: vmWithVsd.uuid,
            vsd_keys: Object.keys(vsd),
            rates_count: Array.isArray(vsd.rates) ? vsd.rates.length : 0,
            rates_all: vsd.rates, // dump ALL rate entries so we can see every field
          };
        }
      }

      res.json({
        vmStats_sample: Array.isArray(vmStats) ? vmStats.slice(0, 1) : vmStats,
        vmStats_keys: Array.isArray(vmStats) && vmStats[0] ? Object.keys(vmStats[0]) : [],
        vsdStats_debug: vsdDebug,
        nodeStats_sample: Array.isArray(nodeStats) ? nodeStats.slice(0, 1) : nodeStats,
        nodeStats_keys: Array.isArray(nodeStats) && nodeStats[0] ? Object.keys(nodeStats[0]) : [],
      });
    } catch (err: any) {
      client.destroy();
      res.status(500).json({ error: err.message });
    }
  });

  // Test connection with ad-hoc credentials (before saving)
  router.post('/test-adhoc', async (req: Request, res: Response) => {
    const { ip_address, username, password, ssl_verify } = req.body;
    if (!ip_address || !username || !password) {
      return res.status(400).json({ error: 'ip_address, username, and password are required' });
    }

    const client = new ScaleApiClient({
      ip_address: ip_address.trim(),
      username,
      password,
      ssl_verify: !!ssl_verify,
    });

    const result = await client.testConnection();
    client.destroy();
    res.json(result);
  });

  return router;
}
