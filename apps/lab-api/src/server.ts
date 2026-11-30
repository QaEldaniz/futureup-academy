import 'dotenv/config';
import { buildApp } from './app.js';

async function start() {
  const app = await buildApp();
  const { port, host } = app.labConfig;
  try {
    await app.listen({ port, host });
    app.log.info(`FutureMart lab API on http://${host}:${port} — docs: /api/lab/docs`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
