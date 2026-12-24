import { describe, expect, it } from "vitest";
import { squash } from "@/lib/pulse-map/squash";
import { findSecrets } from "../secret-formats";

// Built here, so no key-shaped string sits in the repository.
const key = ["sk", "live", "9aZ8bY7cX6dW5eV4fU3gT2h"].join("_");

describe("a key on a very long line", () => {
  it("is not excused by a word far away in the same minified file", () => {
    expect(findSecrets(`${"var a=1;".repeat(500)}sample${"var b=2;".repeat(500)}"${key}"`)).toHaveLength(1);
    expect(findSecrets(`// example: ${key}`)).toHaveLength(0);
  });
  it("does not hold a scan up", () => {
    const t = performance.now();
    findSecrets(`-----BEGIN PRIVATE KEY-----`.repeat(14_000));
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});

describe("squash", () => {
  it("cuts a long run short and leaves ordinary code alone", () => {
    expect(squash(`a${" ".repeat(5_000)}b`)).toBe("a b");
    expect(squash(`a${"\n".repeat(5_000)}b`)).toBe("a\n\nb");
    expect(squash("A".repeat(9_000))).toHaveLength(100);
    const code = "export function a() {\n    return 1;\n}\n\n\n";
    expect(squash(code)).toBe(code);
  });
});
