import { afterEach, describe, expect, it } from "vite-plus/test";
import { gemini } from "../src/adapters/gemini";

describe("adapter env-var fallbacks", () => {
  const originalGemini = process.env.GEMINI_API_KEY;
  const originalGoogle = process.env.GOOGLE_API_KEY;

  afterEach(() => {
    process.env.GEMINI_API_KEY = originalGemini;
    process.env.GOOGLE_API_KEY = originalGoogle;
  });

  it("gemini.checkAuthenticated returns true when GEMINI_API_KEY is set", async () => {
    process.env.GEMINI_API_KEY = "fake-key";
    delete process.env.GOOGLE_API_KEY;
    const adapter = gemini();
    expect(await adapter.checkAuthenticated?.()).toBe(true);
  });

  it("gemini.checkAuthenticated returns true when GOOGLE_API_KEY is set", async () => {
    delete process.env.GEMINI_API_KEY;
    process.env.GOOGLE_API_KEY = "fake-key";
    const adapter = gemini();
    expect(await adapter.checkAuthenticated?.()).toBe(true);
  });
});
