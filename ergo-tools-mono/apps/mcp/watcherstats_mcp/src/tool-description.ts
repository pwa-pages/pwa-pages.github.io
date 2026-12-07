import { readFileSync } from 'node:fs';

export function loadToolDescription(fileName: string): string {
  try {
    return readFileSync(
      new URL(`./assets/${fileName}`, import.meta.url),
      'utf8',
    ).trim();
  } catch (error) {
    throw new Error(`Failed to load MCP tool description "${fileName}".`, {
      cause: error,
    });
  }
}