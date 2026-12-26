// Integration checks against a real, hidden copy of the app, driven over its agent bridge.
//
//   npx tauri build --no-bundle
//   npm run test:app             [-- path/to/glslop-studio.exe]
//
// Each run gets a fresh home folder (GLSLOP_STUDIO_HOME) with its own settings and its own keychain
// entry, so it never sees or touches the real app's files or glslop sign-in. GLSLOP_STUDIO_HIDDEN=1
// keeps the window off screen. The only network call is the update check (no account involved).
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const win = process.platform === 'win32';
const exe = resolve(process.argv[2] ?? `src-tauri/target/release/glslop-studio${win ? '.exe' : ''}`);
if (!existsSync(exe)) { console.error(`no app binary at ${exe}; build it first (npx tauri build --no-bundle)`); process.exit(2); }

const HOME = mkdtempSync(join(tmpdir(), 'glslop-studio-test-'));
writeFileSync(join(HOME, 'settings.json'), JSON.stringify({ autoSync: false, autoUpdate: false, dailyCount: false, browserProbe: win }));
const start = () => spawn(exe, [], { env: { ...process.env, GLSLOP_STUDIO_HOME: HOME, GLSLOP_STUDIO_HIDDEN: '1', GLSLOP_STUDIO_CLAUDE: join(HOME, 'no-claude-here'), GLSLOP_STUDIO_CODEX: join(HOME, 'no-codex-here') }, stdio: 'ignore' });
let app = start();
const stop = () => {
  if (win) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
  else app.kill('SIGKILL');
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bridge = () => JSON.parse(readFileSync(join(HOME, 'bridge.json'), 'utf8'));
async function call(tool, args = {}) {
  const { url, token } = bridge();
  const r = await fetch(`${url}/tools/${encodeURIComponent(tool)}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(args), signal: AbortSignal.timeout(180_000),
  });
  return r.json();
}
const ev = async (code) => { const j = await call('mods.eval', { code }); if (j.error) throw new Error(j.error); return j.result; };
const tryInvoke = (cmd, args = {}) => ev(`try { return { ok: true, value: await studio.host.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}) } } catch (e) { return { ok: false, error: String(e) } }`);
const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(100); } return false; };

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + String(detail).slice(0, 160) : ''}`); };
const section = (s) => console.log(`\n# ${s}`);

const V1 = '/*{ "INPUTS": [] }*/\nvoid main(){ gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); }\n';
const V2 = '/*{ "INPUTS": [] }*/\nvoid main(){ gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0); }\n';
const V3 = '/*{ "INPUTS": [] }*/\nvoid main(){ gl_FragColor = vec4(0.0, 0.0, 1.0, 1.0); }\n';
const BROKEN = '/*{ "INPUTS": [] }*/\nvoid main(){ gl_FragColor = vec4(nope); }\n';
const typeInEditor = (suffix) => ev(`const ta = document.querySelector('.pane-editor textarea'); ta.value = ta.value + ${JSON.stringify(suffix)}; ta.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => setTimeout(r, 50)); return ta.value.length;`);
const source = async () => (await call('viewer.getSource')).result?.isf;
const autosaves = () => { const d = join(HOME, 'workspace', 'autosave'); return existsSync(d) ? readdirSync(d) : []; };
const banner = () => ev(`return document.querySelector('.recover')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null`);

try {
  if (!(await until(() => existsSync(join(HOME, 'bridge.json')), 60_000))) throw new Error('the app never wrote bridge.json');
  const list = await (await fetch(bridge().url + '/tools', { headers: { authorization: `Bearer ${bridge().token}` } })).json();
  console.log(`studio ${list.studio}, ${list.tools.length} tools, home ${HOME}`);

  // ------------------------------------------------------------------------------------------------
  section('opening documents');
  let r = (await call('viewer.open', { isf: V1, title: 'guardtest' })).result;
  check('viewer.open reports the newly loaded shader', r?.loaded === true && r?.title === 'guardtest.fs', JSON.stringify(r));
  let st = (await call('viewer.state')).result;
  check('fresh editor: not dirty, nothing to undo', st.dirty === false && st.undoDepth === 0, JSON.stringify(st));
  r = await call('viewer.open', { path: join(HOME, 'does-not-exist.fs') });
  check('opening a missing file is an error, not a stale success', /no such file/.test(r.error ?? ''), r.error ?? JSON.stringify(r));
  st = (await call('viewer.state')).result;
  check('...and the editor that was showing is still there', st.title === 'guardtest.fs', st.title);
  r = await call('viewer.open', { id: 'zzzzzzzz' });
  check('opening an unknown shader id is an error', /no shader with id/.test(r.error ?? ''), r.error ?? JSON.stringify(r));
  await call('ui.openView', { id: 'settings' });
  await sleep(300);
  st = (await call('viewer.state')).result;
  check('a closed editor no longer answers viewer calls', st.open === false && (await source()) === null, JSON.stringify(st));
  const backBtn = await ev(`return !!document.querySelector('nav.main button[title^="back"]')`);
  check('after moving between views, the header shows the ← back button', backBtn === true);
  const nav = await ev(`return [...document.querySelectorAll('nav.main button')].map(b => b.textContent.trim())`);
  check('bench is not in the header nav', !nav.includes('bench'), JSON.stringify(nav));
  await call('ui.openView', { id: 'settings' }); await sleep(300);
  const opened = await ev(`const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'compile bench'); if (!b) return 'no button'; b.click(); await new Promise(r => setTimeout(r, 400)); return studio.state.activeView`);
  check('Settings → "compile bench" opens the bench', opened === 'bench', opened);

  // ------------------------------------------------------------------------------------------------
  await call('viewer.open', { isf: V1, title: 'guardtest' });
  r = await call('viewer.setSource', { source: V2 });
  check('wrong arguments get a plain error naming what the tool takes', /isf is required.*it takes: isf/.test(r.error ?? ''), r.error ?? JSON.stringify(r));
  st = (await call('viewer.state')).result;
  check('...and leave the editor working', st.title === 'guardtest.fs' && typeof st.sourceBytes === 'number', JSON.stringify(st));

  section('agent edits next to a human');
  await call('viewer.open', { isf: V1, title: 'guardtest' });
  r = await call('viewer.setSource', { isf: V2 });
  check('setSource with no human edits succeeds', r.result?.ok === true, JSON.stringify(r));
  check('one undo step recorded', (await call('viewer.state')).result.undoDepth === 1);
  await typeInEditor('\n// the human is typing');
  check('typing makes the editor dirty', (await call('viewer.state')).result.dirty === true);
  r = await call('viewer.setSource', { isf: V3 });
  check('setSource is refused while the human has unapplied edits', /unapplied edits/.test(r.error ?? ''), r.error ?? JSON.stringify(r));
  check("the human's text is untouched after the refusal", (await source()).includes('// the human is typing'));
  r = await call('viewer.undo');
  check('agent undo is refused too, while the human has typed since the update', /edited since/.test(r.error ?? ''), r.error ?? JSON.stringify(r));
  check("...and the human's text survives it", (await source()).includes('// the human is typing'));
  r = await call('viewer.setSource', { isf: V3, force: true });
  check('force:true replaces it', r.result?.ok === true);
  r = (await call('viewer.undo')).result;
  check("viewer.undo then brings the human's text back", r?.undone === true && (await source()).includes('// the human is typing'), JSON.stringify(r));
  await typeInEditor('\n// typed, then read');
  const read = await source();
  r = await call('viewer.setSource', { isf: read + '\n// merged by the agent' });
  check('an agent that read the typed text can send a merged version', r.result?.ok === true && r.result.replacedUnappliedEdits === true, JSON.stringify(r));
  check('...and the undo link says it brings the typed text back', /back to my edits/.test(await ev(`return document.querySelector('.undo-btn')?.textContent ?? ''`)));
  await ev(`document.querySelector('.undo-btn').click(); await new Promise(r => setTimeout(r, 400)); return 1`);
  check('...which it does', (await ev('return studio.state.viewer.source')) === read);
  await typeInEditor('\n// read this');
  await source();
  await typeInEditor('\n// but not this');
  r = await call('viewer.setSource', { isf: V3 });
  check('typing after the agent read it is protected again', /unapplied edits/.test(r.error ?? ''), r.error ?? JSON.stringify(r));
  await call('viewer.setSource', { isf: V1, force: true });
  await call('viewer.setSource', { isf: V2 });
  await sleep(6500); // the "updated by agent" badge fades after 6 s
  const undoLink = await ev(`return !!document.querySelector('.undo-btn')`);
  check('the human\'s undo link outlives the 6 s "updated by agent" badge', undoLink === true && (await ev(`return !document.querySelector('.agent-badge')`)));
  await ev(`document.querySelector('.undo-btn').click(); await new Promise(r => setTimeout(r, 400)); return 1`);
  check('clicking it undoes the last update', (await source()).trimEnd() === V1.trimEnd());
  r = await call('viewer.setSource', { isf: BROKEN });
  check('a broken agent update reports errors with the right line', r.result?.ok === false && /line 2/.test(r.result.errors?.[0] ?? ''), r.result?.errors?.[0]);
  r = await call('viewer.setSource', { isf: V2 });
  check('the agent can replace its own broken update without force', r.result?.ok === true, r.error);

  // ------------------------------------------------------------------------------------------------
  await typeInEditor('\n// applied by the human');
  await ev(`document.querySelector('.btn.apply').click(); return 1`);
  check('the apply button clears dirty', await until(async () => (await call('viewer.state')).result.dirty === false));
  r = await call('viewer.setSource', { isf: '/*{ "PASSES": [ { "TARGET": "data", "WIDTH": 8, "HEIGHT": 8 }, {} ] }*/\nvoid main(){ gl_FragColor = vec4(1.0); }\n' });
  check('...so the agent can update again, and hears that the site ignores pass sizes', r.result?.ok === true && /glslop\.com doesn't support/.test(r.result.notes?.[0] ?? ''), JSON.stringify(r));

  // ------------------------------------------------------------------------------------------------
  section('pass sizes');
  const SIZED = `/*{ "INPUTS": [ { "NAME": "n", "TYPE": "float", "DEFAULT": 4 } ], "PASSES": [
    { "TARGET": "data", "WIDTH": 8, "HEIGHT": "$n" }, { "TARGET": "quarter", "WIDTH": "floor($WIDTH/4.0)", "PERSISTENT": true }, {} ] }*/
  void main(){
    if (PASSINDEX == 0) gl_FragColor = vec4(floor(gl_FragCoord.xy), RENDERSIZE) / 255.0;
    else if (PASSINDEX == 1) gl_FragColor = vec4(RENDERSIZE, IMG_THIS_PIXEL(quarter).b * 255.0 + 1.0, 255.0) / 255.0;
    else if (gl_FragCoord.x < 20.0) gl_FragColor = vec4(IMG_PIXEL(data, vec2(3.5, 2.5)).rg, IMG_SIZE(data) / 255.0);
    else if (gl_FragCoord.x < 40.0) gl_FragColor = IMG_PIXEL(quarter, vec2(1.5));
    else gl_FragColor = vec4(RENDERSIZE, IMG_PIXEL(data, vec2(0.5)).ba * 255.0) / 255.0;
  }`;
  const sized = await ev(`
    const c = document.createElement('canvas'); c.width = 60; c.height = 30;
    const g = new studio.state.gl.GlslopRenderer(c), src = ${JSON.stringify(SIZED)}, out = {};
    const at = (x) => { const a = g.readPixels(), i = (5 * 60 + x) * 4; return [...a.slice(i, i + 4)].join(); };
    out.load = await g.load(src);
    g.draw(0); g.draw(0.1);
    out.data = at(5); out.quarter = at(25); out.screen = at(50); out.gl = g.gl.getError();
    out.sizes = g.diagnostics().passes.map((p) => p.width + 'x' + p.height).join(' ');
    g.setInputValue('n', 6); g.draw(0.2); out.after = at(5);
    out.bad = (await g.load(src.replace('floor($WIDTH/4.0)', '$WIDTH/'))).errors[0];
    out.clash = (await g.load(src.replace('}, {} ]', '}, { "TARGET": "data", "WIDTH": 9 }, {} ]'))).errors[0];
    g.dispose(); return out;`);
  check('a sized shader compiles and draws without GL errors', sized.load.compileOk && sized.gl === 0, JSON.stringify(sized.load.errors));
  check('IMG_PIXEL and IMG_SIZE use the size of the buffer they name', sized.data === '3,2,8,4', sized.data);
  check('an expression, one side only, and feedback work', sized.quarter === '15,30,2,255' && sized.sizes === '8x4 15x30', `${sized.quarter} ${sized.sizes}`);
  check('RENDERSIZE is the size of the pass being drawn', sized.screen === '60,30,8,4', sized.screen);
  check('an input can change a size', sized.after === '3,2,8,6', sized.after);
  check('a size it cannot read is an error that names it', /PASSES WIDTH of quarter/.test(sized.bad ?? ''), sized.bad);
  check('two sizes for one buffer are an error', /Conflicting WIDTH/.test(sized.clash ?? ''), sized.clash);

  // ------------------------------------------------------------------------------------------------
  section('updates that arrive while a shader is still opening');
  const KNOB = '/*{ "INPUTS": [ { "NAME": "k", "TYPE": "float", "DEFAULT": 1.0, "MIN": 0.0, "MAX": 4.0 } ] }*/\nvoid main(){ gl_FragColor = vec4(k, 0.0, 0.0, 1.0); }\n';
  // Hidden WebKit windows may not run animation frames. Draw the active program before sampling it.
  const drawPixel = () => ev(`
    const v = studio.state.viewer;
    v.renderer.draw(0);
    const c = v.canvas, d = document.createElement('canvas');
    d.width = d.height = 1;
    const x = d.getContext('2d'); x.drawImage(c, 0, 0, 1, 1);
    return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3);
  `);
  await call('viewer.open', { isf: V1, title: 'racetest' });
  r = await call('viewer.setSource', { isf: V2 }); // straight away: the first compile may not have run
  await sleep(1500);
  st = (await call('viewer.state')).result;
  const px = await drawPixel();
  check('setSource right after opening is what ends up playing', r.result?.ok === true && st.dirty === false && px[1] > 200 && px[0] < 50, `ok=${r.result?.ok} dirty=${st.dirty} pixel=${px}`);
  await call('viewer.open', { isf: KNOB, title: 'knobtest' });
  await call('viewer.setInputs', { values: { k: 3 } });
  await sleep(1500);
  st = (await call('viewer.state')).result;
  check('setInputs right after opening is kept', st.values?.k === 3, JSON.stringify(st.values));

  // ------------------------------------------------------------------------------------------------
  section('pausing when the window is hidden');
  // A hidden window pauses the picture. It used to stay paused after the window came back, so later
  // edits compiled but never showed (seen on macOS). The window can't really be hidden and shown here,
  // and the test window may already count as hidden, so both states are faked.
  const visibleRun = await ev(`return document.visibilityState === 'visible'`);
  const setHidden = (hidden) => ev(`
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => ${hidden ? "'hidden'" : "'visible'"} });
    document.dispatchEvent(new Event('visibilitychange')); return 1`);
  // Back to the real state, without an event. Compiles wait on animation frames while the page says it
  // is visible, and a hidden test window has none, so never leave it faked as visible.
  const realVisibility = () => ev(`delete document.hidden; delete document.visibilityState; return 1`);
  const playButton = () => ev(`return [...document.querySelectorAll('button.ctl')].find((b) => b.title === 'play' || b.title === 'pause')?.title ?? null`);
  await call('viewer.open', { isf: V1, title: 'hidetest' });
  await sleep(800);
  await setHidden(true);
  st = (await call('viewer.state')).result;
  check('a hidden window pauses the picture, and state says so', st.paused === true && st.weight?.fps === 0, `paused=${st.paused} fps=${st.weight?.fps}`);
  await setHidden(false);
  st = (await call('viewer.state')).result;
  check('...and it plays again when the window is back', st.paused === false && (await playButton()) === 'pause', `paused=${st.paused}`);
  await ev(`[...document.querySelectorAll('button.ctl')].find((b) => b.title === 'pause').click(); return 1`);
  await setHidden(true);
  await setHidden(false);
  st = (await call('viewer.state')).result;
  check('a pause the human chose stays after the window is hidden and back', st.paused === true && (await playButton()) === 'play', `paused=${st.paused}`);
  await realVisibility();
  r = await call('viewer.setSource', { isf: V2 });
  await sleep(800);
  // Only a visible window runs animation frames, so the pixels can only be checked in a visible run.
  const drawn = await ev(`const v = studio.state.viewer, c = v.canvas, d = document.createElement('canvas'); d.width = d.height = 1;
    await new Promise((r) => setTimeout(r, 300)); const x = d.getContext('2d'); x.drawImage(c, 0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3)`);
  check('a paused picture shows a new version', !visibleRun || (drawn[1] > 200 && drawn[0] < 50), visibleRun ? `pixel=${drawn}` : 'hidden run: needs a visible window to check the pixels');
  await ev(`[...document.querySelectorAll('button.ctl')].find((b) => b.title === 'play').click(); return 1`);

  // ------------------------------------------------------------------------------------------------
  section('autosave');
  await call('viewer.open', { isf: V1, title: 'savetest' });
  await ev(`window.__stage = studio.state.viewer; return 1`);
  await typeInEditor('\n// keep me');
  const saved1 = await until(() => autosaves().some((f) => f.startsWith('savetest-')), 4000);
  check('opening a shader mounts the editor once (typing right away is kept)', await ev(`return window.__stage === studio.state.viewer`));
  check('edits to a named shader are autosaved', saved1, autosaves().join(', '));
  await call('viewer.open', { isf: V1, title: 'savetest' });
  await until(async () => !!(await banner()), 5000);
  check('reopening offers to restore them', /autosaved/.test((await banner()) ?? ''), await banner());
  await ev(`document.querySelector('.recover button').click(); await new Promise(r => setTimeout(r, 400)); return 1`);
  check('"restore them" puts the edits back', (await source()).includes('// keep me'));
  // Type one character and take it back: the text equals what was restored, but the file opened
  // still has the old text, so the autosave has to stay.
  await typeInEditor('x');
  await sleep(900);
  await ev(`const ta = document.querySelector('.pane-editor textarea'); ta.value = ta.value.slice(0, -1); ta.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => setTimeout(r, 1200)); return 1`);
  check('typing and undoing a character after a restore keeps the autosave', autosaves().some((f) => f.startsWith('savetest-')), autosaves().join(', '));

  // two files with the same name in different folders: separate autosaves
  const a = join(HOME, 'proj-a', 'main.fs'), b = join(HOME, 'proj-b', 'main.fs');
  for (const p of [a, b]) { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, V1); }
  await call('viewer.open', { path: a });
  await typeInEditor('\n// edits to A');
  await until(() => autosaves().filter((f) => f.startsWith('main-')).length === 1, 4000);
  await call('viewer.open', { path: b });
  await sleep(600);
  check('the other main.fs is not offered A\'s autosave', (await banner()) === null, await banner());
  await typeInEditor('\n// edits to B');
  const two = await until(() => autosaves().filter((f) => f.startsWith('main-')).length === 2, 4000);
  check('each main.fs gets its own autosave file', two, autosaves().join(', '));
  await call('viewer.open', { path: a });
  await until(async () => !!(await banner()), 5000);
  await ev(`[...document.querySelectorAll('.recover button')].find(x => x.textContent.includes('discard'))?.click(); await new Promise(r => setTimeout(r, 400)); return 1`);
  await sleep(300);
  const left = autosaves().filter((f) => f.startsWith('main-'));
  const bText = left.length === 1 ? readFileSync(join(HOME, 'workspace', 'autosave', left[0]), 'utf8') : '';
  check("discarding A's autosave leaves B's alone", left.length === 1 && bText.includes('// edits to B'), left.join(', '));

  // ------------------------------------------------------------------------------------------------
  section('updates');
  // A beta build follows betas by default; pin stable explicitly so this works on any build.
  await ev(`studio.settings.betaUpdates = false; await studio.saveSettings(); return 1`);
  r = await call('app.checkUpdate', {});
  check('update check works on the stable channel', r.result?.channel === 'stable' && typeof r.result?.available === 'boolean', JSON.stringify(r));
  await ev(`studio.settings.betaUpdates = true; await studio.saveSettings(); return 1`);
  r = await call('app.checkUpdate', {});
  check('with betaUpdates on, the check asks for the beta channel', r.result?.channel === 'beta', JSON.stringify(r));
  await ev(`studio.settings.betaUpdates = false; await studio.saveSettings(); return 1`);
  await call('ui.openView', { id: 'settings' });
  await sleep(500);
  const msg = await ev(`
    const btn = [...document.querySelectorAll('.settings button')].find(b => b.textContent.trim() === 'check for updates');
    if (!btn) return null;
    btn.click();
    for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 200)); if (!btn.disabled) break; }
    return btn.parentElement.querySelector('span')?.textContent ?? null;`);
  check('Settings: "check for updates" reports a result', /up to date|is available/.test(msg ?? ''), msg);

  // ------------------------------------------------------------------------------------------------
  section('window permissions and sign-in isolation');
  r = await tryInvoke('boot_info');
  check('main: boot_info allowed', r.ok && !!r.value?.paths, r.error);
  r = await tryInvoke('fs_exists', { path: HOME });
  check('main: file commands allowed', r.ok && r.value === true, r.error);
  r = await call('account.status');
  check('a test copy is not signed in (its own keychain entry)', r.result?.signedIn === false, JSON.stringify(r));
  for (const [cmd, args] of [['publish_view', {}], ['publish_decide', { approve: true }]]) {
    r = await tryInvoke(cmd, args);
    check(`main: ${cmd} refused by permissions`, !r.ok && /not allowed/i.test(r.error ?? ''), r.error ?? JSON.stringify(r));
  }
  r = await tryInvoke('no_such_command');
  check('main: unknown command refused', !r.ok, r.error);
  if (win) {
    const p = await call('weight.probe', { isf: '/*{ "INPUTS": [] }*/\nvoid main(){ gl_FragColor = vec4(isf_FragNormCoord, 0.5, 1.0); }\n' });
    check('probe window (events only) still measures on D3D11', p.result?.kind === 'measured' && p.result?.ok === true, JSON.stringify(p.result ?? p));
  }
  const visible = await ev(`try { return await studio.host.invoke('plugin:window|is_visible', { label: 'main' }) } catch (e) { return 'err: ' + e }`);
  check('the test window is hidden', visible === false, visible);

  // ------------------------------------------------------------------------------------------------
  section('limited MCP endpoint');
  const mcpToken = () => readFileSync(join(HOME, 'mcp-token'), 'utf8').trim();
  const mcpPost = (body, { token = mcpToken(), path = '/mcp', method = 'POST', headers = {} } = {}) => fetch(bridge().url + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
    body: method === 'POST' ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000),
  });
  const mcpTool = async (name, args = {}) => (await (await mcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).json()).result;
  const PNG = 'iVBORw0KGgo';
  check('its token does not open the full bridge', (await mcpPost({ code: 'return 1' }, { path: '/tools/mods.eval' })).status === 401);
  check('the full token does not open it', (await mcpPost({}, { token: bridge().token })).status === 401);
  check('web pages are refused', (await mcpPost({}, { headers: { origin: 'http://localhost:3000' } })).status === 403);
  check('GET is refused (no stream)', (await mcpPost(null, { method: 'GET' })).status === 405);
  check('a notification gets an empty 202', (await mcpPost({ jsonrpc: '2.0', method: 'notifications/initialized' })).status === 202);
  const offered = (await (await mcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).json()).result?.tools ?? [];
  check('it lists shader tools only', offered.length > 10 && !offered.some((t) => /mods|publish|account/.test(t.name)), offered.map((t) => t.name).join(' '));
  r = await mcpTool('viewer__open', { path: join(HOME, 'settings.json') });
  check('it cannot open a file', r?.isError === true, r?.content?.[0]?.text);
  r = await mcpTool('viewer__open', { isf: V1, title: 'mcp test' });
  check('it can open new source', !r?.isError, r?.content?.[0]?.text);
  r = await mcpTool('viewer__setSource', { isf: BROKEN });
  check('a broken shader comes back with its error', /nope/.test(r?.content?.[0]?.text ?? ''), r?.content?.[0]?.text);
  r = await mcpTool('viewer__setSource', { isf: V2 });
  check('and the fix is accepted', /"ok": true/.test(r?.content?.[0]?.text ?? ''), r?.content?.[0]?.text);
  await ev('studio.state.viewer.renderer.draw(0); return 1');
  r = await mcpTool('viewer__snapshot');
  check('a snapshot is an image', r?.content?.[0]?.type === 'image' && r.content[0].data.startsWith(PNG));
  r = await mcpTool('render', { width: 64, height: 64 });
  check('render returns an image of the open shader', r?.content?.[0]?.type === 'image' && r.content[0].data.startsWith(PNG) && !JSON.stringify(r).includes('renders'), r?.content?.[1]?.text);
  await typeInEditor('// human typing');
  r = await mcpTool('viewer__setSource', { isf: V3 });
  check('it cannot replace what the human is typing', r?.isError === true && !/force/.test(r.content[0].text) && /human typing/.test(await ev('return studio.state.viewer.source')), r?.content?.[0]?.text);
  check('the refusal shows the typed text and what to do', /\+ .*human typing/.test(r.content[0].text) && /viewer__getSource/.test(r.content[0].text), r.content[0].text);
  r = await mcpTool('viewer__open', { isf: V3 });
  check('or open something else over it', r?.isError === true && /human typing/.test(await ev('return studio.state.viewer.source')), r?.content?.[0]?.text);
  r = await mcpTool('viewer__getSource');
  r = await mcpTool('viewer__setSource', { isf: r.content[0].text + '\n// merged' });
  check('after reading it, a merged version is accepted', !r?.isError && /"ok": true/.test(r.content[0].text), r?.content?.[0]?.text);
  await typeInEditor('// human typing');
  const inWindow = (code) => ev(`const d = document.querySelector('dialog'); ${code}`);
  await mcpPost({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code' } } });
  await ev(`[...document.querySelectorAll('.headrow button')].find(b => b.textContent.trim() === 'connect Claude / Codex').click(); return 1`);
  check('the new page opens the connect window', await until(() => inWindow('return !!d?.open')));
  check('which names the agent that is connected', /Claude Code is connected/.test(await inWindow('return d.textContent')), await inWindow('return d.textContent'));
  await ev(`window.__copied = []; navigator.clipboard.writeText = async (t) => { window.__copied.push(t); }; return 1`);
  await inWindow(`[...d.querySelectorAll('button')].find(b => /copy the instructions again/.test(b.textContent)).click(); return 1`);
  check('after copying, it waits for the agent', await until(async () => /waiting for your agent/.test(await inWindow('return d.textContent'))));
  const copied = (await ev('return window.__copied'))[0] ?? '';
  check('the instructions name the endpoint and the token file, not the token', copied.includes(`${bridge().url}/mcp`) && copied.includes('mcp-token') && !copied.includes(mcpToken()));
  await mcpPost({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'codex-mcp-client' } } });
  check('and notices when it arrives', await until(async () => /Codex is connected/.test(await inWindow('return d.textContent'))));
  await inWindow(`d.querySelector('.connect-head button').click(); return 1`);
  check('and it closes', await until(() => inWindow('return !d')));
  const oldToken = mcpToken();
  await call('ui.openView', { id: 'settings' });
  await until(() => ev(`return [...document.querySelectorAll('.settings button')].some(b => b.textContent.trim() === 'disconnect all')`));
  await ev(`[...document.querySelectorAll('.settings button')].find(b => b.textContent.trim() === 'disconnect all').click(); return 1`);
  await until(() => mcpToken() !== oldToken && mcpToken().length === 32);
  check('"disconnect all" stops the old token at once', (await mcpPost({}, { token: oldToken })).status === 401);
  check('and the new one works', (await mcpPost({ jsonrpc: '2.0', id: 1, method: 'ping' })).status === 200);

  // ------------------------------------------------------------------------------------------------
  section('agent panel (no Claude Code here, so nothing is sent)');
  const panelText = () => ev(`return document.querySelector('div.agent')?.textContent ?? null`);
  await ev(`document.querySelector('nav.main button.agent').click(); return 1`);
  check('the agent button opens it, and it says Claude Code is missing', await until(async () => /isn't installed/.test((await panelText()) ?? '')), await panelText());
  await ev(`[...document.querySelectorAll('.agent .pick button')].find(b => b.textContent === 'Codex').click(); return 1`);
  check('and the same for Codex', await until(async () => /Codex isn't installed/.test((await panelText()) ?? '')));
  r = await mcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { path: '/mcp?chat=nope' });
  check('an unknown conversation gets no tools', !!(await r.json()).error);
  await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true })); return 1`);
  check('Ctrl+J closes it', await until(async () => (await panelText()) === null));

  // ------------------------------------------------------------------------------------------------
  section('agent feedback (to a stand-in for glslop.com)');
  const inbox = [];
  let refuse = true;
  const site = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      if (refuse) { res.writeHead(429, { 'content-type': 'application/json' }).end('{"error":"too many messages"}'); return; }
      inbox.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    });
  });
  await new Promise((done) => site.listen(0, '127.0.0.1', done));
  await ev(`studio.settings.glslopBase = 'http://127.0.0.1:${site.address().port}'; return 1`);
  const card = () => ev(`return document.querySelector('.feedback')?.textContent ?? null`);
  const answer = (label) => ev(`[...document.querySelectorAll('.feedback button')].find(b => b.textContent.trim() === '${label}').click(); return 1`);
  r = await mcpTool('feedback__send', { trying: 'open a file', problem: 'no tool takes C:\\Users\\someone\\a.fs' });
  check('a report waits for the human', /"waiting"/.test(r?.content?.[0]?.text ?? '') && await until(async () => /no tool takes ~/.test((await card()) ?? '')) && inbox.length === 0, r?.content?.[0]?.text);
  await answer('send');
  check('a failed send says why and keeps it', await until(async () => /too many messages/.test((await card()) ?? '')));
  refuse = false;
  await until(() => ev(`return !document.querySelector('.feedback button').disabled`));
  await answer('send');
  check('"send" sends exactly that text and closes the card', await until(async () => (await card()) === null) && inbox.length === 1 && inbox[0].url === '/api/contact' && /Problem: no tool takes ~/.test(inbox[0].body.message), JSON.stringify(inbox[0]?.body));
  check('without a login or cookie', !!inbox[0] && !inbox[0].headers.authorization && !inbox[0].headers.cookie);
  await call('feedback.send', { trying: 'a', problem: 'b' });
  await until(async () => (await card()) !== null);
  await answer('never');
  await until(async () => (await card()) === null);
  r = await call('feedback.send', { trying: 'a', problem: 'c' });
  check('"never" turns it off', r.result?.status === 'off' && inbox.length === 1, JSON.stringify(r));
  site.close();
  await ev('delete studio.settings.glslopBase; return 1');

  // ------------------------------------------------------------------------------------------------
  section('errors (last: it adds one on purpose)');
  const before = await ev('return (studio.state.errors ?? []).map(e => e.msg)');
  check('no uncaught errors during the run', before.length === 0, JSON.stringify(before));
  await ev(`for (let i = 0; i < 5; i++) Promise.reject(new Error('boom-test')); await new Promise(r => setTimeout(r, 300)); return 1`);
  const n = await ev(`return (studio.state.errors ?? []).filter(e => e.msg.includes('boom-test')).length`);
  check('an uncaught error is recorded once, not five times', n === 1, `count ${n}`);

  // ------------------------------------------------------------------------------------------------
  section('sync (from a stand-in for glslop.com; after errors, because it reloads the window)');
  const posts = [];
  const post = (id) => posts.unshift({ id, title: id, tags: [], parents: [], created_at: new Date().toISOString(), isf: V1 });
  const api = createServer((req, res) => {
    const id = /^\/api\/v1\/shaders\/(\w+)$/.exec(req.url)?.[1];
    const body = id ? { shader: posts.find((p) => p.id === id) } : { shaders: posts.map(({ isf, ...slim }) => slim) };
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=30' }).end(JSON.stringify(body));
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', done));
  const onBrowse = (id) => until(() => ev(`return !!document.querySelector('.grid [data-id="${id}"]')`).catch(() => false), 15_000);
  post('first');
  await ev(`studio.settings.glslopBase = 'http://127.0.0.1:${api.address().port}'; studio.settings.autoSync = true; await studio.saveSettings(); return 1`);
  await call('ui.openView', { id: 'browse' });
  r = await call('corpus.sync', { force: true });
  check('a sync brings in the list', r.result?.new === 1 && await onBrowse('first'), JSON.stringify(r));
  post('second');
  await ev(`window.__sameWindow = true; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true, cancelable: true })); return 1`);
  check('F5 on browse shows a shader posted a moment ago', await onBrowse('second') && await ev('return window.__sameWindow === true'));
  post('third');
  r = await call('corpus.sync', {});
  check('a tool call without force still waits its turn', r.result?.skipped === true, JSON.stringify(r));
  await ev('setTimeout(() => location.reload(), 50); return 1');
  await until(() => ev('return !window.__sameWindow && !!studio.state.corpus').catch(() => false), 20_000);
  check('starting again syncs, however recent the last sync was', await onBrowse('third'));
  // The event a second launch sends to the running app (test copies don't have the single-instance check).
  const reopen = () => tryInvoke('plugin:event|emit', { event: 'app:reopened', payload: null });
  post('fourth');
  r = await reopen();
  await sleep(1500);
  check('reopening a running studio soon after a sync does not sync again', r.ok && !(await ev(`return !!studio.state.shader('fourth')`)), r.error);
  await ev('studio.settings.syncIntervalMin = 0; return 1');
  r = await reopen();
  check('...and does once the interval has passed', r.ok && await onBrowse('fourth'), r.error);
  api.close();

  // ------------------------------------------------------------------------------------------------
  if (win || process.platform === 'linux') { // on a Mac the page's process isn't tied to the app in the process list
    section('the page crashes');
    const waiting = call('mods.eval', { code: 'await new Promise(r => setTimeout(r, 30000)); return 1' });
    await sleep(700);
    const pids = win
      ? spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*${HOME.split(/[\\/]/).pop()}*' -and $_.CommandLine -like '*--type=renderer*' } | ForEach-Object ProcessId`], { encoding: 'utf8' }).stdout
      : spawnSync('sh', ['-c', `ps -eo pid=,ppid=,comm= | awk '$2 == ${app.pid} && $3 ~ /WebKitWebProc/ { print $1 }'`], { encoding: 'utf8' }).stdout;
    const page = pids.split(/\s+/).filter(Boolean).map(Number);
    const t = Date.now();
    page.forEach((p) => process.kill(p, 'SIGKILL'));
    const cut = await waiting;
    check('a waiting call hears about it right away', page.length > 0 && /page crashed/.test(cut.error ?? '') && Date.now() - t < 5000, `${page.length} killed, ${Date.now() - t} ms, ${cut.error}`);
    const s = (await call('viewer.state')).result;
    check('the page comes back and says it crashed', !!s?.studio?.pageCrashedAt && app.exitCode === null, JSON.stringify(s?.studio));
  }

  section('quit (last: it ends the app)');
  const hasQuit = await ev(`return studio.commands.list().some(c => c.key === 'Ctrl+Q')`);
  if (process.platform === 'darwin') check('macOS has no Ctrl+Q command (Cmd+Q comes from the system menu)', hasQuit === false);
  else {
    check('Ctrl+Q is a command', hasQuit === true);
    await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, bubbles: true })); return 1`).catch(() => null);
    const exited = await until(() => app.exitCode !== null || app.signalCode !== null, 8000);
    check('pressing it quits the app', exited, `exit ${app.exitCode}`);
    check('...and removes bridge.json', !existsSync(join(HOME, 'bridge.json')));
  }
  const again = async () => {
    if (app.exitCode === null && app.signalCode === null) { stop(); await until(() => app.exitCode !== null || app.signalCode !== null); }
    await sleep(1000);
    rmSync(join(HOME, 'bridge.json'), { force: true });
    app = start();
    if (!(await until(() => existsSync(join(HOME, 'bridge.json')), 60_000))) throw new Error('the app did not start again');
    await sleep(200);
    return (await call('viewer.state')).result?.studio?.lastRun;
  };
  if (process.platform !== 'darwin') { const r = await again(); check('the next run knows it was quit', r?.end === 'quit' && !!r.endedAt, JSON.stringify(r)); }
  { const r = await again(); check('...and that a killed one ended unexpectedly', r?.end === 'unexpected', JSON.stringify(r)); }
  { // fetch reuses its connection here: it must not end up in the new process, where nothing answers it
    const old = bridge().pid;
    await call('mods.eval', { code: 'setTimeout(() => studio.host.relaunch(), 300); return 1' });
    const pid = () => { try { return bridge().pid; } catch { return old; } };
    await until(() => pid() !== old, 20_000);
    const s = await Promise.race([call('viewer.state').catch((e) => ({ error: String(e) })), sleep(20_000).then(() => ({ error: 'no answer in 20 s' }))]);
    check('after a relaunch the next call is answered', pid() !== old && s.result?.studio?.lastRun?.end === 'relaunch', JSON.stringify(s));
    if (pid() !== old) process.kill(pid(), 'SIGKILL');
  }
} catch (e) {
  check('the run finished', false, e?.stack ?? e);
} finally {
  stop();
  await sleep(500);
  try { rmSync(HOME, { recursive: true, force: true }); } catch { /* webview may still hold files; temp dir */ }
}

console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
