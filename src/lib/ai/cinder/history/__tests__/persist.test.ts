import { describe, it, expect } from "vitest";
import type { UIMessage } from "ai";
import { toStoredAssistant, extractProposalIds } from "../persist";

const asst = (parts: unknown[]) => ({ id: "a", role: "assistant", parts }) as unknown as UIMessage;

describe("toStoredAssistant", () => {
  it("completed gives complete", () => {
    const parts = [{ type: "step-start" }, { type: "text", text: "ok" }];
    const r = toStoredAssistant({ responseMessage: asst(parts), outcome: { status: "completed" } });
    expect(r).toEqual({ parts, status: "complete" });
  });

  it("aborted marks pending tool calls as not executed", () => {
    const r = toStoredAssistant({
      responseMessage: asst([{ type: "tool-query_rows", toolCallId: "t1", state: "input-available", input: { a: 1 } }]),
      outcome: { status: "aborted" },
    });
    expect(r.status).toBe("interrupted");
    expect(r.parts[0]).toMatchObject({ state: "output-error", errorText: "not_executed", input: { a: 1 } });
  });

  it("failed without parts gives error and empty parts; unknown gives error", () => {
    expect(toStoredAssistant({ responseMessage: asst([]), outcome: { status: "failed" } })).toEqual({
      parts: [],
      status: "error",
    });
    expect(toStoredAssistant({ responseMessage: asst([]), outcome: { status: "unknown" } }).status).toBe("error");
  });

  it("strips NUL characters from object keys too", () => {
    const r = toStoredAssistant({
      responseMessage: asst([{ type: "tool-x", toolCallId: "1", state: "output-available", input: { "a\u0000b": 1 }, output: {} }] as never),
      outcome: { status: "completed" },
    });
    expect(JSON.stringify(r.parts)).not.toContain("\\u0000");
    expect(JSON.stringify(r.parts)).toContain('"ab":1');
  });

  it("strips NUL characters from stored parts", () => {
    const r = toStoredAssistant({
      responseMessage: asst([{ type: "text", text: "a\u0000b" }]),
      outcome: { status: "completed" },
    });
    expect(JSON.stringify(r.parts)).not.toContain("\\u0000");
    expect(r.parts[0]).toMatchObject({ text: "ab" });
  });

  it("truncates oversized tool outputs only", () => {
    const r = toStoredAssistant({
      responseMessage: asst([
        { type: "tool-a", state: "output-available", output: { big: "x".repeat(30000) } },
        { type: "tool-b", state: "output-available", output: { small: 1 } },
      ]),
      outcome: { status: "completed" },
    });
    expect(r.parts[0]).toMatchObject({ output: { truncated: true } });
    expect(r.parts[1]).toMatchObject({ output: { small: 1 } });
  });
});

describe("extractProposalIds", () => {
  it("keeps only successful outputs carrying a proposalId", () => {
    const ids = extractProposalIds([
      { type: "tool-a", state: "output-available", output: { proposalId: "p1" } },
      { type: "tool-b", state: "output-available", output: { other: 1 } },
      { type: "tool-c", state: "output-error", errorText: "x" },
      { type: "text", text: "t" },
    ] as unknown as UIMessage["parts"]);
    expect(ids).toEqual(["p1"]);
  });
});
