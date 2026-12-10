// placePath's search request carries the bypass secret. Playwright follows redirects with
// it (only authorization and cookie are dropped across origins) and prints every request
// header in a failed request's error, so the request must not follow redirects and a
// failure must not show the secret.
import type { APIRequestContext } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";

import { BYPASS_HEADER, placePath } from "../e2e/deployed";

const target = { baseURL: "https://site.example", secret: "test-secret-not-real-123" };

function fakeRequest(get: (url: string, options?: Record<string, unknown>) => unknown) {
  return { get: vi.fn(get) } as unknown as APIRequestContext & { get: ReturnType<typeof vi.fn> };
}

describe("placePath on a deployed site", () => {
  it("doesn't follow redirects with the secret", async () => {
    const request = fakeRequest(async () => ({
      ok: () => true,
      status: () => 200,
      json: async () => ({ results: [{ key: "osm:node/1" }] }),
    }));
    await placePath(request, target);
    const options = request.get.mock.calls[0][1] as Record<string, unknown>;
    expect(options.maxRedirects).toBe(0);
    expect((options.headers as Record<string, string>)[BYPASS_HEADER]).toBe(target.secret);
  });

  it("keeps the secret out of a failed request's error", async () => {
    const request = fakeRequest(async () => {
      throw new Error(
        `apiRequestContext.get: connect ETIMEDOUT\nCall log:\n  - → GET ${target.baseURL}/api/v1/search\n` +
          `    - ${BYPASS_HEADER}: ${target.secret}\n`,
      );
    });
    const error = await placePath(request, target).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).message)).not.toContain(target.secret);
    expect(String((error as Error).message)).toContain("ETIMEDOUT");
  });

  it("reports a redirect as a failure, not a place", async () => {
    const request = fakeRequest(async () => ({ ok: () => false, status: () => 302, json: async () => ({}) }));
    await expect(placePath(request, target)).rejects.toThrow("HTTP 302");
  });
});
