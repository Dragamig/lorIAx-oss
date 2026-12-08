import { describe, expect, it } from "vitest";
import { parseVideoUrl } from "./video-url";

describe("parseVideoUrl", () => {
  it("accepte les URL https des fournisseurs", () => {
    expect(parseVideoUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")?.embedUrl).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
    );
    expect(parseVideoUrl("https://youtu.be/dQw4w9WgXcQ")?.provider).toBe("youtube");
    expect(parseVideoUrl("https://vimeo.com/123456")?.embedUrl).toBe("https://player.vimeo.com/video/123456");
    expect(parseVideoUrl("https://www.dailymotion.com/video/x8abc")?.provider).toBe("dailymotion");
  });

  it("refuse javascript:, http: et hôtes hors liste", () => {
    expect(parseVideoUrl("javascript:alert(1)//youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseVideoUrl("http://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseVideoUrl("https://evil.example/youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseVideoUrl("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseVideoUrl("data:text/html,vimeo.com/123")).toBeNull();
  });
});
