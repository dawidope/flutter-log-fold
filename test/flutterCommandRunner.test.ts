import { afterEach, describe, expect, it, vi } from 'vitest';

const ui = vi.hoisted(() => ({ command: '', terminal: undefined as any }));

vi.mock('vscode', () => {
  class EventEmitter<T> {
    private listeners = new Set<(value: T) => void>();
    event = (listener: (value: T) => void) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
    fire(value: T) { [...this.listeners].forEach((listener) => listener(value)); }
    dispose() { this.listeners.clear(); }
  }
  return {
    EventEmitter,
    window: {
      showInputBox: async () => ui.command,
      createTerminal: ({ pty }: any) => {
        const terminal = { pty, output: '', closed: false, show() {}, dispose() { pty.close(); } };
        pty.onDidWrite((text: string) => { terminal.output += text; });
        pty.onDidClose(() => { terminal.closed = true; });
        ui.terminal = terminal;
        setImmediate(() => pty.open());
        return terminal;
      },
    },
  };
});

import { promptAndRunFlutterCommand, FlutterTraceSession } from '../src/flutterCommandRunner';

const node = `"${process.execPath}"`;
const sessions: FlutterTraceSession[] = [];

async function run(command: string) {
  ui.command = command;
  const lines: string[] = [];
  const session = await promptAndRunFlutterCommand({
    title: 'test', defaultCommand: '', placeholder: '', onOutput: (text) => lines.push(text),
  });
  if (!session) { throw new Error('no session'); }
  sessions.push(session);
  const ended = new Promise<void>((resolve) => session.onDidStop(() => resolve()));
  return { session, lines, ended, terminal: ui.terminal };
}

const isAlive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

afterEach(() => { sessions.splice(0).forEach((session) => session.stop()); });

describe('promptAndRunFlutterCommand', () => {
  it('does nothing for an empty command', async () => {
    ui.command = '   ';
    expect(await promptAndRunFlutterCommand({
      title: '', defaultCommand: '', placeholder: '', onOutput: () => {},
    })).toBeUndefined();
  });

  it('keeps quoted arguments with spaces and shell characters in one piece', async () => {
    const { lines, ended } = await run(
      `${node} -p "process.argv.slice(1).join('|')" -- --dart-define="API_URL=https://example.com/api v1?a=1&b=2" --debug`);
    await ended;
    expect(lines).toEqual(['--dart-define=API_URL=https://example.com/api v1?a=1&b=2|--debug\n']);
  });

  it('writes CRLF to the terminal and plain lines to the parser', async () => {
    const { lines, ended, terminal } = await run(`${node} -e "console.log('one');console.log('two')"`);
    await ended;
    expect(lines).toEqual(['one\n', 'two\n']);
    expect(terminal.output).toContain('one\r\ntwo\r\n');
    expect(terminal.output).not.toMatch(/[^\r]\n/);
  });

  it('does not add an empty line when CRLF is split between chunks', async () => {
    const { lines, ended } = await run(
      `${node} -e "process.stdout.write('one\\r');setTimeout(()=>process.stdout.write('\\ntwo'),200)"`);
    await ended;
    expect(lines).toEqual(['one\n', 'two\n']);
  });

  it('keeps the terminal open after a failure until a key is pressed', async () => {
    const { ended, terminal } = await run(`${node} -e "console.error('No pubspec.yaml');process.exit(3)"`);
    await ended;
    expect(terminal.output).toContain('No pubspec.yaml');
    expect(terminal.output).toContain('exited with code 3');
    expect(terminal.closed).toBe(false);
    terminal.pty.handleInput('x');
    expect(terminal.closed).toBe(true);
  });

  it('forwards key presses to the process', async () => {
    const { lines, ended, terminal } = await run(
      `${node} -e "process.stdin.on('data',d=>{console.log('got '+d);process.exit()});console.log('ready')"`);
    await vi.waitFor(() => expect(lines).toContain('ready\n'), 5000);
    terminal.pty.handleInput('r');
    await ended;
    expect(lines).toContain('got r\n');
  });

  it('stops the whole process tree', async () => {
    const { session, lines } = await run(
      `${node} -e "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)']);console.log(process.pid+' '+c.pid);setInterval(()=>{},1000)"`);
    await vi.waitFor(() => expect(lines).toHaveLength(1), 5000);
    const pids = lines[0].trim().split(' ').map(Number);
    expect(pids.every(isAlive)).toBe(true);
    session.stop();
    await vi.waitFor(() => expect(pids.some(isAlive)).toBe(false), 5000);
  });
});
