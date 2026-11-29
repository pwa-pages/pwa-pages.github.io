export function toolError(message: string) {
  return {
    content: [{ type: 'text' as const, text: message }],
    isError: true as const,
  };
}

export function handleToolError(tool: string, operation: string, error: unknown) {
  console.error(`[${tool}] Error:`, error);
  const message = error instanceof Error ? error.message : String(error);
  return toolError(`${operation}: ${message}`);
}

export function handleBackgroundToolError(tool: string, error: unknown): void {
  console.error(`[${tool}] Background event failed:`, error);
}
