# Get Address Statistics

Retrieve rewards a watcher earned for providing reports. The tool returns the
currently cached rewards whose output address matches the watcher's address;
each amount is a report reward earned by that watcher, not an unspecified
account balance.
Optionally provide `startDate` and `endDate` in `YYYY-MM-DD` format to filter
those rewards by their UTC calendar date. Both date boundaries are inclusive;
either boundary can be omitted. Without date filters, all cached rewards for the
requested address are returned.

## Response structure

The text content is a JSON array of cached rewards. The structured content is
an object containing the same array in its `rewards` property, as required by
MCP structured output. An empty array means no rewards are currently cached.
Each entry represents a reward earned for providing reports and contains
`inputDate` as an ISO 8601 UTC string and `amount` as the reward amount in whole
token units. The amount is already normalized using the asset's decimal
precision; it must not be divided by the decimal factor again.
Entries with an invalid date or amount cause an error rather than returning
incomplete data.

## Numeric display

Preserve full token precision in calculations and storage. In the UI, display
token amounts with up to 4 decimal places by default. For nonzero amounts with
an absolute value below 0.01, display up to 4 significant digits, respecting
the token's supported precision. Never display a nonzero token amount as zero,
and remove unnecessary trailing zeros.

## Data limitations

- The tool does not request a download; cached data may be incomplete or old.
- The cache can contain rewards for multiple addresses, but only rewards
  matching the requested address are returned. The address is omitted from
  each response entry.
- If cached reward data has not been loaded yet, the tool returns an error.
- These are individual reward amounts, not weekly chart data or currency values.
