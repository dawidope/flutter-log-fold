import { BlockFormatter } from './registry';

const EMPTY_VALUE = '(empty)';

/**
 * Reads the value printed under `label`, looking at lines[from] up to lines[to].
 * talker_riverpod_logger puts it on the next line, or on the label line itself
 * when `printStateFullData` is off. Multi-line values: first non-empty line only.
 */
function readValue(lines: string[], label: string, from: number, to: number): string | null {
  const labelLine = lines[from]?.trim();
  if (!labelLine?.startsWith(label)) { return null; }
  const inline = labelLine.substring(label.length).trim();
  if (inline) { return inline; }
  if (from + 1 >= to) { return null; }
  for (let i = from + 1; i < to; i++) {
    const value = lines[i].trim();
    if (value) { return value; }
  }
  return EMPTY_VALUE;
}

export const riverpodFormatters: Record<string, BlockFormatter> = {
  'riverpod-update': (lines) => {
    // Lines[0]: [riverpod-update] | HH:MM:SS ... |
    // Lines[1]: X updated
    // Lines[2]: PREVIOUS state:
    // Lines[3]: prev-value (possibly multi-line)
    // ...
    // Lines[N]: NEW state:
    // Lines[N+1]: new-value (possibly multi-line)
    const nameMatch = lines[1]?.trim().match(/^(.+?)\s+updated$/);
    if (!nameMatch) { return null; }
    const newStateIdx = lines.findIndex((line, i) => i > 2 && line.trim().startsWith('NEW state:'));
    if (newStateIdx === -1) { return null; }
    const prevValue = readValue(lines, 'PREVIOUS state:', 2, newStateIdx);
    const newValue = readValue(lines, 'NEW state:', newStateIdx, lines.length);
    if (prevValue === null || newValue === null) { return null; }
    return `[riverpod-update] ${nameMatch[1]} | ${prevValue} -> ${newValue}`;
  },

  'riverpod-add': (lines) => {
    // Lines[0]: [riverpod-add] | HH:MM:SS ... |
    // Lines[1]: X initialized
    // Lines[2]: INITIAL state:
    // Lines[3]: state value (possibly multi-line)
    const nameMatch = lines[1]?.trim().match(/^(.+?)\s+initialized$/);
    if (!nameMatch) { return null; }
    const stateValue = readValue(lines, 'INITIAL state:', 2, lines.length);
    if (stateValue === null) { return null; }
    return `[riverpod-add] ${nameMatch[1]} | ${stateValue}`;
  },

  'riverpod-fail': (lines) => {
    // Lines[0]: [riverpod-fail] | HH:MM:SS ... |
    // Lines[1]: X failed
    // Lines[2]: ERROR:
    // Lines[3]: error (possibly multi-line, may start with an empty line)
    // ...
    // Lines[N]: STACK TRACE:
    const nameMatch = lines[1]?.trim().match(/^(.+?)\s+failed$/);
    if (!nameMatch) { return null; }
    const stackIdx = lines.findIndex((line, i) => i > 2 && line.trim() === 'STACK TRACE:');
    const error = readValue(lines, 'ERROR:', 2, stackIdx === -1 ? lines.length : stackIdx);
    if (error === null) { return null; }
    return `[riverpod-fail] ${nameMatch[1]} | ${error}`;
  },

  'riverpod-dispose': (lines) => {
    // Lines[0]: [riverpod-dispose] | HH:MM:SS ... |
    // Lines[1]: X disposed
    if (lines.length < 2) { return null; }
    const name = lines[1]?.trim().replace(/\s+disposed$/, '');
    return name ? `[riverpod-dispose] ${name}` : null;
  },
};
