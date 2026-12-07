import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function loadToolDescription(fileName: string): string {
  try {
    return readFileSync(
      join(__dirname, 'assets', fileName),
      'utf8',
    ).trim();
  } catch (error) {
    throw new Error(`Failed to load MCP tool description "${fileName}".`, {
      cause: error,
    });
  }
}
