import { describe, expect, it } from "vitest";
import { COLORS, prefersReducedMotion } from "./theme.js";

describe("theme", () => {
  it("exposes every palette token as a hex colour", () => {
    for (const [name, value] of Object.entries(COLORS)) {
      expect(value, `${name} is not a hex colour`).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it("resolves reduced motion to a boolean (false without a window)", () => {
    expect(prefersReducedMotion).toBe(false);
  });
});
