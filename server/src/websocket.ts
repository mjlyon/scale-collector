import type { Server as IOServer, Socket } from 'socket.io';

export function setupWebSocket(io: IOServer): void {
  io.on('connection', (socket: Socket) => {
    console.log(`[WS] Client connected: ${socket.id}`);

    // Subscribe to a cluster's live feed
    socket.on('subscribe-cluster', (data: { cluster_id: string }) => {
      if (data?.cluster_id) {
        const room = `cluster:${data.cluster_id}`;
        socket.join(room);
        console.log(`[WS] ${socket.id} subscribed to ${room}`);
      }
    });

    // Unsubscribe from a cluster
    socket.on('unsubscribe-cluster', (data: { cluster_id: string }) => {
      if (data?.cluster_id) {
        const room = `cluster:${data.cluster_id}`;
        socket.leave(room);
        console.log(`[WS] ${socket.id} unsubscribed from ${room}`);
      }
    });

    socket.on('disconnect', (reason) => {
      console.log(`[WS] Client disconnected: ${socket.id} (${reason})`);
    });
  });
}
