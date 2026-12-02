import { once } from 'node:events';
import { captureProtocol } from './capture.mjs';

process.env.NODE_ENV = 'production';
const { createSdsApp } = await import('../../../server/app.js');
const server = createSdsApp({ care: null }).listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const [output, health] = process.argv.slice(2);
  await captureProtocol({ site: 'samedaydesk', origin: `http://127.0.0.1:${server.address().port}`, output, health });
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
