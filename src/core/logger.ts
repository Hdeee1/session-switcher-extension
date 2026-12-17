export interface LogContext {
  readonly [key: string]: string | number | boolean | undefined;
}

export function logWarn(event: string, context?: LogContext): void {
  console.warn(JSON.stringify({ level: 'warn', event, ...context }));
}

export function logError(event: string, error: unknown, context?: LogContext): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ level: 'error', event, message, ...context }));
}
