import express from 'express';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clientFiles } from '../../../server/client-files';

let directory: string;
let server: Server;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'scottygo-client-'));
  for (const name of ['map.html', 'map.1a2b3c4d.js', 'map.css', 'logo.svg'])
    await writeFile(join(directory, name), name);
  server = express().use(clientFiles(directory)).listen(0, '127.0.0.1');
  await once(server, 'listening');
});
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  await rm(directory, { recursive: true });
});

test.each([
  ['map.1a2b3c4d.js', 'public, max-age=31536000, immutable'],
  ['map.html', 'public, max-age=0'],
  ['map.css', 'public, max-age=0'],
  ['logo.svg', 'public, max-age=0']
])('%s is kept by browsers as %s', async (name, expected) => {
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/${name}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe(expected);
  await response.text();
});
