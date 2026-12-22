// What the agent panel needs from `codex app-server`: JSON-RPC over lines, and its notifications as the
// same events Claude Code's output gives (see claude.ts). Pure, so it can be unit-tested.
import type { AgentEvent } from './claude';

export class CodexRpc {
  private next = 0;
  private waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private closed: string | null = null;
  constructor(private send: (message: unknown) => Promise<unknown>, private onNote: (message: any) => void) {}

  request(method: string, params: unknown = {}, ms = 60_000): Promise<any> {
    if (this.closed) return Promise.reject(new Error(this.closed));
    const id = ++this.next;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => this.settle(id, new Error(`Codex didn't answer (${method})`)), ms);
      this.waiting.set(id, { ok, fail, timer });
      this.send({ id, method, params }).catch((e) => this.settle(id, e instanceof Error ? e : new Error(String(e))));
    });
  }
  async hello(version: string) {
    await this.request('initialize', { clientInfo: { name: 'glslop_studio', title: 'glslop studio', version } });
    await this.send({ method: 'initialized' });
  }
  /** One line from Codex: an answer, a question to us, or a notification. */
  handle(m: any) {
    if (m?.id !== undefined && m.method) {
      // Approvals and prompts. The panel's setup never needs one, so the answer is always no.
      this.send({ id: m.id, error: { code: -32601, message: 'not supported by glslop studio' } }).catch(() => {});
    } else if (m?.id !== undefined) this.settle(m.id, m.error ? new Error(String(m.error.message ?? JSON.stringify(m.error))) : null, m.result);
    else if (m?.method) this.onNote(m);
  }
  close(reason = 'Codex was stopped') {
    this.closed = reason;
    for (const id of [...this.waiting.keys()]) this.settle(id, new Error(reason));
  }
  private settle(id: number, error: Error | null, result?: unknown) {
    const w = this.waiting.get(id);
    if (!w) return;
    this.waiting.delete(id);
    clearTimeout(w.timer);
    if (error) w.fail(error); else w.ok(result);
  }
}

export function readCodex(m: any): AgentEvent | null {
  const p = m?.params;
  switch (m?.method) {
    case 'turn/started': return { type: 'ready' };
    case 'item/started': return p?.item?.type === 'agentMessage' ? { type: 'block' } : null;
    case 'item/agentMessage/delta': return { type: 'text', text: p?.delta ?? '' };
    case 'turn/completed': {
      const { status, error } = p?.turn ?? {};
      const text = status === 'failed' ? String(error?.message ?? 'something went wrong') : null;
      return { type: 'done', stopped: status === 'interrupted', signedOut: error?.codexErrorInfo === 'unauthorized', error: text };
    }
    default: return null;
  }
}
