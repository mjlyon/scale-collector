import express from 'express';
import cors from 'cors';
import http from 'http';
import path from 'path';
import { Server as IOServer } from 'socket.io';
import { initDb, queryOne, closeDb } from './database';
import { createClusterRouter } from './routes/clusters';
import { createStatsRouter } from './routes/stats';
import { setupWebSocket } from './websocket';
import { PollingEngine } from './collector/pollingEngine';

const PORT = Number(process.env.PORT) || 3001;
const CLIENT_BUILD = path.resolve(__dirname, '../../client/dist');

async function main() {
  // Initialize database (async for sql.js WASM loading)
  await initDb();

  const app = express();
  const server = http.createServer(app);

  // Socket.IO
  const io = new IOServer(server, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
  });
  setupWebSocket(io);

  // Polling engine
  const poller = new PollingEngine(io);

  // Middleware
  app.use(cors());
  app.use(express.json());

  // API routes
  app.use('/api/clusters', createClusterRouter(poller));
  app.use('/api/stats', createStatsRouter());

  // Health check
  app.get('/api/health', (_req, res) => {
    try {
      const cluster = queryOne('SELECT COUNT(*) as cnt FROM clusters');
      const vm = queryOne('SELECT COUNT(*) as cnt FROM vm_stats');
      const node = queryOne('SELECT COUNT(*) as cnt FROM node_stats');
      res.json({
        status: 'ok',
        uptime: process.uptime(),
        clusters: cluster?.cnt ?? 0,
        vmStatsRows: vm?.cnt ?? 0,
        nodeStatsRows: node?.cnt ?? 0,
      });
    } catch (err: any) {
      res.json({ status: 'error', error: err.message });
    }
  });

  // Serve React client in production
  app.use(express.static(CLIENT_BUILD));
  app.get('*', (_req, res) => {
    const indexPath = path.join(CLIENT_BUILD, 'index.html');
    res.sendFile(indexPath, (err) => {
      if (err) {
        res.status(200).json({ message: 'Scale Collector API is running. Build the client to see the UI.' });
      }
    });
  });

  // Start server
  server.listen(PORT, () => {
    console.log(`\n  Scale Collector running at http://localhost:${PORT}\n`);

    // Start polling all enabled clusters
    poller.start();
  });

  // Graceful shutdown
  const shutdown = () => {
    console.log('\nShutting down...');
    poller.stop();
    closeDb();
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
