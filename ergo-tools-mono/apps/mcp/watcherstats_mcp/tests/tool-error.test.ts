import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  handleBackgroundToolError,
  handleToolError,
  toolError,
} from '../src/tool-error.js';

test('formats a tool error response without changing its message', () => {
  assert.deepEqual(toolError('Not available.'), {
    content: [{ type: 'text', text: 'Not available.' }],
    isError: true,
  });
});

test('logs and formats Error and non-Error failures', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const error = new Error('download failed');
  assert.deepEqual(handleToolError('ExampleTool', 'Failed to retrieve data', error), {
    content: [{ type: 'text', text: 'Failed to retrieve data: download failed' }],
    isError: true,
  });
  assert.deepEqual(handleToolError('ExampleTool', 'Failed to retrieve data', 'offline'), {
    content: [{ type: 'text', text: 'Failed to retrieve data: offline' }],
    isError: true,
  });
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [
    ['[ExampleTool] Error:', error],
    ['[ExampleTool] Error:', 'offline'],
  ]);
});

test('logs background failures without constructing a tool response', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const error = new Error('refresh failed');
  assert.equal(handleBackgroundToolError('ExampleTool', error), undefined);
  assert.deepEqual(log.mock.calls[0].arguments, [
    '[ExampleTool] Background event failed:', error,
  ]);
});
