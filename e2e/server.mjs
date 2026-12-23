// Started in a credential-free child process by fixtures.ts. No database socket is opened.
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mock } from 'node:test';
import { randomBytes } from 'node:crypto';
import * as vite from 'vite';
import { MemoryPool } from '../tests/support/memory-pool.mjs';

if (!process.send || process.env.NODE_ENV !== 'test') throw new Error('Run via the E2E fixture');
process.once('disconnect', () => process.exit(0));
process.env.APP_SESSION_SECRET = randomBytes(32).toString('hex');
process.env.APP_DOMAIN = 'localhost';
// If the in-memory adapter is ever bypassed, pg must fail parsing before opening a socket.
process.env.DATABASE_URL = 'postgresql://[not-a-host]';
const reservation = createServer().listen(0, '127.0.0.1');
await once(reservation, 'listening');
process.env.PORT = String(reservation.address().port);
mock.module('dotenv', { defaultExport: { config() {} } });

mock.module('pg', { namedExports: { Pool: MemoryPool } });
mock.module('vite', { namedExports: {
  ...vite,
  createServer: options => vite.createServer({
    ...options, envDir: false, server: { ...options.server, hmr: false, watch: null },
  }),
} });

const { startServer } = await import('../server.ts');
await new Promise(resolve => reservation.close(resolve));
const server = await startServer('127.0.0.1');
if (!server.listening) await once(server, 'listening');
process.send({ port: server.address().port });
