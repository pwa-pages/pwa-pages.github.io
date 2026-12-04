# Get My Watcher Statistics

Retrieve permit statistics for one or more watcher addresses. Supply a non-empty
`addresses` array of non-empty strings.

The tool returns the latest cached `PermitsChanged` snapshot filtered to the
requested addresses, without requesting a refresh. The response
contains a `permits` array in structured content and the same array as JSON
text. Each entry contains only `address`, `chainType`, `permitCount`, and
`activePermitCount`. An empty array means no permits were found for those addresses.

If no snapshot has been received, the tool returns an error. Cached data may
be incomplete, stale, or limited to addresses from an earlier request.
