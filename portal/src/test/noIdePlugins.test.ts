/** igni no longer supports the VS Code and JetBrains plugins, so no portal text may name them. */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !name.endsWith(".test.ts") ? [path] : [];
  });
}

describe("the portal names no IDE plugin", () => {
  it("never mentions VS Code or JetBrains", () => {
    const named = sources(SRC).filter((path) =>
      /VS ?Code|JetBrains/i.test(readFileSync(path, "utf8")),
    );
    expect(named).toEqual([]);
  });
});
