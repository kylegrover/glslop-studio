// PASSES WIDTH and HEIGHT: a number, or an expression like "floor($WIDTH/4.0)" over the output size
// and the shader's number inputs ("$scale"). Pure, so it can be tested without a GPU.
import type { ISFPass } from './types.js';

export type SizeVars = (name: string) => number | undefined;
export type SizeExpr = (vars: SizeVars) => number;

const FUNCS: Record<string, { args: number; run: (...a: number[]) => number }> = {
  floor: { args: 1, run: Math.floor }, ceil: { args: 1, run: Math.ceil }, round: { args: 1, run: Math.round },
  abs: { args: 1, run: Math.abs }, sqrt: { args: 1, run: Math.sqrt },
  min: { args: 2, run: Math.min }, max: { args: 2, run: Math.max }, pow: { args: 2, run: Math.pow },
};

/** Reads one WIDTH or HEIGHT. Throws a plain message when it can't. `known` lists the $names that exist. */
export function parseSize(value: unknown, known: (name: string) => boolean): SizeExpr {
  if (typeof value === 'number' && Number.isFinite(value)) return () => value;
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error('expected a number or an expression like "$WIDTH/4"');
  const tokens: string[] = [];
  const re = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)|(\$?[A-Za-z_]\w*)|([-+*/%(),]))/y;
  const text = value.trimEnd();
  while (re.lastIndex < text.length) {
    const at = re.lastIndex, m = re.exec(text);
    if (!m) throw new Error(`can't read "${text.slice(at).trim().slice(0, 20)}"`);
    tokens.push(m[1] ?? m[2] ?? m[3]);
  }
  let i = 0;
  const take = (t: string) => { if (tokens[i] !== t) throw new Error(tokens[i] === undefined ? `"${t}" is missing at the end` : `expected "${t}" before "${tokens[i]}"`); i++; };
  function sum(): SizeExpr {
    let a = product();
    while (tokens[i] === '+' || tokens[i] === '-') {
      const l = a, plus = tokens[i++] === '+', r = product();
      a = plus ? (v) => l(v) + r(v) : (v) => l(v) - r(v);
    }
    return a;
  }
  function product(): SizeExpr {
    let a = unary();
    while (tokens[i] === '*' || tokens[i] === '/' || tokens[i] === '%') {
      const l = a, op = tokens[i++], r = unary();
      a = op === '*' ? (v) => l(v) * r(v) : op === '/' ? (v) => l(v) / r(v) : (v) => l(v) % r(v);
    }
    return a;
  }
  function unary(): SizeExpr {
    if (tokens[i] === '-') { i++; const a = unary(); return (v) => -a(v); }
    if (tokens[i] === '+') { i++; return unary(); }
    return atom();
  }
  function atom(): SizeExpr {
    const t = tokens[i++];
    if (t === undefined) throw new Error('it ends too early');
    if (t === '(') { const a = sum(); take(')'); return a; }
    if (/^[\d.]/.test(t)) { const n = Number(t); return () => n; }
    if (t.startsWith('$')) {
      const name = t.slice(1);
      if (!known(name)) throw new Error(`there is no ${t} (use $WIDTH, $HEIGHT or a number input)`);
      return (v) => v(name) ?? NaN;
    }
    const f = Object.hasOwn(FUNCS, t) ? FUNCS[t] : undefined;
    if (!f) throw new Error(`unexpected "${t}"${known(t) ? ` (write $${t})` : ''}`);
    take('(');
    const args = [sum()];
    while (tokens[i] === ',') { i++; args.push(sum()); }
    take(')');
    if (args.length !== f.args) throw new Error(`${t}() takes ${f.args}`);
    return (v) => f.run(...args.map((a) => a(v)));
  }
  const out = sum();
  if (i < tokens.length) throw new Error(`unexpected "${tokens[i]}"`);
  return out;
}

export interface BufferSize { width?: SizeExpr; height?: SizeExpr }

/** The declared sizes per TARGET; a buffer without one is as big as the output. Throws on a bad or conflicting one. */
export function bufferSizes(passes: ISFPass[], known: (name: string) => boolean): Map<string, BufferSize> {
  const out = new Map<string, BufferSize>(), raw = new Map<string, unknown>();
  for (const p of passes) {
    if (!p.TARGET) continue;
    for (const [key, side] of [['WIDTH', 'width'], ['HEIGHT', 'height']] as const) {
      const value = p[key];
      if (value === undefined || value === null) continue;
      const id = `${key} ${p.TARGET}`;
      if (raw.has(id)) {
        if (raw.get(id) !== value) throw new Error(`Conflicting ${key} for target ${p.TARGET}`);
        continue;
      }
      raw.set(id, value);
      let expr: SizeExpr;
      try { expr = parseSize(value, known); }
      catch (e) { throw new Error(`PASSES ${key} of ${p.TARGET} (${JSON.stringify(value)}): ${(e as Error).message}`); }
      out.set(p.TARGET, { ...out.get(p.TARGET), [side]: expr });
    }
  }
  return out;
}

/** Whole pixels, at least 1 and at most `max`; `full` when the expression has no usable value (x/0). */
export function sidePixels(expr: SizeExpr | undefined, vars: SizeVars, full: number, max: number): number {
  const n = expr ? expr(vars) : full;
  return Number.isFinite(n) ? Math.min(max, Math.max(1, Math.floor(n))) : full;
}

// In a shader with sized buffers RENDERSIZE differs per pass, so IMG_PIXEL and IMG_SIZE need the size of
// the buffer they name. GLSL ES 1.00 can't ask a sampler for its size and its macros can't join names, so
// the calls are rewritten to use one uniform per buffer. A buffer passed through a function parameter or
// another macro can't be recognised; that (and an image input) uses the output size.
export const bufSizeName = (index: number) => `isf_BufSize${index}`;
export const OUTPUT_SIZE = 'isf_OutputSize';

export const sizedMacros = (names: string[]) => `uniform vec2 ${OUTPUT_SIZE};
${names.map((_, i) => `uniform vec2 ${bufSizeName(i)};`).join('\n')}
#define IMG_THIS_PIXEL(img) texture2D(img, isf_FragNormCoord)
#define IMG_THIS_NORM_PIXEL(img) texture2D(img, isf_FragNormCoord)
#define IMG_NORM_PIXEL(img, nc) texture2D(img, (nc))
#define IMG_PIXEL(img, pc) texture2D(img, (pc) / ${OUTPUT_SIZE})
#define IMG_SIZE(img) ${OUTPUT_SIZE}
#define ISF_BUF_PIXEL(size, img, pc) texture2D(img, (pc) / size)`;

/** Keeps every line where it was, so compile errors still point at the right one. */
export function useBufferSizes(body: string, names: string[]): string {
  return body.replace(/\bIMG_(PIXEL|SIZE)(\s*\(\s*)([A-Za-z_]\w*)(\s*[,)])/g, (all, kind: string, open: string, name: string, end: string) => {
    const i = names.indexOf(name);
    if (i < 0 || (kind === 'PIXEL') !== end.endsWith(',')) return all;
    return kind === 'PIXEL' ? `ISF_BUF_PIXEL${open}${bufSizeName(i)}, ${name}${end}` : `${open}${bufSizeName(i)}${end}`;
  });
}
