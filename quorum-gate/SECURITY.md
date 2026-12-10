# Security policy

Report suspected vulnerabilities privately through the repository's GitHub
security advisory reporting feature. Do not include sensitive details in public
issues.

QuorumGate is an early implementation and should not be treated as a full-node
or light-client security boundary. Its quorum is based on independent RPC
responses, not cryptographic proofs. Protect the management token, SQLite
database, configuration file, and backups. Upstream authentication values are
stored in plaintext.

The management API is disabled until a bearer token is configured. Configure a
random token with at least 32 characters and keep the API on a trusted network.
Private upstream addresses are blocked unless an administrator explicitly
enables `managementApi.allowPrivateUpstreams`. The gateway binds to localhost
by default and does not provide TLS; use trusted transport security before
exposing it remotely.

See [README.md](./README.md) for implemented safeguards, supported methods, and
known limitations.
