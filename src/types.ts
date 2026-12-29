export type LogCategory = string;

export const SEVERITY_LEVELS = ['info', 'error', 'warn', 'debug', 'verbose', 'critical'] as const;

export type LogSource = 'flutter' | 'system';

export interface LogEntry {
  id: number;
  type: 'talker-block' | 'plain';
  timestamp: string;
  summary: string;
  lines: string[];
  category: LogCategory;
  source: LogSource;
  formattedSummary?: boolean;
}

export interface ParserSettings {
  talkerBlocFormat: boolean;
  talkerRiverpodFormat: boolean;
  talkerRouteFormat: boolean;
  talkerStripTimestamp: boolean;
  maxBlockLines: number;
}

export interface BlockPatterns {
  blockStart: string;
  blockEnd: string;
  blockContentPrefix: string;
}

export interface ExtensionToWebviewMessage {
  command: 'log' | 'batch' | 'clear' | 'settings';
  entry?: LogEntry;
  entries?: LogEntry[];
  knownTags?: string[];
  collapseByDefault?: boolean;
  maxLogs?: number;
  tracingActive?: boolean;
  tracingDescription?: string;
}

export interface WebviewToExtensionMessage {
  command: 'clear' | 'ready' | 'stopTracing';
}

export const PRESETS: Record<string, BlockPatterns> = {
  talker: {
    blockStart: '┌──',
    blockEnd: '└──',
    blockContentPrefix: '│',
  },
  pretty: {
    blockStart: '╔══',
    blockEnd: '╚══',
    blockContentPrefix: '║',
  },
};
