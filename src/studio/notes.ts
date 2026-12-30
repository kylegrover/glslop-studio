// Things about a shader that compile fine and still surprise people, for the results agents get. Empty
// today: the last one (glslop.com ignoring pass sizes) went away when the site moved to @glslop/core 0.1.3.
// Add a check here when the studio and the site disagree about a shader again.

export function isfNotes(_isf: string): string[] {
  return [];
}

/** Adds `notes` to a tool result, only when there are any. */
export const withNotes = <T extends object>(result: T, isf: string): T & { notes?: string[] } => {
  const notes = isfNotes(isf);
  return notes.length ? { ...result, notes } : result;
};
