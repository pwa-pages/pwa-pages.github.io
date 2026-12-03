# Get Bridge Transactions and Transfers

Use this tool for bridge events, transactions, transfers, txs, txns, cross-chain
transfers, bridge transactions, bridge transfers, bridge activity, or related
transaction/transfer history.
It retrieves them from all configured active permit bulk addresses. The tool
requests an events refresh and waits for every download to finish.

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

The response contains an `events` array. Each event includes `amount`,
`bridgeFee`, `networkFee`, `amountUSD`, `amountEUR`, and `date` when available.
The amount and fee fields are expressed in the source token's display units,
normalized using the token's significant precision. The USD and EUR fields are
fiat estimates for the amount. Unknown token mappings or unavailable market
prices may result in unavailable values (shown as `null` in the text JSON).

The structured response and text content contain the same JSON object.
When `offset` or `limit` is supplied, the response also contains `pagination`:
`total` is the number of events before paging, `offset` is the requested
offset, `limit` is the requested limit (or `null` if omitted), and `hasMore`
indicates whether more events follow the returned page.

## Numeric display

Preserve full token precision in calculations and storage. In the UI, display
token amounts with up to 4 decimal places by default. For nonzero amounts with
an absolute value below 0.01, display up to 4 significant digits, respecting
the token's supported precision. Never display a nonzero token amount as zero,
and remove unnecessary trailing zeros. Display fiat currency values with
exactly 2 decimal places.

## Data limitations

- Transactions with timestamps earlier than November 26, 2026 00:00 UTC
   are not shown.
- Events are extracted from hot wallet outputs. The refresh normally scans
  30 days of transaction history; cached events may be older.
- The tool returns an error if a download fails or the refresh takes more than
  60 seconds.
