import assert from 'node:assert/strict';
import test from 'node:test';
import { changedLines, errorLine, inline, readEvent, userMessage } from '../src/studio/claude';

test('stream events the panel shows', () => {
  assert.deepEqual(readEvent({ type: 'system', subtype: 'init' }), { type: 'ready' });
  assert.deepEqual(readEvent({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } } }), { type: 'text', text: 'hi' });
  assert.equal(readEvent({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta' } } }), null);
  assert.equal(readEvent({ type: 'something_new' }), null);
});

test('how a turn ended: done, stopped by the human, signed out, or failed', () => {
  assert.deepEqual(readEvent({ type: 'result', subtype: 'success', is_error: false, result: 'ok' }), { type: 'done', stopped: false, signedOut: false, error: null });
  assert.deepEqual(readEvent({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' }), { type: 'done', stopped: true, signedOut: false, error: null });
  assert.equal((readEvent({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }) as any).signedOut, true);
  assert.equal((readEvent({ type: 'result', is_error: true, result: 'limit reached' }) as any).error, 'limit reached');
});

test('a message carries the source only when the agent has not seen it, and never starts with "/"', () => {
  const v = { title: 'a.fs', errors: ['compile: line 2: x'], source: 'void main(){}' };
  assert.match(userMessage('/clear', v, true), /^\[studio\].*broken: compile: line 2: x[^]*void main[^]*\/clear$/);
  assert.doesNotMatch(userMessage('hi', v, false), /void main/);
  assert.match(userMessage('hi', { ...v, source: 'x'.repeat(50_000) }, true), /viewer__getSource/);
});

test('error lines, changed lines and inline code', () => {
  assert.equal(errorLine("compile: line 12: 'x' : undeclared"), 12);
  assert.equal(errorLine('no idea'), null);
  assert.deepEqual(changedLines('a\nb\nc', 'a\r\nX\r\nc'), [{ kind: '-', text: 'b' }, { kind: '+', text: 'X' }]);
  assert.deepEqual(changedLines('a\na', 'a\na\na'), [{ kind: '+', text: 'a' }]);
  assert.deepEqual(inline('use `sin(x)` **now**'), [{ kind: 'text', text: 'use ' }, { kind: 'code', text: 'sin(x)' }, { kind: 'text', text: ' ' }, { kind: 'bold', text: 'now' }]);
});
