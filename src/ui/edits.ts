// Small pure helpers for the editor, kept out of the components so they can be unit-tested.
import { changedLines } from '../studio/claude';

/** True when the editor text differs from what is compiled and showing (line endings aside). */
export function unappliedEdits(source: string, applied: string): boolean {
  return source !== applied && source.replace(/\r\n/g, '\n') !== applied.replace(/\r\n/g, '\n');
}

/**
 * True when the editor holds text a human typed and hasn't applied. `lastOutside` is what the last
 * outside update (an agent's setSource) put there: if that failed to compile it is still "unapplied",
 * but it isn't the human's, and the agent must be able to replace it with a fix.
 */
export function humanEdits(source: string, applied: string, lastOutside: string | null): boolean {
  return unappliedEdits(source, applied) && (lastOutside === null || unappliedEdits(source, lastOutside));
}

/**
 * Why an agent's update is refused while the human has unapplied edits: what differs, and what clears it.
 * The /mcp endpoint has no force, so mcp.ts cuts the message at "or pass force:true"; keep that last.
 */
export function editsRefusal(source: string, applied: string, lastError: string | null): string {
  const MAX = 24;
  const lines = changedLines(applied, source).map((l) => `${l.kind} ${l.text.slice(0, 160)}`);
  const more = lines.length > MAX ? `\n(${lines.length - MAX} more changed lines)` : '';
  return `the human has unapplied edits in the editor (- is playing now, + is typed):\n${lines.slice(0, MAX).join('\n')}${more}\n`
    + (lastError ? `The last apply failed, which leaves edits unapplied: ${lastError.slice(0, 300)}\n` : '')
    + 'Sending a merged version is refused too. Only the human can clear this: ask them to press apply (Ctrl/Cmd+Enter in the editor) or revert. '
    + 'Then read viewer.getSource again and send your change, or pass force:true to replace them now (merge their edits in first; viewer.undo brings the old text back).';
}

/** File name for a shader title: "my shader (fork)" -> "my_shader_fork_.fs". Never empty, never a path. */
export function shaderFileName(title: string): string {
  const base = title.replace(/\.fs$/i, '').replace(/[^\w.-]+/g, '_').replace(/^\.+/, '').slice(0, 80);
  return `${base || 'shader'}.fs`;
}

/** Where a document came from. Its autosave belongs to it, not to its title. */
export type DocSource = { path: string } | { forkOf: string } | { title: string };

/** Short, stable hash (FNV-1a, 32-bit), for file names. Not for security. */
export function hash8(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** A document's identity as text. Paths compare case- and slash-insensitively (Windows). */
export function docId(doc: DocSource): string {
  return 'path' in doc ? `path:${doc.path.replace(/\\/g, '/').toLowerCase()}`
    : 'forkOf' in doc ? `fork:${doc.forkOf}`
    : `title:${doc.title}`;
}

/**
 * The autosave file for a document: readable name plus a hash of its identity, so two files that are
 * both called main.fs (in different folders) never share, or delete, each other's autosave.
 */
export function autosaveName(doc: DocSource, title: string): string {
  return `${shaderFileName(title).replace(/\.fs$/, '')}-${hash8(docId(doc))}.fs`;
}

/**
 * What to do with an autosaved copy when a shader is opened:
 *  'none'    nothing was autosaved, or it matches what is being opened
 *  'offer'   it differs: the human may want it back
 */
export function autosaveAction(opened: string, autosaved: string | null): 'none' | 'offer' {
  if (autosaved === null || !autosaved.trim()) return 'none';
  return unappliedEdits(autosaved, opened) ? 'offer' : 'none';
}
