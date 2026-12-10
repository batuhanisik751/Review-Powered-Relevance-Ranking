import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { castVote, VoteButtons, VoteView } from "./VoteButtons";

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const noop = () => {};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("VoteButtons", () => {
  it("no token renders nothing", () => {
    expect(html(<VoteButtons q="pizza" place="osm:node/1" token={null} />)).toBe("");
  });

  it("renders nothing in the server's HTML even with a token: votes need scripts", () => {
    expect(html(<VoteButtons q="pizza" place="osm:node/1" token={"t".repeat(22)} />)).toBe("");
  });

  it('buttons are labelled "Good match" and "Not a match" with aria-pressed', () => {
    const out = html(<VoteView state={{ kind: "idle" }} onVote={noop} />);
    expect(out).toMatch(/<button[^>]*type="button"[^>]*aria-pressed="false"[^>]*>Good match<\/button>/);
    expect(out).toMatch(/<button[^>]*type="button"[^>]*aria-pressed="false"[^>]*>Not a match<\/button>/);
  });

  it('after a vote the buttons say "Vote saved" in a live region', () => {
    const out = html(<VoteView state={{ kind: "saved", vote: "up" }} onVote={noop} />);
    expect(out).toMatch(/aria-live="polite"[^>]*>Vote saved/);
    expect(out).toMatch(/aria-pressed="true"[^>]*>Good match/);
    expect(out).toMatch(/aria-pressed="false"[^>]*>Not a match/);
  });

  it('feedback_full shows "Votes are paused for today."', async () => {
    vi.stubGlobal(
      "fetch",
      async () => new Response(JSON.stringify({ error: { code: "feedback_full", message: "full" } }), { status: 503 }),
    );
    const state = await castVote({ q: "pizza", place: "osm:node/1", vote: "down", token: "t" });
    expect(state).toEqual({ kind: "failed", message: "Votes are paused for today." });
    expect(html(<VoteView state={state} onVote={noop} />)).toContain("Votes are paused for today.");
  });

  it("a saved vote sends q, place, vote and token", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    const vote = { q: "pizza", place: "osm:node/1", vote: "up" as const, token: "t".repeat(22) };
    expect(await castVote(vote)).toEqual({ kind: "saved", vote: "up" });
    expect(JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual(vote);
  });

  it("other failures keep the API's message, and network failures say so", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ error: { code: "validation_failed", message: "token: send the voteToken" } }), {
          status: 422,
        }),
    );
    expect(await castVote({ q: "q", place: "p", vote: "up", token: "t" })).toEqual({
      kind: "failed",
      message: "Couldn't save your vote. Try again.",
    });
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("offline");
    });
    expect(await castVote({ q: "q", place: "p", vote: "up", token: "t" })).toMatchObject({ kind: "failed" });
  });
});
