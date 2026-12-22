import assert from 'node:assert/strict';
import test from 'node:test';

(globalThis as any).__APP_VERSION__ = 'test';
const { Studio } = await import('../src/studio/api');
const { handleMcp, mcpTools } = await import('../src/studio/mcp');

function setup() {
  const studio = new Studio();
  const calls: { name: string; args: any; caller: string }[] = [];
  const add = (name: string, result: unknown = { ok: true }) => studio.tools.add({ name, description: '', run: (args, ctx) => { calls.push({ name, args, caller: ctx.caller }); return result; } });
  for (const n of ['viewer.open', 'viewer.setSource', 'compile', 'mods.eval', 'publish']) add(n);
  add('render', { ok: true, path: 'C:/secret/place.png', dataUrl: 'data:image/png;base64,AAAA' });
  add('corpus.search', []);
  studio.state.shader = (id: string) => (id === 'known' ? { id } : undefined);
  const rpc = (method: string, params?: unknown) => handleMcp(studio, { jsonrpc: '2.0', id: 1, method, params }) as Promise<any>;
  const tool = async (name: string, args?: unknown) => (await rpc('tools/call', { name, arguments: args })).result;
  return { studio, calls, rpc, tool };
}

test('only shader tools are offered, and none takes a path or force', () => {
  const tools = mcpTools();
  assert.ok(!tools.some((t) => /mods|publish|account|update|ui__/.test(t.name)), tools.map((t) => t.name).join());
  for (const t of tools) {
    assert.match(t.name, /^[a-zA-Z0-9_-]{1,64}$/);
    for (const bad of ['path', 'out', 'force']) assert.ok(!(bad in t.inputSchema.properties), `${t.name} takes ${bad}`);
  }
});

test('a tool that is not on the list cannot be called by guessing its name', async () => {
  const { rpc, calls } = setup();
  for (const name of ['mods__eval', 'mods.eval', 'publish', 'constructor']) assert.equal((await rpc('tools/call', { name, arguments: {} })).error.code, -32602);
  assert.deepEqual(calls, []);
});

test('arguments that are not on the list are refused, not passed on or ignored', async () => {
  const { studio, tool, calls } = setup();
  studio.state.viewer = { source: 'open' };
  for (const [name, args] of [['viewer__open', { path: 'C:/x.fs' }], ['viewer__setSource', { isf: 'a', force: true }], ['render', { isf: 'a', out: 'C:/x.png' }], ['compile', { isf: 'a', path: '/etc/passwd' }]] as const) {
    const r = await tool(name, args);
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /not accepted here/);
  }
  assert.deepEqual(calls, []);
});

test('an id has to be a real shader, so it can never become part of a file path', async () => {
  const { tool, calls } = setup();
  assert.equal((await tool('render', { id: '../../evil' })).isError, true);
  assert.equal((await tool('render', { isf: 'a', id: 'known' })).isError, true);
  assert.deepEqual(calls, []);
});

test('render returns the picture itself, not where it was saved', async () => {
  const { tool, calls } = setup();
  const r = await tool('render', { id: 'known', width: 99999 });
  assert.deepEqual(r.content[0], { type: 'image', data: 'AAAA', mimeType: 'image/png' });
  assert.doesNotMatch(JSON.stringify(r), /secret/);
  assert.equal(calls[0].args.width, 1024);
  assert.equal(calls[0].caller, 'mcp');
});

test('opening a shader never discards the human\'s work or takes over scratch', async () => {
  const { studio, tool, calls } = setup();
  studio.state.viewer = { source: 'x', dirty: true };
  assert.equal((await tool('viewer__open', { id: 'known' })).isError, true);
  studio.state.viewer = { source: 'x', dirty: false, humanWork: true };
  studio.state.activeView = 'shader';
  assert.equal((await tool('viewer__open', { id: 'known' })).isError, true);
  assert.deepEqual(calls, []);
  studio.state.activeView = 'viewer'; // autosaved there
  assert.equal((await tool('viewer__open', { isf: 'a', title: ' Scratch ' })).isError, undefined);
  assert.equal(calls[0].args.title, 'agent draft');
});

test('with nothing open, editing is an error instead of overwriting scratch', async () => {
  const { tool, calls } = setup();
  const r = await tool('viewer__setSource', { isf: 'a' });
  assert.match(r.content[0].text, /no shader is open/);
  assert.deepEqual(calls, []);
});

test('protocol basics', async () => {
  const { studio, rpc } = setup();
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
  assert.equal((await rpc('nope')).error.code, -32601);
  assert.equal(await handleMcp(studio, { jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal(((await handleMcp(studio, [])) as any).error.code, -32600);
});

test('a panel conversation goes through its own scope, can ask, and cannot open other shaders', async () => {
  const { studio, calls } = setup();
  const wrapped: string[] = [];
  studio.state.agent = { scope: (id: string) => (id === 'c1' ? { wrap: (name: string, _a: unknown, run: () => unknown) => { wrapped.push(name); return run(); } } : undefined) };
  const rpc = (chat: string, method: string, params?: unknown) => handleMcp(studio, { jsonrpc: '2.0', id: 1, method, params }, chat) as Promise<any>;
  const names = (await rpc('c1', 'tools/list')).result.tools.map((t: any) => t.name);
  assert.ok(names.includes('ask_user') && !names.includes('viewer__open'));
  assert.ok(!mcpTools().some((t) => t.name === 'ask_user'));
  assert.equal((await rpc('c1', 'tools/call', { name: 'viewer__open', arguments: { id: 'known' } })).error.code, -32602);
  await rpc('c1', 'tools/call', { name: 'compile', arguments: { isf: 'a' } });
  assert.deepEqual(wrapped, ['compile']);
  assert.equal(calls.length, 1);
  assert.equal((await rpc('gone', 'tools/list')).error.code, -32600);
});
