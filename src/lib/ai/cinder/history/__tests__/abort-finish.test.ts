import { describe, it, expect } from "vitest";
import { streamText, simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";

describe("annulation du corps de réponse (AI SDK)", () => {
  it("appelle onFinish (statut aborted ou unknown)", async () => {
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "1" },
            { type: "text-delta", id: "1", delta: "debut" },
            { type: "text-delta", id: "1", delta: " suite" },
            { type: "text-end", id: "1" },
            { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } },
          ] as never,
          initialDelayInMs: 0,
          chunkDelayInMs: 50,
        }),
      }),
    });
    const result = streamText({ model, prompt: "q" });
    let outcome: { status: string } | null = null;
    const done = new Promise<void>((resolve) => {
      const res = result.toUIMessageStreamResponse({
        originalMessages: [],
        onFinish: (e) => {
          outcome = { ...e.outcome, isAborted: e.isAborted } as never;
          resolve();
        },
      });
      const reader = res.body!.getReader();
      reader.read().then(() => reader.cancel());
    });
    await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error("onFinish jamais appelé")), 3000))]);
    // Le rappel est bien appelé ; le statut vaut "unknown" (le moteur le traite comme interrompu).
    expect(["aborted", "unknown"]).toContain((outcome as unknown as { status: string }).status);
  });
});
