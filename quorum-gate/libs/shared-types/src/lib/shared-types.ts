export type BlockchainId = 'bsc';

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
  diagnosticResponses?: boolean;
  endpoints: UpstreamEndpoint[];
}

export type RpcListenerInput = RpcListener;

export interface ListenerSummary extends Omit<RpcListener, 'endpoints'> {
  endpoints: Omit<UpstreamEndpoint, 'authentication'>[];
  quorumValid: boolean;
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
  outcome?: 'success' | 'failed' | 'rejected';
  batchId?: string | null;
  method?: string | null;
  errorCode?: number | null;
  agreeingProviders: number;
  totalProviders: number;
  durationMs: number;
  timedOutProviders: number;
  disagreements: number;
  details: VerificationDetails | null;
}

export interface VerificationDetails {
  groups: Array<{ endpointIds: string[]; count: number }>;
  agreedResponse?: string;
  consensus?: {
    strategy: string;
    agreement: 'exact' | 'support';
    requiredQuorum: number;
    validResponses: number;
    decision: 'accepted' | 'rejected';
    selectedEndpoint?: string;
    rejectionReason?: string;
    diagnostics?: Record<string, unknown>;
  };
  outcomes: Array<{
    endpointId: string;
    endpointName?: string;
    status:
      | 'matching'
      | 'disagreeing'
      | 'unresolved'
      | 'invalid'
      | 'timed-out'
      | 'unavailable'
      | 'cancelled'
      | 'response'
      | 'rate-limited'
      | 'http-error'
      | 'not-dispatched';
  }>;
}

export interface VerificationDiagnostics {
  consensus?: VerificationDetails['consensus'];
  incomingRequest?: string;
  outgoingResponse?: string;
  requestOmitted?: string;
  responseOmitted?: string;
  /**
   * JSON paths (dot-separated, e.g. "result.size") excluded from quorum
   * comparison by the blockchain handler's normalization rules for this
   * request. Differences limited to these paths are intentional exclusions,
   * not provider disagreements; each endpoint's `original` payload still
   * reports its own value for them.
   */
  excludedPaths?: string[];
  endpoints: Array<{
    endpointId: string;
    state: 'completed' | 'timed-out' | 'cancelled' | 'never-dispatched';
    httpStatus?: number;
    latencyMs?: number;
    error?: string;
    original?: string;
    normalized?: string;
    normalizationOmitted?: string;
    responseOmitted?: string;
    group?: number;
  }>;
  omitted?: string;
}

export type DiagnosticStatus = 'available' | 'disabled' | 'expired' | 'missing';

export interface ListenerStatistics {
  successfulVerifications: number;
  failedVerifications: number;
  rejectedRequests?: number;
  disagreements: number;
  timeouts: number;
  averageLatencyMs: number | null;
}

export interface ConfigurationExport {
  version: 2;
  listeners: RpcListener[];
}
