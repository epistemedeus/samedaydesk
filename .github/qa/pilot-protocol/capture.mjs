import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const agentCard = ['agent-card.json', '/.well-known/agent-card.json', 'application/json'];
const serverCard = ['server-card.json', '/.well-known/mcp/server-card.json', 'application/mcp-server-card+json'];

const sources = {
  samedaydesk: [
    agentCard, serverCard, ['server.json', '/.well-known/mcp/server.json', 'application/json'],
  ],
  ein: [agentCard, serverCard, ['start.md', '/start.md', 'text/markdown']],
  neomorphic: [
    agentCard, ['units.json', '/commons/units.json', 'application/json'],
    ['start.md', '/start.md', 'text/markdown'],
  ],
};

export async function captureProtocol({ site, origin, output, health }) {
  const base = new URL(origin);
  assert.equal(base.protocol, 'http:');
  assert.equal(base.hostname, '127.0.0.1');
  assert.ok(base.port && !base.username && !base.password && base.pathname === '/' && !base.search && !base.hash);
  const { DEFAULT_SITES, validateAgentCardSurface, validateServerCardSurface, checkBothOrderMarkdownNegotiation } =
    await import(pathToFileURL(health).href);
  const profile = DEFAULT_SITES.find(entry => entry.id === site);
  assert.ok(profile && sources[site], 'Unknown conformance profile');

  const read = (route, headers) => fetch(new URL(route, base), {
    headers, redirect: 'error', signal: AbortSignal.timeout(10_000),
  });

  await mkdir(output, { recursive: true });
  const received = {};
  for (const [file, route, mediaType] of sources[site]) {
    const response = await read(route, { accept: mediaType });
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('content-type')?.split(';')[0], mediaType, route);
    const body = Buffer.from(await response.arrayBuffer());
    assert.ok(body.length > 0, route);
    await writeFile(join(output, file), body);
    received[file] = { status: response.status, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') };
    const validate = file === agentCard[0] ? validateAgentCardSurface :
      file === serverCard[0] ? validateServerCardSurface : null;
    if (validate) {
      const check = validate(body.toString('utf8'), profile);
      assert.deepEqual(check.errors, [], route);
    }
  }

  if (site === 'samedaydesk') {
    const route = '/guides/get-cited-by-ai-search.html';
    const check = await checkBothOrderMarkdownNegotiation(profile.origin, route, profile, {
      fetchImpl: (url, { headers }) => read(new URL(url).pathname + new URL(url).search, headers),
    });
    assert.deepEqual(check.errors, [], route);
    assert.equal(check.steps.length, 6);
    received.markdownNegotiation = { route, requests: check.steps.length };
  }

  await writeFile(join(output, 'nf1.json'), JSON.stringify({ site, received }, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [site, origin, output, health] = process.argv.slice(2);
  await captureProtocol({ site, origin, output, health });
}
