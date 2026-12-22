// Boot order — every step is visible and overridable:
//  1. host (Tauri or browser), settings.json
//  2. window.studio = the Studio object (global on purpose: devtools, eval, mods)
//  3. core mods (src/core/*) — skip any via settings.disabledMods ["core:<name>"]
//  4. user mods (~/.glslop-studio/mods/*)
//  5. the shell UI (or studio.state.mountShell if a mod replaced it)
//  6. the agent bridge
import '@glslop/ui/brutal.css';
import './ui/app.css';
import { mount } from 'svelte';
import { Studio, type StudioMod } from './studio/api';
import { initHost } from './studio/host';
import { loadCoreMods, loadUserMods, registerModTools } from './studio/mods';
import { startBridge } from './studio/bridge';
import { runtimeConfig } from '@glslop/core/runtime';
import Shell from './ui/Shell.svelte';
import { applyMotion, resolveMotion } from './ui/motion';
import corpus from './core/corpus';
import gl from './core/gl';
import bench from './core/bench';
import advisor from './core/advisor';
import views from './core/views';
import thumbs from './core/thumbs';
import live from './core/live';
import account from './core/account';
import weight from './core/weight';
import agent from './core/agent.svelte';
import feedback from './core/feedback';

/** Core mods, in activation order. Exported on window.studio.coreMods for inspection/reload. */
const CORE: Record<string, StudioMod> = { corpus, gl, thumbs, live, bench, advisor, weight, account, views, feedback, agent };

async function boot() {
  const bootT0 = performance.now();
  const host = await initHost();
  document.documentElement.classList.add(`os-${host.boot.platform}`); // e.g. os-linux, for platform CSS
  const studio = new Studio();
  (window as any).studio = studio;
  (studio as any).coreMods = CORE;
  try { studio.settings = JSON.parse(await host.readText(host.paths.settings)); } catch { studio.settings = {}; }
  const motion = resolveMotion(studio.settings.motion, host.boot.platform, matchMedia('(prefers-reduced-motion: reduce)').matches);
  applyMotion(motion);
  runtimeConfig.posterBase = studio.settings.glslopBase ?? 'https://glslop.com';
  runtimeConfig.captureTranslated = true; // gpu.compile {translated} and the advisor read it

  // Errors nobody caught: show them instead of losing them in a console the user never opens.
  // The same message is shown at most once per 10 s, so a failing render loop can't flood the screen.
  const shown = new Map<string, number>();
  const report = (what: string, e: unknown) => {
    const msg = `${what}: ${String((e as Error)?.message ?? e).slice(0, 300)}`;
    console.error(what, e);
    if (performance.now() - (shown.get(msg) ?? -1e9) < 10_000) return;
    shown.set(msg, performance.now());
    (studio.state.errors ??= []).push({ at: new Date().toISOString(), msg });
    if (studio.state.errors.length > 50) studio.state.errors.shift();
    studio.toast(msg, 'error');
  };
  window.addEventListener('unhandledrejection', (e) => report('unhandled error', e.reason));
  window.addEventListener('error', (e) => { if (e.error || e.message) report('error', e.error ?? e.message); });

  registerModTools(studio, CORE);
  await loadCoreMods(studio, CORE);
  await loadUserMods(studio);
  studio.events.emit('studio:ready', studio);

  const target = document.getElementById('app')!;
  if (typeof studio.state.mountShell === 'function') studio.state.mountShell(target, studio);
  else mount(Shell, { target, props: { studio } });
  // The shell has drawn: let the splash leave (it keeps a short minimum so it doesn't flicker).
  requestAnimationFrame(() => (window as any).__splash?.done(motion));
  await startBridge(studio);
  studio.state.bootMs = Math.round(performance.now() - bootT0);
}

boot().catch((e) => {
  (window as any).__splash?.done('off');
  document.body.innerHTML = `<pre style="color:#ff3b1f;padding:12px;white-space:pre-wrap">studio failed to boot:\n${(e as Error).stack ?? e}</pre>`;
});
