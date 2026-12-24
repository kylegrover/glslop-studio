// Things about a shader that compile fine and still surprise people, for the results agents get.
import { parseISF } from '@glslop/core/parse';

export function isfNotes(isf: string): string[] {
  const p = parseISF(isf);
  if (!p.ok) return [];
  const sized = (p.isf.passes ?? []).filter((x) => x.WIDTH !== undefined || x.HEIGHT !== undefined);
  if (!sized.length) return [];
  return [`WIDTH and HEIGHT in PASSES are ignored here (${sized.map((x) => x.TARGET ?? 'the last pass').join(', ')}): every buffer is RENDERSIZE. `
    + 'For a small data table, write it in the corner by gl_FragCoord and read it with IMG_PIXEL(name, cell + 0.5), not with 0 to 1 coordinates.'];
}

/** Adds `notes` to a tool result, only when there are any. */
export const withNotes = <T extends object>(result: T, isf: string): T & { notes?: string[] } => {
  const notes = isfNotes(isf);
  return notes.length ? { ...result, notes } : result;
};
