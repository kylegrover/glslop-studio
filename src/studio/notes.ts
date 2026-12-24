// Things about a shader that compile fine and still surprise people, for the results agents get.
import { parseISF } from '@glslop/core/parse';

export function isfNotes(isf: string): string[] {
  const p = parseISF(isf);
  if (!p.ok) return [];
  const sized = (p.isf.passes ?? []).filter((x) => x.WIDTH !== undefined || x.HEIGHT !== undefined);
  if (!sized.length) return [];
  return [`glslop.com doesn't support WIDTH and HEIGHT in PASSES yet (${sized.map((x) => x.TARGET ?? 'the last pass').join(', ')}): it draws every buffer at full size, so this can look different there.`];
}

/** Adds `notes` to a tool result, only when there are any. */
export const withNotes = <T extends object>(result: T, isf: string): T & { notes?: string[] } => {
  const notes = isfNotes(isf);
  return notes.length ? { ...result, notes } : result;
};
