import * as vscode from 'vscode';
import { ChildProcessWithoutNullStreams, spawn } from 'child_process';

export interface FlutterCommandRunnerOptions {
  title: string;
  defaultCommand: string;
  placeholder: string;
  onOutput: (text: string) => void;
  cwd?: string;
}

export interface FlutterTraceSession extends vscode.Disposable {
  readonly commandLine: string;
  readonly onDidStop: vscode.Event<void>;
  stop(): void;
}

export async function promptAndRunFlutterCommand(options: FlutterCommandRunnerOptions): Promise<FlutterTraceSession | undefined> {
  const command = await vscode.window.showInputBox({
    prompt: 'Edit the command then press Enter to run',
    value: options.defaultCommand,
    placeHolder: options.placeholder,
  });

  const commandLine = command?.trim();
  if (!commandLine) {
    return undefined;
  }

  const pty = new FlutterCommandPseudoterminal(commandLine, options.onOutput, options.cwd);
  const terminal = vscode.window.createTerminal({ name: options.title, pty });
  const session = new FlutterTraceSessionImpl(commandLine, terminal, pty);
  terminal.show(true);
  return session;
}

class FlutterCommandPseudoterminal implements vscode.Pseudoterminal {
  private readonly writeEmitter = new vscode.EventEmitter<string>();
  private readonly closeEmitter = new vscode.EventEmitter<number | void>();
  private readonly exitEmitter = new vscode.EventEmitter<void>();
  private childProcess?: ChildProcessWithoutNullStreams;
  private flushOutput: () => void = () => {};
  private exitCode?: number;
  private hasEnded = false;
  private isClosed = false;

  public readonly onDidWrite = this.writeEmitter.event;
  /** Closes the terminal tab. Fired only after the user has had a chance to read the output. */
  public readonly onDidClose = this.closeEmitter.event;
  /** The command ended or the terminal was closed. Fired once. */
  public readonly onDidEnd = this.exitEmitter.event;

  constructor(
    private readonly commandLine: string,
    private readonly onOutput: (text: string) => void,
    private readonly cwd?: string,
  ) {}

  open(): void {
    if (this.isClosed) {
      return;
    }

    this.write(`> ${this.commandLine}\n`);

    // The command line goes to the shell exactly as typed, so quoting works like in a normal terminal.
    const child = spawn(this.commandLine, {
      cwd: this.cwd,
      env: { ...process.env },
      shell: true,
      // Own process group, so that stopping also reaches the processes started by the shell.
      detached: process.platform !== 'win32',
    });
    this.childProcess = child;

    const stdout = new LineBuffer(this.onOutput);
    const stderr = new LineBuffer(this.onOutput);
    this.flushOutput = () => {
      stdout.flush();
      stderr.flush();
    };

    for (const [stream, lines] of [[child.stdout, stdout], [child.stderr, stderr]] as const) {
      stream.setEncoding('utf8');
      stream.on('data', (data: string) => {
        this.write(data);
        lines.push(data);
      });
    }

    // Writing to a process that has just exited must not crash the extension host.
    child.stdin.on('error', () => {});

    child.on('error', (error) => {
      this.write(`\n[flutter-log-fold] failed to start: ${error.message}\n`);
      this.end(1);
    });

    child.on('close', (code) => this.end(code ?? undefined));
  }

  handleInput(data: string): void {
    if (this.hasEnded) {
      this.closeEmitter.fire(this.exitCode);
      return;
    }

    if (data === '\u0003') {
      this.terminate();
      return;
    }

    if (this.childProcess?.stdin.writable) {
      this.childProcess.stdin.write(data);
    }
  }

  /** Called by VS Code when the terminal is closed, and by the session when tracing is stopped. */
  close(): void {
    this.isClosed = true;
    this.terminate();
    this.end(undefined);
  }

  private write(text: string): void {
    // A terminal needs CRLF; a bare LF moves down without returning to column 0.
    this.writeEmitter.fire(text.replace(/\r?\n/g, '\r\n'));
  }

  private end(exitCode: number | undefined): void {
    if (this.hasEnded) {
      return;
    }

    this.hasEnded = true;
    this.exitCode = exitCode;
    this.flushOutput();
    if (!this.isClosed) {
      this.write(`\n[flutter-log-fold] process exited with code ${exitCode ?? 'unknown'}. Press any key to close the terminal.\n`);
    }
    this.exitEmitter.fire();
  }

  private terminate(): void {
    const child = this.childProcess;
    // Once the process is gone its PID may already belong to something else.
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) {
      return;
    }

    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
      killer.on('error', () => child.kill());
      return;
    }

    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

/** Splits a stream into complete lines, also when a CRLF is split between two chunks. */
class LineBuffer {
  private pending = '';

  constructor(private readonly onLine: (text: string) => void) {}

  push(data: string): void {
    const parts = (this.pending + data).split(/\r\n|\n|\r(?!$)/);
    this.pending = parts.pop() ?? '';
    for (const part of parts) {
      this.onLine(part + '\n');
    }
  }

  flush(): void {
    const rest = this.pending.replace(/\r$/, '');
    this.pending = '';
    if (rest.length > 0) {
      this.onLine(rest + '\n');
    }
  }
}

class FlutterTraceSessionImpl implements FlutterTraceSession {
  public readonly onDidStop: vscode.Event<void>;

  constructor(
    public readonly commandLine: string,
    private readonly terminal: vscode.Terminal,
    private readonly pty: FlutterCommandPseudoterminal,
  ) {
    this.onDidStop = pty.onDidEnd;
  }

  stop(): void {
    this.pty.close();
    this.terminal.dispose();
  }

  dispose(): void {
    this.stop();
  }
}
