import assert from 'node:assert/strict';
import test from 'node:test';
import { CodexRpc, readCodex } from '../src/studio/codex';

function setup() {
  const sent: any[] = [], notes: any[] = [];
  const rpc = new CodexRpc(async (m) => { sent.push(m); }, (m) => notes.push(m));
  return { rpc, sent, notes };
}

test('answers reach the request they belong to, in any order', async () => {
  const { rpc, sent } = setup();
  const a = rpc.request('a'), b = rpc.request('b');
  rpc.handle({ id: sent[1].id, result: 'B' });
  rpc.handle({ id: sent[0].id, error: { code: 1, message: 'no rollout found' } });
  assert.equal(await b, 'B');
  await assert.rejects(a, /no rollout found/);
});

test('anything Codex asks for is refused', () => {
  const { rpc, sent, notes } = setup();
  rpc.handle({ id: 7, method: 'item/commandExecution/requestApproval', params: {} });
  assert.equal(sent[0].id, 7);
  assert.ok(sent[0].error && !('result' in sent[0]));
  assert.deepEqual(notes, []);
});

test('closing ends open requests and refuses new ones', async () => {
  const { rpc } = setup();
  const a = rpc.request('a');
  rpc.close('gone');
  await assert.rejects(a, /gone/);
  await assert.rejects(rpc.request('b'), /gone/);
});

test('notifications become the panel\'s events', () => {
  assert.deepEqual(readCodex({ method: 'item/started', params: { item: { type: 'agentMessage' } } }), { type: 'block' });
  assert.equal(readCodex({ method: 'item/started', params: { item: { type: 'reasoning' } } }), null);
  assert.deepEqual(readCodex({ method: 'item/agentMessage/delta', params: { delta: 'hi' } }), { type: 'text', text: 'hi' });
  const done = (turn: unknown) => readCodex({ method: 'turn/completed', params: { turn } });
  assert.deepEqual(done({ status: 'completed', error: null }), { type: 'done', stopped: false, signedOut: false, error: null });
  assert.deepEqual(done({ status: 'interrupted', error: null }), { type: 'done', stopped: true, signedOut: false, error: null });
  assert.deepEqual(done({ status: 'failed', error: { message: 'x', codexErrorInfo: 'unauthorized' } }), { type: 'done', stopped: false, signedOut: true, error: 'x' });
});
