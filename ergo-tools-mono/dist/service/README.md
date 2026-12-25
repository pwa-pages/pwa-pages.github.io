# service

This library was generated with [Nx](https://nx.dev).

## Endpoint configuration

Each `UrlAction` maps to a `UrlConfigSet` containing a primary endpoint and an
optional retry endpoint. `getUrl()` returns the primary endpoint configuration,
and `getRetryUrl()` returns the retry configuration or the primary configuration
when no retry endpoint is configured. Each configuration includes its URL and
`isNode` flag; node and explorer endpoints use different APIs.

Transaction downloads retry once with the retry endpoint after a failed attempt,
including HTTP errors, network errors, and invalid responses. If both attempts
fail, the retry error is propagated to the caller.

## Building

Run `nx build service` to build the library.
