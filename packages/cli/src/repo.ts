import { readFileSync } from "node:fs";

/** Reads a file by its path relative to the repository root. */
export const readRepoFile = (path: string): string =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
