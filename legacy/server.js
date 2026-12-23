import { createApp, startHttpServer } from './src/app.js';

const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';

const app = createApp();

try {
  const { server, address } = await startHttpServer(app, { port, host });
  console.log(`Tobruk pharmacies server listening on http://${address.address}:${address.port}`);
  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    console.log(`Received ${signal}, shutting down.`);
    const force = setTimeout(() => {
      server.closeAllConnections?.();
    }, 3000);
    force.unref();
    await new Promise((done) => server.close(done));
    app.close();
    process.exit(0);
  }
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
} catch (error) {
  console.error('Failed to start server:', error);
  app.close();
  process.exit(1);
}
