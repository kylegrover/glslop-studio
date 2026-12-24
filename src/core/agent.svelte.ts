// Core mod: the agent panel. One conversation per shader, each run by the user's own Claude Code or
// Codex (src-tauri/src/agent.rs), which reaches the shader through the limited /mcp endpoint.
import type { Studio, StudioMod } from '../studio/api';
import { joinPath } from '../studio/host';
import { readEvent, userMessage, SYSTEM, type AgentEvent, type Item } from '../studio/claude';
import { CodexRpc, readCodex } from '../studio/codex';
import type { ChatScope, Content } from '../studio/mcp';
import { hash8 } from '../ui/edits';
import { svelteView } from './views';
import AgentPanel from '../ui/AgentPanel.svelte';

const IDLE_MS = 10 * 60_000;
const MAX_ITEMS = 200;

export type Engine = 'claude' | 'codex';
export const ENGINES: Record<Engine, string> = { claude: 'Claude Code', codex: 'Codex' };
export interface Status { found: boolean; loggedIn: boolean; plan?: string; method?: string; error?: string }
const why = (e: unknown) => String((e as Error)?.message ?? e);

const LABELS: Record<string, string> = {
  'viewer.getSource': 'read the source', 'viewer.state': 'checked the editor', 'viewer.undo': 'undid the last change',
  'viewer.setInputs': 'moved the controls', compile: 'test compile', parse: 'read the header', advise: 'checked compile cost',
  'weight.measure': 'measured compile time', 'corpus.search': 'searched glslop', 'corpus.get': 'read another shader', 'corpus.lineage': 'looked up forks',
  'feedback.send': 'wrote feedback about the studio',
};

export class Chat {
  items = $state<Item[]>([]);
  busy = $state(false);
  draft = $state('');
  title = $state('');
  readonly id: string;
  session = crypto.randomUUID() as string;
  engine: Engine = 'claude';
  /** Codex only: the connection to this conversation's process, and the turn it's on. */
  rpc: CodexRpc | null = null;
  turn: string | null = null;
  /** The engine has this session on disk, so it can be resumed. */
  started = false;
  run: string | null = null;
  ready = false;
  newBlock = true;
  pending: string | null = null;
  /** The source as the agent last saw it. */
  seen: string | null = null;
  timer: ReturnType<typeof setTimeout> | undefined;
  constructor(readonly key: string) { this.id = hash8(key) + hash8(`${key}#`); }
}

async function shrink(src: CanvasImageSource, w: number, h: number, max: number): Promise<string> {
  const k = Math.min(1, max / Math.max(w, h, 1));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}
const thumb = (v: any) => (v?.canvas ? shrink(v.canvas, v.canvas.width, v.canvas.height, 200).catch(() => null) : Promise.resolve(null));
// Two frames, so the new program has drawn; a hidden window has no frames, hence the timer.
const drawn = () => new Promise<void>((r) => { setTimeout(r, 150); requestAnimationFrame(() => requestAnimationFrame(() => r())); });

export class Agent {
  engine = $state<Engine>('claude');
  status = $state<Status | null>(null);
  codexModels = $state<{ id: string; name: string }[]>([]);
  private checks = new Map<Engine, Promise<Status>>();
  /** A Codex process for the account and the model list, not for a conversation. */
  private control: { run: string; rpc: CodexRpc } | null = null;
  private onLogin: ((r: { success: boolean; error?: string | null }) => void) | null = null;
  chat = $state.raw<Chat | null>(null);
  /** The open shader is a glslop.com page and this conversation has a newer version of it. */
  canContinue = $state(false);
  private chats = new Map<string, Chat>();
  private switching: ReturnType<typeof setTimeout> | undefined;

  constructor(private studio: Studio) { if (studio.settings.agentPanel?.engine === 'codex') this.engine = 'codex'; }

  private invoke(cmd: string, args?: Record<string, unknown>): Promise<any> {
    return this.studio.host.invoke ? this.studio.host.invoke(cmd, args) : Promise.reject(new Error('the agent needs the desktop app'));
  }
  private file(c: Chat) { return joinPath(this.studio.host.paths.config, 'agent', 'chats', `${c.id}.json`); }

  async check() {
    const engine = this.engine;
    let p = this.checks.get(engine);
    if (!p) { p = this.look(engine).finally(() => this.checks.delete(engine)); this.checks.set(engine, p); }
    const status = await p;
    if (engine === this.engine) this.status = status;
    return status;
  }
  private async look(engine: Engine): Promise<Status> {
    const s: Status = await this.invoke('agent_status', { engine }).catch(() => ({ found: false, loggedIn: false }));
    if (engine === 'claude' || !s.found) return s;
    try {
      const rpc = await this.openControl();
      const r = await rpc.request('account/read');
      const loggedIn = !!r.account || r.requiresOpenaiAuth === false;
      if (loggedIn && !this.codexModels.length) {
        const list = await rpc.request('model/list').catch(() => null);
        this.codexModels = (list?.data ?? []).filter((m: any) => !m.hidden && m.inputModalities?.includes('image')).map((m: any) => ({ id: m.model, name: m.displayName || m.model }));
      }
      return { found: true, loggedIn, plan: r.account?.planType };
    } catch (e) { return { found: true, loggedIn: false, error: why(e) }; }
    finally { if (!this.onLogin) this.closeControl(); }
  }

  // ---- Codex: the account

  private rpc(run: string, onNote: (m: any) => void) { return new CodexRpc((message) => this.invoke('agent_send', { run, message }), onNote); }
  private async openControl(): Promise<CodexRpc> {
    if (this.control) return this.control.rpc;
    const run = crypto.randomUUID();
    const rpc = this.rpc(run, (m) => { if (m.method === 'account/login/completed') this.onLogin?.(m.params); });
    this.control = { run, rpc };
    try { await this.invoke('agent_start_codex', { run, chat: null }); await rpc.hello(this.studio.version); }
    catch (e) { this.closeControl(); throw e; }
    return rpc;
  }
  private closeControl() {
    const c = this.control;
    this.control = null;
    if (c) { c.rpc.close(); this.invoke('agent_stop', { run: c.run }).catch(() => {}); }
  }
  /** Sign in with ChatGPT in the browser. Codex handles it and keeps the login. Returns an error, or null;
   *  a second call replaces the first. */
  async signInCodex(): Promise<string | null> {
    this.cancelSignIn();
    await this.checks.get('codex');
    let mine: typeof this.onLogin = null;
    const result = new Promise<{ success: boolean; error?: string | null }>((r) => (mine = this.onLogin = r));
    try {
      const { authUrl } = await (await this.openControl()).request('account/login/start', { type: 'chatgpt' });
      if (!/^https:\/\//.test(authUrl)) throw new Error('unexpected sign-in address');
      await this.studio.host.open(authUrl);
      const r = await result;
      return r.success ? null : r.error ?? null;
    } catch (e) { return why(e); }
    finally { if (this.onLogin === mine) { this.onLogin = null; this.closeControl(); await this.check(); } }
  }
  cancelSignIn() {
    const waiting = this.onLogin;
    this.onLogin = null;
    if (waiting) { this.closeControl(); waiting({ success: false }); }
  }
  async signOutCodex() {
    this.cancelSignIn();
    try { await (await this.openControl()).request('account/logout'); } finally { this.closeControl(); }
    for (const c of this.chats.values()) if (c.engine === 'codex' && !c.busy) this.end(c);
    this.codexModels = [];
    await this.check();
  }

  // ---- which conversation is showing

  /** Follow the open shader. Delayed: a view change closes one stage before the next one opens. */
  follow() {
    clearTimeout(this.switching);
    this.switching = setTimeout(() => void this.show(), 120);
  }
  private async show() {
    const v = this.studio.state.viewer;
    const key: string | null = v?.docKey ?? null;
    if (key !== (this.chat?.key ?? null)) {
      const old = this.chat;
      this.chat = key ? await this.load(key) : null;
      if (old && !old.busy) this.end(old);
    }
    if (this.chat && v) this.chat.title = v.title;
    this.updateContinue();
  }
  private async load(key: string): Promise<Chat> {
    const known = this.chats.get(key);
    if (known) return known;
    const c = new Chat(key);
    this.chats.set(key, c);
    try {
      const s = JSON.parse(await this.studio.host.readText(this.file(c)));
      if (s.key === key && Array.isArray(s.items)) { c.items = s.items; c.session = s.session; c.started = !!s.started; if (s.engine === 'codex') c.engine = 'codex'; }
    } catch { /* a new conversation */ }
    return c;
  }
  private save(c: Chat) {
    const data = { version: 1, key: c.key, title: c.title, engine: c.engine, session: c.session, started: c.started, items: c.items.slice(-MAX_ITEMS) };
    this.studio.host.writeText(this.file(c), JSON.stringify(data)).catch((e) => console.error('[agent] save', e));
  }

  // ---- talking

  async send(text: string) {
    const c = this.chat, v = this.studio.state.viewer;
    if (!c || !v || c.busy || !text.trim()) return;
    c.busy = true;
    if (c.engine !== this.engine) {
      if (c.items.length) c.items.push({ kind: 'note', text: `${ENGINES[this.engine]} takes over here. It can't see the messages above.` });
      this.forget(c);
      c.engine = this.engine;
    }
    const q = c.items.findLast((i) => i.kind === 'question');
    if (q?.kind === 'question' && q.answer === undefined) q.answer = text;
    c.items.push({ kind: 'user', text });
    try {
      // What the human typed so far is part of the question, so the agent may work on it (undo brings
      // it back). Anything they type from here on is protected again.
      await v.handOver();
      const message = userMessage(text, v, v.source !== c.seen);
      c.seen = v.source;
      await this.deliver(c, message);
    } catch (e) { if (c.busy) this.finish(c, why(e)); } // not busy: it was stopped, or its exit was reported
    this.save(c);
  }

  private async deliver(c: Chat, message: string) {
    clearTimeout(c.timer);
    c.pending = message;
    c.newBlock = true;
    if (c.engine === 'codex') return this.deliverCodex(c, message);
    if (!c.run) {
      c.run = crypto.randomUUID();
      c.ready = false;
      try {
        await this.invoke('agent_start', { start: { run: c.run, chat: c.id, session: c.session, resume: c.started, model: this.studio.settings.agentPanel?.model || null, system: SYSTEM } });
      } catch (e) { c.run = null; throw e; }
    }
    await this.invoke('agent_send', { run: c.run, message: { type: 'user', message: { role: 'user', content: [{ type: 'text', text: message }] } } });
  }

  private async deliverCodex(c: Chat, message: string) {
    c.turn = null;
    if (!c.run || !c.rpc) {
      const run = (c.run = crypto.randomUUID());
      const rpc = (c.rpc = this.rpc(run, (m) => this.onAgent(c, readCodex(m))));
      c.ready = false;
      try {
        const options = { ...(await this.invoke('agent_start_codex', { run, chat: c.id })), baseInstructions: SYSTEM, model: this.studio.settings.agentPanel?.codexModel || null };
        await rpc.hello(this.studio.version);
        if (c.started) {
          try { await rpc.request('thread/resume', { ...options, threadId: c.session, excludeTurns: true }); }
          catch (e) { if (!/no rollout found/i.test(why(e))) throw e; message = this.lost(c); }
        }
        if (!c.started) {
          c.session = (await rpc.request('thread/start', options)).thread.id;
          c.started = true;
        }
      } catch (e) { if (c.run === run) this.end(c); throw e; }
    }
    c.turn = (await c.rpc.request('turn/start', { threadId: c.session, input: [{ type: 'text', text: message, text_elements: [] }] })).turn.id;
  }
  /** The engine cleaned up the old session. Start over: the last message again, with the current source. */
  private lost(c: Chat): string {
    c.session = crypto.randomUUID(); c.started = false;
    c.items.splice(-1, 0, { kind: 'note', text: `${ENGINES[c.engine]} no longer has this conversation, so it can't remember the messages above.` });
    const said = c.items[c.items.length - 1], v = this.studio.state.viewer;
    if (v?.docKey !== c.key) throw new Error('The shader was closed. Open it and send that again.');
    return userMessage(said.kind === 'user' ? said.text : '', v, true);
  }

  stop() {
    const c = this.chat;
    if (!c?.busy || !c.run) return;
    const run = c.run;
    if (c.rpc) { if (c.turn) c.rpc.request('turn/interrupt', { threadId: c.session, turnId: c.turn }).catch(() => {}); }
    else this.invoke('agent_send', { run, message: { type: 'control_request', request_id: crypto.randomUUID(), request: { subtype: 'interrupt' } } }).catch(() => {});
    setTimeout(() => { if (c.busy && c.run === run) { this.end(c); c.items.push({ kind: 'note', text: 'stopped' }); this.finish(c); } }, 4000);
  }

  private finish(c: Chat, error?: string | null) {
    if (error) c.items.push({ kind: 'error', text: error });
    c.busy = false;
    c.pending = null;
    this.save(c);
    this.updateContinue();
    clearTimeout(c.timer);
    if (c !== this.chat) this.end(c);
    else c.timer = setTimeout(() => { if (!c.busy) this.end(c); }, IDLE_MS);
  }
  /** Close the process. The conversation continues from its saved session next time. */
  private end(c: Chat) {
    clearTimeout(c.timer);
    const run = c.run;
    c.run = null;
    c.rpc?.close();
    c.rpc = null;
    if (run) this.invoke('agent_stop', { run }).catch(() => {});
  }
  /** Close it and start a new session next time. */
  private forget(c: Chat) { this.end(c); c.session = crypto.randomUUID(); c.started = false; c.seen = null; }
  endAll() {
    this.cancelSignIn();
    this.closeControl();
    for (const c of this.chats.values()) {
      const was = c.busy;
      this.end(c);
      if (was) this.finish(c, 'The agent was disconnected.');
    }
  }

  clear() {
    const c = this.chat;
    if (!c || c.busy) return;
    this.forget(c);
    c.items = [];
    this.save(c);
    this.updateContinue();
  }
  async setModel(engine: Engine, model: string) {
    const c = this.chat;
    this.studio.settings.agentPanel = { ...this.studio.settings.agentPanel, engine, [engine === 'codex' ? 'codexModel' : 'model']: model };
    if (engine !== this.engine) { this.cancelSignIn(); this.engine = engine; this.status = null; void this.check(); }
    if (c && !c.busy) this.end(c);
    await this.studio.saveSettings();
  }

  onEvent({ run, event }: { run: string; event: any }) {
    if (this.control?.run === run) return this.control.rpc.handle(event);
    const c = [...this.chats.values()].find((x) => x.run === run);
    if (c?.rpc) c.rpc.handle(event);
    else if (c) this.onAgent(c, readEvent(event));
  }
  private onAgent(c: Chat, e: AgentEvent | null) {
    if (!e) return;
    if (e.type === 'ready') { c.ready = true; c.started = true; }
    else if (e.type === 'block') c.newBlock = true;
    else if (e.type === 'text') {
      const last = c.items[c.items.length - 1];
      if (!c.newBlock && last?.kind === 'agent') last.text += e.text;
      else if (e.text.trim()) { c.items.push({ kind: 'agent', text: e.text.trimStart() }); c.newBlock = false; }
    } else if (e.signedOut) { this.end(c); this.finish(c); c.items.push({ kind: 'note', text: `${ENGINES[c.engine]} is signed out. Sign in, then send that again.` }); void this.check(); }
    // Failing before it was ready means the session couldn't be opened: onExit has the reason.
    else if (c.ready) { if (e.stopped) c.items.push({ kind: 'note', text: 'stopped' }); this.finish(c, e.error); }
  }

  async onExit({ run, error }: { run: string; error: string }) {
    if (this.control?.run === run) {
      const { rpc } = this.control;
      this.control = null;
      rpc.close(`Codex stopped: ${error.split('\n').pop() || 'no reason given'}`);
      this.onLogin?.({ success: false, error: 'Codex stopped before the sign-in finished.' });
      return;
    }
    const c = [...this.chats.values()].find((x) => x.run === run);
    if (!c) return;
    const rpc = c.rpc;
    c.run = null; c.rpc = null;
    if (rpc) {
      if (c.busy) this.finish(c, `Codex stopped unexpectedly. Send your message again to continue. ${error.split('\n').pop() ?? ''}`.trim());
      rpc.close();
      return;
    }
    if (!c.busy) return;
    const v = this.studio.state.viewer;
    if (c.started && c.pending && /No conversation found/i.test(error) && v?.docKey === c.key) {
      try { await this.deliver(c, this.lost(c)); return; } catch (e) { error = why(e); }
    }
    this.finish(c, error || 'Claude Code stopped unexpectedly. Send your message again to continue.');
  }

  // ---- what the agent does to the shader (called by src/studio/mcp.ts for this conversation's calls)

  scope(id: string): ChatScope | undefined {
    const c = [...this.chats.values()].find((x) => x.id === id);
    return c && { wrap: (name, args, run) => this.wrap(c, name, args, run) };
  }
  private async wrap(c: Chat, name: string, args: any, run: () => Promise<Content[]>): Promise<Content[]> {
    const { state } = this.studio;
    const usesStage = name.startsWith('viewer.') || (['render', 'compile', 'parse', 'advise', 'weight.measure'].includes(name) && args.isf === undefined && args.id === undefined);
    if (!c.busy) throw new Error('the human stopped this turn');
    if (usesStage && state.viewer?.docKey !== c.key) throw new Error(`the human has switched to another shader, so ${JSON.stringify(c.title)} can't be seen or changed now. Stop here and tell them.`);
    if (name === 'ask_user') {
      c.items.push({ kind: 'question', text: args.question, options: args.options });
      return run();
    }
    if (name === 'viewer.setSource') {
      const from = await thumb(state.viewer); // before a fork opens: its stage starts out black
      // A glslop.com shader's page doesn't keep edits. Work on a fork, which is autosaved.
      if (state.activeView === 'shader' && !state.viewer.unreadEdits) await this.openFork(state.viewer.id, state.viewer.source);
      const v = state.viewer, before = v.source;
      const out = await run();
      const r = JSON.parse((out[0] as { text: string }).text);
      if (r.ok) await drawn();
      c.seen = args.isf;
      c.items.push({ kind: 'change', before, after: args.isf, ok: r.ok, errors: r.errors ?? [], ms: r.compileMs ?? null, thumbs: [from, r.ok ? await thumb(v) : null] });
      return out;
    }
    const out = await run();
    if (name === 'viewer.getSource' || name === 'viewer.undo') c.seen = state.viewer?.source ?? null;
    const image = out.find((x) => x.type === 'image');
    if (image?.type === 'image') {
      const img = new Image();
      img.src = `data:${image.mimeType};base64,${image.data}`;
      await img.decode().catch(() => {});
      c.items.push({ kind: 'picture', src: await shrink(img, img.naturalWidth, img.naturalHeight, 400), text: name === 'render' ? `rendered at ${args.time ?? 0.8} s` : 'looked at the stage' });
    } else {
      const last = c.items[c.items.length - 1], label = LABELS[name] ?? name;
      if (last?.kind === 'tool') { if (!last.text.endsWith(label)) last.text += ` · ${label}`; }
      else c.items.push({ kind: 'tool', text: label });
    }
    return out;
  }

  private openFork(id: string, isf: string) {
    const title = `${this.studio.state.shader?.(id)?.title ?? id} (fork)`;
    return this.studio.call('viewer.open', { isf, title, forkOf: id }, { caller: 'ui' });
  }
  private lastGood() {
    const i = this.chat?.items.findLast((x) => x.kind === 'change' && x.ok);
    return i?.kind === 'change' ? i.after : null;
  }
  private updateContinue() {
    const { viewer: v, activeView } = this.studio.state;
    const last = this.lastGood();
    this.canContinue = !!last && activeView === 'shader' && !!v && !v.humanWork && v.source !== last;
  }
  /** Open the version this conversation ended with. */
  async continueVersion() {
    const v = this.studio.state.viewer, last = this.lastGood();
    if (v?.id && last) await this.openFork(v.id, last);
  }
  /** Put a version from a card in the editor. The editor's own undo can take it back. */
  async restore(source: string) {
    const v = this.studio.state.viewer;
    if (v && v.docKey === this.chat?.key) await v.setSource(source, undefined, 'you');
  }
}

const mod: StudioMod = {
  description: 'The agent panel: a conversation per shader, run by your own Claude Code or Codex.',
  activate(studio: Studio) {
    const agent = new Agent(studio);
    studio.state.agent = agent;
    // The shell shows this view as a panel beside the others, not as a page.
    studio.views.add({ id: 'agent', title: 'agent', hidden: true, mount: svelteView(AgentPanel) });
    studio.commands.add({ id: 'agent.toggle', title: 'Agent panel', key: 'Ctrl+J', run: (s) => s.events.emit('agent:toggle') });
    const offs = [studio.events.on('viewer:changed', () => agent.follow()), studio.events.on('mcp:reset', () => agent.endAll())];
    let gone = false;
    const listen = (name: string, fn: (p: any) => void) => studio.host.listen?.(name, fn).then((off) => { if (gone) off(); else offs.push(off); });
    listen('agent:event', (p) => agent.onEvent(p));
    listen('agent:exit', (p) => void agent.onExit(p));
    agent.follow();
    return () => { gone = true; agent.endAll(); offs.forEach((o) => o()); delete studio.state.agent; };
  },
};
export default mod;
