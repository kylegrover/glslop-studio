// Core mod: feedback about the studio, written by agents while they use it.
//
// An agent calls feedback.send. Unless the human chose "always send", the report waits in a card with
// its exact text and goes nowhere until they click (src/ui/FeedbackCard.svelte). The agent isn't kept
// waiting. Reports go to glslop.com's contact form without an account; Rust sends them (feedback_send).
// Every report and what happened to it stays in ~/.glslop-studio/feedback.json, shown in Settings.
import type { Studio, StudioMod } from '../studio/api';
import { joinPath } from '../studio/host';
import { feedbackHint } from '../studio/connect';

export type FeedbackMode = 'ask' | 'always' | 'never';
export interface Report { id: string; at: string; text: string; status: 'waiting' | 'sent' | 'discarded' | 'failed'; error?: string }

/** The contact form passes on 1500 characters. */
export const MAX_REPORT = 1500;
const KEEP = 50;
const PER_HOUR = 3;

const VIA: Record<string, string> = { bridge: 'full bridge', mcp: 'MCP', panel: 'agent panel' };

/** Home folders contain the user's name. */
export const scrub = (s: string) => s.replace(/(?:[A-Za-z]:[\\/]+Users|\/Users|\/home)[\\/]+[^\\/\s"'`]+/gi, '~');

/** The report exactly as it is shown and sent. */
export function reportText(args: Record<string, any>, about: { version: string; os: string; via: string }): string {
  const parts = [
    `glslop studio feedback, written by an agent (v${about.version}, ${about.os}, ${about.via})`,
    `Trying to: ${args.trying}`,
    `Problem: ${args.problem}`,
    args.suggestion && `Would help: ${args.suggestion}`,
    args.tool && `Tool: ${args.tool}`,
    args.error && `Error: ${args.error}`,
  ];
  return scrub(parts.filter(Boolean).join('\n'));
}

export class Feedback {
  reports: Report[] = [];
  private loaded: Promise<void>;
  private file: string;
  private sending = false;

  constructor(private studio: Studio) {
    this.file = joinPath(studio.host.paths.config, 'feedback.json');
    this.loaded = studio.host.readText(this.file)
      .then((s) => { const r = JSON.parse(s); if (Array.isArray(r)) this.reports = r; })
      .catch(() => {})
      .then(() => this.changed());
  }

  get mode(): FeedbackMode { const m = this.studio.settings.feedback; return m === 'always' || m === 'never' ? m : 'ask'; }
  get waiting(): Report | null { return this.reports.find((r) => r.status === 'waiting') ?? null; }

  async setMode(mode: FeedbackMode) {
    this.studio.settings.feedback = mode;
    await this.studio.saveSettings();
    this.changed();
  }

  async submit(args: Record<string, any>, caller: string): Promise<{ status: string; note: string }> {
    await this.loaded;
    const { host, version } = this.studio;
    if (host.kind !== 'tauri') throw new Error('feedback needs the desktop app');
    if (this.mode === 'never') return { status: 'off', note: 'The human has turned feedback off. Nothing was sent; don\'t try again.' };
    if (this.waiting) throw new Error('a report is already waiting for the human. Don\'t send another one now.');
    const hourAgo = Date.now() - 3_600_000;
    if (this.reports.filter((r) => Date.parse(r.at) > hourAgo).length >= PER_HOUR) throw new Error(`no more than ${PER_HOUR} reports an hour. Tell the human instead if it matters.`);
    const text = reportText(args, { version, os: host.boot.platform, via: VIA[caller] ?? caller });
    if (text.length > MAX_REPORT) throw new Error(`too long: ${text.length} characters, and the limit is ${MAX_REPORT}. Shorten it.`);
    const report: Report = { id: crypto.randomUUID(), at: new Date().toISOString(), text, status: 'waiting' };
    if (this.mode === 'ask') {
      this.add(report);
      return { status: 'waiting', note: 'The human sees the report and decides whether to send it. Carry on; there is nothing to wait for.' };
    }
    try { await this.post(text); report.status = 'sent'; }
    catch (e) { report.status = 'failed'; report.error = msg(e); }
    this.add(report);
    if (report.status === 'failed') throw new Error(`the report couldn't be sent: ${report.error}`);
    this.studio.toast('your agent sent feedback about the studio (see Settings)');
    return { status: 'sent', note: 'Sent. Thank you.' };
  }

  /** The human's answer to the waiting report. A failed send leaves it waiting, with the reason. */
  async decide(answer: 'send' | 'always' | 'discard' | 'never') {
    const r = this.waiting;
    if (!r || this.sending) return;
    if (answer === 'send' || answer === 'always') {
      this.sending = true;
      try { await this.post(r.text); r.status = 'sent'; delete r.error; }
      catch (e) { r.error = msg(e); }
      finally { this.sending = false; }
    } else r.status = 'discarded';
    this.save();
    if (answer === 'always' || answer === 'never') await this.setMode(answer);
    if (r.status === 'sent') this.studio.toast('feedback sent, thank you');
  }

  private async post(message: string) {
    const base = (this.studio.settings.glslopBase as string) || 'https://glslop.com';
    await this.studio.host.invoke!('feedback_send', { base, message });
  }
  private add(r: Report) { this.reports = [r, ...this.reports].slice(0, KEEP); this.save(); }
  private save() {
    this.studio.host.writeText(this.file, JSON.stringify(this.reports, null, 1)).catch((e) => console.error('[feedback] save', e));
    this.changed();
  }
  private changed() { this.studio.events.emit('feedback:changed'); }
}
const msg = (e: unknown) => String((e as Error)?.message ?? e);

const mod: StudioMod = {
  description: 'Lets agents report problems with the studio to its developers. You approve each report, or turn it off.',
  activate(studio: Studio) {
    const feedback = new Feedback(studio);
    studio.state.feedback = feedback;
    const str = (description: string) => ({ type: 'string', description });
    studio.tools.add({
      name: 'feedback.send',
      description: `Report a problem with the studio or its tools to the developers. The human sees the text and decides whether it goes out, unless they chose to always send. ${feedbackHint('this tool')}`,
      input: {
        type: 'object',
        properties: {
          trying: str('what you were trying to do'),
          problem: str('what got in the way: what you called, what you expected, what happened'),
          suggestion: str('what would have helped'),
          tool: str('the tool it is about'),
          error: str('the error text, if any'),
        },
        required: ['trying', 'problem'],
      },
      run: (args: any, ctx) => feedback.submit(args, ctx.caller),
    });
    return () => { delete studio.state.feedback; studio.events.emit('feedback:changed'); };
  },
};
export default mod;
