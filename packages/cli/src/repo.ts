import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Absolute path of a file given relative to the repository root. */
export const repoPath = (path: string): string => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

export const readRepoFile = (path: string): string => readFileSync(repoPath(path), "utf8");
