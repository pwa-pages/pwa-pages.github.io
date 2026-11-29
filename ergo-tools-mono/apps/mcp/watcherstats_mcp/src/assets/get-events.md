# Get Events

Retrieve bridge events from transactions at all configured active permit bulk
addresses. The tool requests an events refresh and waits for every download
to finish.

## Parameters

All parameters are optional:

- `sortBy`: `amount`, `amountUSD`, `amountEUR`, `bridgeFee`, `networkFee`,
  or `date`. Without it, events retain their snapshot order.
- `sortOrder`: `asc` (default) or `desc`; requires `sortBy`. Equal values
  retain their snapshot order.
- `offset`: non-negative number of events to skip, default 0.
- `limit`: positive maximum number of events to return. Omit it to return all
  remaining events.

Sorting happens before pagination. Amounts and fees are sorted as numeric
values; dates are sorted chronologically. Invalid values in the selected sort
field cause an error rather than an unreliable ordering.

## Response structure

The response contains an `events` array. Each event includes its source and
destination chain, addresses, amount, fees, token ids, and block id. The
structured response and text content contain the same JSON object.
When `offset` or `limit` is supplied, the response also contains `pagination`:
`total` is the number of events before paging, `offset` is the requested
offset, `limit` is the requested limit (or `null` if omitted), and `hasMore`
indicates whether more events follow the returned page.

## Data limitations

- Events are extracted from hot wallet outputs. The refresh normally scans
  30 days of transaction history; cached events may be older.
- The tool returns an error if a download fails or the refresh takes more than
  60 seconds.
