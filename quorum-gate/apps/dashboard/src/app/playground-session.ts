import { Injectable, signal } from '@angular/core';

export interface PlaygroundTestCase {
  id: string;
  method: string;
  name: string;
  description: string;
  category: 'historical' | 'dynamic' | 'negative';
  request: {
    jsonrpc: '2.0';
    id: string | number | null;
    method: string;
    params?: unknown[];
  };
  originalRequest?: {
    jsonrpc: '2.0';
    id: string | number | null;
    method: string;
    params?: unknown[];
  };
  selected?: boolean;
  unavailableReason?: string;
  originalUnavailableReason?: string;
}

export interface PlaygroundDiscovery {
  referenceHeight: number;
  blockHash?: string;
  blockTimestamp?: string;
  transactionHash?: string;
  transactionIndex?: number;
  accountAddress?: string;
  contractAddress?: string;
  discoveryProviderId?: string;
  discoveryProviderName?: string;
  blockHashMatches?: Record<string, boolean>;
  transactionCount?: number;
  recentHeight?: number;
  recentBlockHash?: string;
  recentLogAddress?: string;
  recentLogTopic?: string;
  recentEmptyTopic?: string;
}

export interface ProviderExecution {
  providerId: string;
  providerName: string;
  executionTimestamp?: string;
  status: string;
  contacted: boolean;
  httpStatus?: number;
  durationMs?: number;
  responseSize: number;
  rawResponse: string;
  normalizedResponse?: string;
  transportError?: string;
  incomplete: boolean;
}

export interface JsonDifference {
  path: string;
  values: Record<string, string>;
}

export interface JsonComparison {
  differences: JsonDifference[];
  truncated: boolean;
}

export interface ExecutionResult {
  executionId: string;
  testCaseId: string;
  request: PlaygroundTestCase['request'];
  executionTimestamp?: string;
  status: string;
  error?: { code: number | null; message: string };
  selectedProviders: Array<{ id: string; name: string }>;
  selectedProviderCount: number;
  successfulResponseCount: number;
  failedProviderCount: number;
  comparedResponseCount: number;
  durationMs: number;
  providerOutcomes: ProviderExecution[];
  normalizationRules: unknown[];
  rawDifferences: JsonComparison;
  normalizedDifferences: JsonComparison;
  resolvedDifferences: JsonDifference[];
}

@Injectable({ providedIn: 'root' })
export class PlaygroundSession {
  readonly listeners = signal<
    Array<{
      id: string;
      slug: string;
      name: string;
      blockchain: string;
      endpoints: Array<{ id: string; name: string; enabled: boolean }>;
    }>
  >([]);
  readonly selectedListenerId = signal('');
  readonly selectedProviderIds = signal<string[]>([]);
  readonly referenceHeight = signal<number | null>(null);
  readonly discovery = signal<PlaygroundDiscovery | null>(null);
  readonly testCases = signal<PlaygroundTestCase[]>([]);
  readonly executionResults = signal<Record<string, ExecutionResult[]>>({});
  readonly search = signal('');
  readonly showRemainingDifferencesOnly = signal(false);
  readonly requestDrafts = signal<Record<string, string>>({});
  readonly requestValidationErrors = signal<Record<string, string>>({});
  readonly failedExecutionTestCaseIds = signal<string[]>([]);
  readonly runningTestCaseIds = signal<string[]>([]);
  readonly running = signal(false);
  readonly executionId = signal<string | null>(null);

  resetResults(): void {
    this.executionResults.set({});
  }

  reset(): void {
    this.selectedProviderIds.set([]);
    this.referenceHeight.set(null);
    this.discovery.set(null);
    this.testCases.set([]);
    this.executionResults.set({});
    this.search.set('');
    this.showRemainingDifferencesOnly.set(false);
    this.requestDrafts.set({});
    this.requestValidationErrors.set({});
    this.failedExecutionTestCaseIds.set([]);
    this.runningTestCaseIds.set([]);
  }
}
