export type BlockchainId = 'bsc';

export type EndpointRole = 'primary' | 'validator';

export interface EndpointAuthentication {
  type: 'bearer' | 'basic';
  token?: string;
  username?: string;
  password?: string;
}

export interface UpstreamEndpoint {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  role: EndpointRole;
  authentication?: EndpointAuthentication;
  authenticationConfigured?: boolean;
  authenticationType?: EndpointAuthentication['type'];
}

export interface RpcListener {
  id: string;
  slug: string;
  name: string;
  blockchain: BlockchainId;
  enabled: boolean;
  quorum: number;
  timeoutMs: number;
  endpoints: UpstreamEndpoint[];
}

export type RpcListenerInput = RpcListener;

export interface ListenerSummary extends Omit<RpcListener, 'endpoints'> {
  endpoints: Omit<UpstreamEndpoint, 'authentication'>[];
  providerAvailability: number;
  successfulVerifications: number;
  failedVerifications: number;
}

export interface ManagementApiError {
  error: string;
  message: string;
}

export interface EndpointTestResult {
  endpointId: string;
  success: boolean;
  latencyMs?: number;
  error?: string;
}

export interface VerificationRecord {
  id: number;
  listenerId: string;
  timestamp: string;
  success: boolean;
  agreeingProviders: number;
  totalProviders: number;
  durationMs: number;
  timedOutProviders: number;
  disagreements: number;
}

export interface ListenerStatistics {
  successfulVerifications: number;
  failedVerifications: number;
  disagreements: number;
  timeouts: number;
  averageLatencyMs: number | null;
}

export interface ConfigurationExport {
  version: 1;
  listeners: RpcListener[];
}
