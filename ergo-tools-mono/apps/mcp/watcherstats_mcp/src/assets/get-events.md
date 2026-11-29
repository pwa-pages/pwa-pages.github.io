# Get Events

Retrieve bridge events from transactions at all configured active permit bulk
addresses. The tool requests an events refresh and waits for every download
to finish.

## Response structure

The response contains an `events` array. Each event includes its source and
destination chain, addresses, amount, fees, token ids, and block id. The
structured response and text content contain the same JSON object.

## Data limitations

- Events are extracted from hot wallet outputs. The refresh normally scans
  30 days of transaction history; cached events may be older.
- The tool returns an error if a download fails or the refresh takes more than
  60 seconds.
