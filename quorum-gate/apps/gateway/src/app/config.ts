import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseStrictJson } from '@quorum-gate/core';

export interface GatewayConfig {
  host: string;
  port: number;
  databasePath: string;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  monitoringRetention: number;
  managementApi: { bearerToken: string; allowPrivateUpstreams: boolean };
  maxRequestBytes: number;
  maxBatchSize: number;
  maxResponseBytes: number;
  maxConcurrentUpstreamRequests: number;
  monitoringQueueSize: number;
  diagnosticResponses: boolean;
  diagnosticRetentionDays: number;
  diagnosticMaxRecords: number;
}

export const DEFAULT_CONFIG: GatewayConfig = {
  host: 'localhost',
  port: 8080,
  databasePath: './data/quorumgate.sqlite',
  logLevel: 'info',
  monitoringRetention: 30,
  managementApi: {
    bearerToken: '',
    allowPrivateUpstreams: false,
  },
  maxRequestBytes: 1024 * 1024,
  maxBatchSize: 100,
  maxResponseBytes: 4 * 1024 * 1024,
  maxConcurrentUpstreamRequests: 32,
  monitoringQueueSize: 1000,
  diagnosticResponses: false,
  diagnosticRetentionDays: 7,
  diagnosticMaxRecords: 100,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function loadConfig(configPath?: string): GatewayConfig {
  const file = configPath ?? resolve(process.cwd(), 'quorumgate.json');
  let input: unknown = {};
  try {
    input = parseStrictJson(readFileSync(file, 'utf8'));
  } catch (error) {
    if (
      configPath ||
      (error instanceof Error && !('code' in error && error.code === 'ENOENT'))
    ) {
      throw new Error(
        `Unable to load configuration "${file}": ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (!isRecord(input)) {
    throw new Error('Configuration must be a JSON object');
  }
  const allowedKeys = new Set([
    'host',
    'port',
    'databasePath',
    'logLevel',
    'monitoringRetention',
    'managementApi',
    'maxRequestBytes',
    'maxBatchSize',
    'maxResponseBytes',
    'maxConcurrentUpstreamRequests',
    'monitoringQueueSize',
    'diagnosticResponses',
    'diagnosticRetentionDays',
    'diagnosticMaxRecords',
  ]);
  if (Object.keys(input).some((key) => !allowedKeys.has(key))) {
    throw new Error('Configuration contains an unknown setting');
  }
  const security = input.managementApi ?? {};
  if (!isRecord(security)) {
    throw new Error('managementApi must be a JSON object');
  }
  if (
    Object.keys(security).some(
      (key) => !['bearerToken', 'allowPrivateUpstreams'].includes(key),
    )
  ) {
    throw new Error('managementApi contains an unknown setting');
  }
  const config: GatewayConfig = {
    ...DEFAULT_CONFIG,
    ...input,
    managementApi: {
      ...DEFAULT_CONFIG.managementApi,
      ...security,
      bearerToken:
        process.env.QUORUMGATE_API_TOKEN ??
        (Object.prototype.hasOwnProperty.call(security, 'bearerToken')
          ? security['bearerToken']
          : DEFAULT_CONFIG.managementApi.bearerToken),
    },
  } as GatewayConfig;

  const invalidSettings: string[] = [];
  if (typeof config.host !== 'string' || !config.host) {
    invalidSettings.push('host must be a non-empty string');
  }
  if (
    !Number.isInteger(config.port) ||
    config.port < 1 ||
    config.port > 65535
  ) {
    invalidSettings.push('port must be an integer between 1 and 65535');
  }
  if (typeof config.databasePath !== 'string' || !config.databasePath) {
    invalidSettings.push('databasePath must be a non-empty string');
  }
  if (
    !['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'].includes(
      config.logLevel,
    )
  ) {
    invalidSettings.push(
      'logLevel must be fatal, error, warn, info, debug, trace, or silent',
    );
  }
  if (
    !Number.isInteger(config.monitoringRetention) ||
    config.monitoringRetention < 1
  ) {
    invalidSettings.push('monitoringRetention must be a positive integer');
  }
  if (typeof config.managementApi.bearerToken !== 'string') {
    invalidSettings.push('managementApi.bearerToken must be a string');
  } else if (
    config.managementApi.bearerToken.length > 0 &&
    config.managementApi.bearerToken.length < 32
  ) {
    invalidSettings.push(
      'managementApi.bearerToken must be empty or at least 32 characters',
    );
  }
  if (typeof config.managementApi.allowPrivateUpstreams !== 'boolean') {
    invalidSettings.push(
      'managementApi.allowPrivateUpstreams must be a boolean',
    );
  }
  if (!positiveInteger(config.maxRequestBytes)) {
    invalidSettings.push('maxRequestBytes must be a positive safe integer');
  }
  if (!positiveInteger(config.maxBatchSize)) {
    invalidSettings.push('maxBatchSize must be a positive safe integer');
  }
  if (!positiveInteger(config.maxResponseBytes)) {
    invalidSettings.push('maxResponseBytes must be a positive safe integer');
  }
  if (!positiveInteger(config.maxConcurrentUpstreamRequests)) {
    invalidSettings.push(
      'maxConcurrentUpstreamRequests must be a positive safe integer',
    );
  }
  if (!positiveInteger(config.monitoringQueueSize)) {
    invalidSettings.push('monitoringQueueSize must be a positive safe integer');
  }
  if (typeof config.diagnosticResponses !== 'boolean') {
    invalidSettings.push('diagnosticResponses must be a boolean');
  }
  if (!positiveInteger(config.diagnosticRetentionDays)) {
    invalidSettings.push(
      'diagnosticRetentionDays must be a positive safe integer',
    );
  }
  if (!positiveInteger(config.diagnosticMaxRecords)) {
    invalidSettings.push(
      'diagnosticMaxRecords must be a positive safe integer',
    );
  }
  if (invalidSettings.length > 0) {
    throw new Error(
      `Invalid application configuration: ${invalidSettings.join('; ')}`,
    );
  }
  config.databasePath = resolve(dirname(resolve(file)), config.databasePath);
  return config;
}

function positiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

export function configPathFromArgs(args: string[]): string | undefined {
  const index = args.indexOf('--config');
  if (index < 0) {
    return undefined;
  }
  const path = args[index + 1];
  if (!path || path.startsWith('--')) {
    throw new Error('--config requires a file path');
  }
  if (args.indexOf('--config', index + 1) >= 0) {
    throw new Error('--config may only be specified once');
  }
  return resolve(path);
}
