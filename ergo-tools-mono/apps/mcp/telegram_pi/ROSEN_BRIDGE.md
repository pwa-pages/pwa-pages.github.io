# QuorumGate and Rosen Bridge

This page describes the motivation, current status and future plans for QuorumGate in relation to Rosen Bridge.

For general information, installation, configuration and usage instructions, see the [main QuorumGate README](../README.md).

## Background and motivation

QuorumGate was initially developed with Rosen Bridge in mind. Although Rosen Bridge will remain an important focus of its development, QuorumGate is not specifically tied to Rosen Bridge.

The initial motivation was that setting up and maintaining a BNB Smart Chain node proved difficult and resource-intensive. At the same time, I did not want to rely on a single public RPC provider for my watchers.

There have also been discussions within the Rosen Bridge community about the risks of relying on individual public nodes.

QuorumGate addresses this by querying multiple RPC providers and requiring a strict majority before returning a successful response. If consensus cannot be reached, the request fails rather than returning an unverified result.

QuorumGate is not intended to replace running your own blockchain node, but to provide an alternative for those who cannot or do not want to run one.

## Current status

BNB Smart Chain (BSC) is currently supported.

I actively use QuorumGate myself for my own Rosen Bridge BSC watchers. It is not just a development or experimental setup, but part of my actual operational watcher infrastructure.

My watchers have successfully operated and reported through QuorumGate, including multiple consecutive days while I was away, without requiring manual intervention.

I continue to use QuorumGate myself and monitor its behaviour under real-world conditions. This operational experience also helps guide its further development.

QuorumGate is currently in beta. Majority consensus reduces reliance on individual RPC providers but does not guarantee that the returned blockchain data is correct or eliminate slashing risks.

## Transparency and security

QuorumGate is fully open source. Its source code, automated tests and release workflows are publicly available on GitHub.

Official releases are built through GitHub Actions and published to npm with verifiable build provenance. The release process includes automated testing, type checking, strict linting and manual approval before publication.

Users are encouraged to independently review the source code, consensus implementation and security aspects of QuorumGate. This can be done manually, using automated security analysis tools or with the assistance of their preferred AI coding or code review tools.

Independent reviews, identified issues and suggestions for improvements are very welcome.

Build provenance and automated checks provide additional transparency and confidence in the release process, but are not a substitute for an independent security audit. QuorumGate has not undergone such an audit.

## RPC provider selection

QuorumGate intentionally does not provide a predefined or recommended list of public RPC endpoints.

Public RPC providers may change their availability, rate limits, usage policies and reliability over time. Maintaining such a list could create a false impression that the listed providers are endorsed, independently verified or guaranteed to remain reliable.

Users are responsible for selecting and evaluating their own RPC providers. Where possible, providers should be independently operated to reduce the risk of relying on shared infrastructure or correlated failures.

Providing a commonly used default list could also concentrate traffic and dependencies on the same providers across multiple Rosen Bridge watchers, which would be contrary to the intended decentralization benefits of QuorumGate.

QuorumGate provides monitoring, performance statistics and diagnostic tools to help users evaluate their selected providers and make informed decisions.

## Recommended quorum configuration

QuorumGate requires a strict majority of all enabled RPC providers before returning a successful response.

| RPC providers | Required majority | Tolerated failures or disagreements | Recommendation |
|---|---|---|---|
| 1 | 1 | 0 | No redundancy |
| 2 | 2 | 0 | Not recommended |
| 3 | 2 | 1 | **Recommended starting point for BSC watchers** |
| 4 | 3 | 1 | Prefer 3 or 5 providers |
| 5 | 3 | 2 | Alternative for increased fault tolerance |
| 7 | 4 | 3 | Higher resource and RPC traffic requirements |

An odd number of RPC providers is generally recommended, as adding an additional provider to an odd-sized configuration increases the required majority without increasing the number of failures or disagreements that can be tolerated.

### Recommended configuration for Rosen Bridge BSC watchers: 2 out of 3

Based on my own operational experience and performance testing, I recommend starting with three independently operated RPC providers, requiring a majority of two.

This configuration provides a good balance between redundancy, response times, resource consumption and the ability of watchers to keep up with the blockchain.

Larger configurations, such as three out of five, may provide additional fault tolerance but can also increase resource consumption, upstream RPC traffic and response times.

The number of providers alone does not determine the reliability of a quorum. Five providers sharing the same underlying infrastructure are not necessarily more reliable than three independently operated providers.

Provider independence, availability, performance and infrastructure diversity should all be considered when selecting RPC providers.

Users should evaluate their configuration under their own operational conditions using the monitoring and diagnostic tools provided by QuorumGate.

The failure tolerance shown above assumes that the remaining providers return responses that satisfy the applicable consensus rules. A majority of providers returning incorrect information can still produce an incorrect result.

The required majority is never automatically reduced when providers become unavailable. If the required consensus cannot be reached, the request fails.

## Future plans

- Continue improving and validating BSC support.
- Add Ethereum support.
- Extend existing blockchain support with additional RPC methods where needed.
- Add support for other blockchains based on community demand.
- Explore a plugin architecture to make it easier for community members to contribute additional blockchain integrations.

The intention is to keep QuorumGate lightweight, generic and extensible, with future development guided in part by the needs and feedback of the community.

## Community involvement

The needs of the Rosen Bridge community can help shape the future development of QuorumGate.

If you would like to:

- Test QuorumGate with your watchers.
- Request support for another blockchain.
- Request additional RPC methods for an existing blockchain.
- Report issues or share operational experiences.
- Independently review the code and security.
- Contribute to its development.

Feel free to contact me directly or through the Rosen Bridge community.

- Personal Telegram: https://t.me/Pebblerye
- Rosen Bridge Telegram channel: https://t.me/rosenbridge_erg

Feedback, suggestions and contributions from Rosen Bridge watcher operators are particularly welcome.

## Getting started

See the [main QuorumGate README](../README.md) for installation, configuration and usage instructions.

The source code and published npm packages are available at:

- GitHub: https://github.com/pwa-pages/quorum-gate
- Gateway: https://www.npmjs.com/package/@pebblerye/quorum-gate
- Dashboard: https://www.npmjs.com/package/@pebblerye/quorum-gate-dashboard

## Project independence

QuorumGate is an independent, open-source project released under the MIT license. Although initially developed with Rosen Bridge in mind, it is not an official component of Rosen Bridge and can be used by other applications that rely on blockchain RPC providers.
