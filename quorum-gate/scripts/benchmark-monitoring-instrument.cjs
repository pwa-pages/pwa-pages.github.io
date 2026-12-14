const { DatabaseSync, StatementSync } = require('node:sqlite');

let counts = { transactions: 0, mutations: 0, changedRows: 0 };
let durations = [];
const states = new WeakMap();
const statements = new WeakMap();
const prepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function (sql) {
  const statement = prepare.call(this, sql);
  statements.set(statement, this);
  return statement;
};
const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql) {
  const command = sql.trim().toUpperCase();
  const result = exec.call(this, sql);
  const state = states.get(this) ?? { depth: 0, changed: false };
  if (command.startsWith('BEGIN') || command.startsWith('SAVEPOINT')) {
    if (state.depth === 0) {
      state.startedAt = process.hrtime.bigint();
    }
    state.depth++;
  } else if (command.startsWith('COMMIT') || command.startsWith('ROLLBACK;')) {
    if (state.depth > 0 && state.changed) {
      counts.transactions++;
      durations.push(Number(process.hrtime.bigint() - state.startedAt) / 1e6);
    }
    state.depth = 0;
    state.changed = false;
  } else if (command.startsWith('RELEASE')) {
    if (state.depth === 1 && state.changed) {
      counts.transactions++;
      durations.push(Number(process.hrtime.bigint() - state.startedAt) / 1e6);
      state.changed = false;
    }
    state.depth = Math.max(0, state.depth - 1);
  }
  states.set(this, state);
  return result;
};

const run = StatementSync.prototype.run;
StatementSync.prototype.run = function (...args) {
  const result = run.apply(this, args);
  if (/^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(this.sourceSQL)) {
    counts.mutations++;
    counts.changedRows += Number(result.changes);
    if (Number(result.changes) > 0) {
      const state = states.get(statements.get(this));
      if (state && state.depth > 0) {
        state.changed = true;
      } else {
        counts.transactions++;
      }
    }
  }
  return result;
};

globalThis[Symbol.for('quorumgate.benchmark')] = {
  reset() {
    counts = { transactions: 0, mutations: 0, changedRows: 0 };
    durations = [];
    if (process.env.QUORUMGATE_BENCHMARK_TRACE) {
      process.stderr.write('QUORUMGATE_BENCHMARK_START\n');
    }
  },
  snapshot() {
    if (process.env.QUORUMGATE_BENCHMARK_TRACE) {
      process.stderr.write('QUORUMGATE_BENCHMARK_END\n');
    }
    const ordered = [...durations].sort((a, b) => a - b);
    return {
      ...counts,
      measuredTransactionP95Ms: ordered.length
        ? ordered[Math.ceil(ordered.length * 0.95) - 1]
        : 0,
      measuredTransactionMaxMs: ordered.length
        ? ordered[ordered.length - 1]
        : 0,
    };
  },
};
