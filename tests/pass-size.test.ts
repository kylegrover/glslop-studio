import assert from 'node:assert/strict';
import test from 'node:test';
import { bufferSizes, parseSize, sidePixels, useBufferSizes } from '@glslop/core/pass-size';

const vars = (n: string) => ({ WIDTH: 1920, HEIGHT: 1080, scale: 0.5 } as Record<string, number>)[n];
const known = (n: string) => vars(n) !== undefined;
const size = (v: unknown) => parseSize(v, known)(vars);

test('sizes: numbers and expressions', () => {
  for (const [value, want] of [
    [64, 64], ['64', 64], ['$WIDTH/4.0', 480], ['floor($WIDTH/7.0)', 274], ['$WIDTH * $scale + 2', 962],
    ['max($WIDTH, $HEIGHT) - min(1, 2)', 1919], ['-(2 - 5) * 2', 6], ['10 - 4 - 3', 3], ['2 + 3 * 4', 14], ['pow(2, 3) % 5', 3],
  ] as const) assert.equal(size(value), want, String(value));
});

test('sizes: anything else is refused with a reason', () => {
  for (const [value, why] of [
    ['', /expected a number/], [null, /expected a number/], [NaN, /expected a number/], ['$WIDTH/', /ends too early/], ['(1', /missing/],
    ['1 2', /unexpected "2"/], ['WIDTH/2', /write \$WIDTH/], ['$TIME', /no \$TIME/], ['constructor(1)', /unexpected/], ['alert(1);', /can't read|unexpected/], ['floor(1, 2)', /takes 1/],
  ] as const) assert.throws(() => size(value), why, String(value));
});

test('sizes end up as whole pixels within the limit', () => {
  const px = (v: unknown) => sidePixels(parseSize(v, known), vars, 1920, 4096);
  assert.deepEqual([px('$WIDTH/7'), px(0), px(-5), px(1e9), px('1/0'), sidePixels(undefined, vars, 1920, 4096)], [274, 1, 1, 4096, 1920, 1920]);
});

test('one buffer, one size', () => {
  const s = bufferSizes([{ TARGET: 'a', WIDTH: 8 }, { TARGET: 'a', HEIGHT: 4 }, { TARGET: 'b' }, { WIDTH: 'nonsense(' }], known);
  assert.deepEqual([...s.keys()], ['a']);
  assert.equal(s.get('a')!.height!(vars), 4);
  assert.throws(() => bufferSizes([{ TARGET: 'a', WIDTH: 8 }, { TARGET: 'a', WIDTH: 9 }], known), /Conflicting WIDTH for target a/);
});

test('only direct reads of a buffer are rewritten, and lines stay put', () => {
  const src = 'IMG_PIXEL(a, p) IMG_PIXEL(\n  b\n, f(p, q)) IMG_SIZE(a).x IMG_PIXEL(img, p) IMG_NORM_PIXEL(a, u) IMG_THIS_PIXEL(a) MY_IMG_SIZE(a)';
  const out = useBufferSizes(src, ['a', 'b']);
  assert.equal(out, 'ISF_BUF_PIXEL(isf_BufSize0, a, p) ISF_BUF_PIXEL(\n  isf_BufSize1, b\n, f(p, q)) (isf_BufSize0).x IMG_PIXEL(img, p) IMG_NORM_PIXEL(a, u) IMG_THIS_PIXEL(a) MY_IMG_SIZE(a)');
});
