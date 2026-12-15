import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

it("contracts.ts matches the code block in docs/contracts.md", () => {
  const spec = /```ts\n([\s\S]*?)```/.exec(read("docs/contracts.md"))?.[1];
  const [, ...code] = read("packages/core/src/contracts.ts").split("\n\n");
  expect(spec).toBeTruthy();
  expect(code.join("\n\n")).toBe(spec);
});
