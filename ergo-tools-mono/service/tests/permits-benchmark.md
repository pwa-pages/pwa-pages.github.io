# Permit selection benchmark

Run the correctness tests and benchmark with:

```sh
node --import tsx --test service/tests/permits.data.service.test.mjs
PERMIT_BENCHMARK_OUTPUT=/path/to/results.json node --import tsx service/tests/permits.performance.mjs
```

The benchmark uses a deterministic synthetic in-memory dataset; it does not
access or modify a database. It compares every returned permit, including order,
against the preserved original algorithm. The optional JSON output contains all
returned permits and the measurements. Times include cloning the test data.
Event-loop delay is measured with `monitorEventLoopDelay` at 10 ms resolution,
so its maximum includes approximately one sampling interval.

Baseline recorded before modifying the implementation, Node v25.1.0,
Europe/Amsterdam: 8,892 inputs, 7,062 results, two warm-ups and five iterations.
Elapsed times (ms): 141.91, 87.07, 66.79, 74.60, 98.88.
Maximum event-loop delays (ms): 148.37, 97.32, 76.15, 82.84, 109.31.
After optimization on the same dataset: elapsed times (ms) 66.69, 49.58,
38.46, 42.34, 51.00; maximum delays (ms) 77.14, 59.80, 46.79, 52.56,
61.24. Median elapsed time fell from 87.07 ms to 49.58 ms, and median maximum
delay fell from 97.32 ms to 59.80 ms. The saved full results were identical.
These synthetic figures are not a substitute for measurements on a real reports
database; no database snapshot was available for this run.
