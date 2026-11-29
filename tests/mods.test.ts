import assert from 'node:assert/strict';
import test from 'node:test';

(globalThis as any).__APP_VERSION__ = 'test';
const { Studio } = await import('../src/studio/api');

const tool = (name: string, value: string) => ({ name, description: '', run: () => value });

test('disabling a mod that overrides a core tool brings the core tool back', async () => {
  const studio = new Studio();
  await studio.addMod('core:a', { activate: (s) => { s.tools.add(tool('t', 'core')); } }, 'core');
  await studio.addMod('ovr', { activate: (s) => { s.tools.wrap('t', (old) => ({ ...old, run: () => 'override' })); } });
  assert.equal(await studio.call('t'), 'override');
  studio.removeMod('ovr');
  assert.equal(await studio.call('t'), 'core');
  assert.equal(studio.tools.get('t')?.source, 'core:a');
});

test('removing the lower of two overrides keeps the upper one in effect', async () => {
  const studio = new Studio();
  await studio.addMod('core:a', { activate: (s) => { s.tools.add(tool('t', 'core')); } }, 'core');
  await studio.addMod('b', { activate: (s) => { s.tools.add(tool('t', 'b')); } });
  await studio.addMod('c', { activate: (s) => { s.tools.add(tool('t', 'c')); } });
  studio.removeMod('b');
  assert.equal(await studio.call('t'), 'c');
  studio.removeMod('c');
  assert.equal(await studio.call('t'), 'core');
});

test('a mod that throws while activating leaves nothing registered', async () => {
  const studio = new Studio();
  const info = await studio.addMod('bad', { activate: (s) => { s.tools.add(tool('left', 'x')); throw new Error('boom'); } });
  assert.equal(info.enabled, false);
  assert.match(info.error ?? '', /boom/);
  assert.equal(studio.tools.get('left'), undefined);
});

test('reloading a mod replaces its registrations instead of stacking them', async () => {
  const studio = new Studio();
  const mod = (v: string) => ({ activate: (s: InstanceType<typeof Studio>) => { s.tools.add(tool('t', v)); s.views.add({ id: 'v', title: v, mount: () => {} }); } });
  await studio.addMod('m', mod('one'));
  await studio.addMod('m', mod('two'));
  assert.equal(await studio.call('t'), 'two');
  studio.removeMod('m');
  assert.equal(studio.tools.get('t'), undefined);
  assert.equal(studio.views.get('v'), undefined);
});

test('remove(key) takes the key away entirely, and the add() disposer only its own layer', () => {
  const studio = new Studio();
  const offCore = studio.tools.add(tool('t', 'core'), 'core:a');
  studio.tools.add(tool('t', 'over'), 'm');
  offCore(); // covered layer goes; the override stays in effect
  assert.equal(studio.tools.get('t')?.source, 'm');
  assert.equal(studio.tools.remove('t'), true);
  assert.equal(studio.tools.get('t'), undefined);
  assert.equal(studio.tools.remove('t'), false);
});
