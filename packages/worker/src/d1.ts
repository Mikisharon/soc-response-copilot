// The parts of the Cloudflare D1 API this Worker uses. Declared here so the code needs no global Workers types,
// which conflict with the Node types used by the rest of the repository.
export interface D1Result<T = unknown> {
  results: T[];
  meta: { changes: number };
}
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

export interface Env {
  soc_copilot: D1Database;
  ALLOWED_ORIGINS?: string;
}
