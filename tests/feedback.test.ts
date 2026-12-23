import assert from 'node:assert/strict';
import test from 'node:test';

(globalThis as any).__APP_VERSION__ = '9.9.9';
const { Studio } = await import('../src/studio/api');
const { handleMcp, mcpTools } = await import('../src/studio/mcp');
const { default: mod, MAX_REPORT, reportText, scrub } = await import('../src/core/feedback');
const { agentName, agentPrompt, setupPrompt } = await import('../src/studio/connect');

function setup(settings: Record<string, unknown> = {}, invoke = async (_cmd: string, _args: any): Promise<unknown> => null) {
  const studio = new Studio();
  const sent: string[] = [], files: Record<string, string> = {};
  studio.settings = settings as any;
  studio.host = {
    kind: 'tauri', paths: { config: '/cfg', settings: '/cfg/settings.json' }, boot: { platform: 'linux' },
    readText: async (p: string) => { if (!(p in files)) throw new Error('no file'); return files[p]; },
    writeText: async (p: string, s: string) => { files[p] = s; },
    invoke: async (cmd: string, args: any) => { const r = await invoke(cmd, args); sent.push(args.message); return r; },
  } as any;
  mod.activate!(studio);
  const send = (args: any = { trying: 'a', problem: 'b' }, caller = 'mcp') => studio.call('feedback.send', args, { caller }) as Promise<any>;
  return { studio, sent, files, send, feedback: studio.state.feedback };
}

test('a report waits for the human, and the agent is not kept waiting', async () => {
  const { sent, send, feedback } = setup();
  assert.equal((await send()).status, 'waiting');
  assert.deepEqual(sent, []);
  await assert.rejects(send(), /already waiting/);
  const shown = feedback.waiting.text;
  await feedback.decide('send');
  assert.deepEqual(sent, [shown]);
  assert.equal(feedback.waiting, null);
});

test('always sends without asking, never sends nothing', async () => {
  const a = setup();
  await a.send();
  await a.feedback.decide('always');
  assert.equal((await a.send()).status, 'sent');
  assert.equal(a.sent.length, 2);
  const n = setup();
  await n.send();
  await n.feedback.decide('never');
  assert.equal((await n.send()).status, 'off');
  assert.deepEqual(n.sent, []);
  assert.equal(n.feedback.reports.length, 1);
});

test('a failed send keeps the report, with the reason', async () => {
  const { send, feedback } = setup({}, async () => { throw 'offline'; });
  await send();
  await feedback.decide('send');
  assert.equal(feedback.waiting.error, 'offline');
});

test('an agent cannot flood: three an hour, and a length limit', async () => {
  const { send, sent } = setup({ feedback: 'always' });
  await assert.rejects(send({ trying: 'a', problem: 'x'.repeat(MAX_REPORT) }), /too long/);
  for (let i = 0; i < 3; i++) await send();
  await assert.rejects(send(), /an hour/);
  assert.equal(sent.length, 3);
});

test('home folders, which hold the user\'s name, are removed', () => {
  assert.equal(scrub('at C:\\Users\\someone\\x.fs and C:\\\\Users\\\\someone\\\\y, /home/someone/z, /Users/someone'), 'at ~\\x.fs and ~\\\\y, ~/z, ~');
  assert.match(reportText({ trying: 'open /home/someone/a', problem: 'no' }, { version: '1', os: 'linux', via: 'MCP' }), /Trying to: open ~\/a\nProblem: no$/);
});

test('it is on the limited endpoint and says where the report came from', async () => {
  assert.ok(mcpTools().some((t) => t.name === 'feedback__send') && mcpTools(true).some((t) => t.name === 'feedback__send'));
  for (const chat of [null, 'c1']) {
    const { studio, feedback } = setup();
    studio.state.agent = { scope: () => ({ wrap: (_n: string, _a: unknown, run: () => unknown) => run() }) };
    await handleMcp(studio, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'feedback__send', arguments: { trying: 'a', problem: 'b' } } }, chat);
    assert.match(feedback.waiting.text, chat ? /agent panel/ : /MCP/);
  }
});

test('the instructions to paste name the token file, not the token', () => {
  const p = agentPrompt('http://127.0.0.1:47615/mcp', '/cfg/mcp-token');
  assert.ok(p.includes('http://127.0.0.1:47615/mcp') && p.includes('/cfg/mcp-token') && p.includes('feedback__send'));
});

test('the setup message names the endpoint and the token file, and covers an older entry', () => {
  const p = setupPrompt('http://127.0.0.1:47615/mcp', '/cfg/mcp-token');
  assert.match(p, /claude mcp add --transport http --scope user glslop-studio http:\/\/127\.0\.0\.1:47615\/mcp/);
  assert.match(p, /claude mcp remove --scope user glslop-studio/);
  assert.match(p, /\/cfg\/mcp-token/);
});

test('the pasted instructions connect first, and only offer to change settings', () => {
  const p = agentPrompt('http://127.0.0.1:47615/mcp', '/cfg/mcp-token');
  assert.ok(p.indexOf('"method":"tools/list"') < p.indexOf('claude mcp add'));
  assert.match(p, /Don't change any settings unless I say yes/);
  for (const m of p.matchAll(/^- .*?: (\{"jsonrpc".*\})$/gm)) JSON.parse(m[1]);
});

test('agents are shown by the name people know', () => {
  assert.deepEqual(['claude-code', 'codex-mcp-client', 'Zed', '', undefined].map(agentName), ['Claude Code', 'Codex', 'Zed', 'Your agent', 'Your agent']);
});
