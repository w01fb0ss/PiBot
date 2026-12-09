import { describe, expect, it } from "vitest";
import { fitVideo } from "./fit.ts";
import { createVideo, videoParameters } from "./provider.ts";

describe("fitVideo size fitting against catalog sizes", () => {
  it("fits resolution names to catalog sizes for dimension-only OpenRouter models", () => {
    const catalog = {
      durations: [4, 8, 12],
      aspectRatios: ["16:9", "9:16"],
      sizes: ["1280x720", "720x1280"],
    };

    const portraitInput = {
      prompt: "Rain on a neon window",
      duration: 4,
      aspect: "9:16" as const,
      size: "1080p",
    };
    const portrait = fitVideo("openrouter-videos", "openai/sora-2", catalog, portraitInput);
    expect(portrait.request).toMatchObject({ duration: 4, aspect: "9:16", size: "720x1280" });
    expect(portrait.adjustments).toEqual([{ field: "size", from: "1080p", to: "720x1280" }]);

    const parameters = videoParameters("openrouter-videos", "openai/sora-2", portrait.request);
    const payload = createVideo("openrouter-videos", "openai/sora-2", portraitInput, parameters);
    const body = JSON.parse(String(payload.body)) as Record<string, unknown>;
    expect(body.size).toBe("720x1280");
    expect(body.resolution).toBeUndefined();
    expect(body.aspect_ratio).toBe("9:16");

    const landscape = fitVideo("openrouter-videos", "openai/sora-2", catalog, {
      prompt: "Sunset over hills",
      size: "4k",
    });
    expect(landscape.request).toMatchObject({ aspect: "16:9", size: "1280x720" });
    expect(landscape.adjustments).toEqual([{ field: "size", from: "4k", to: "1280x720" }]);

    const agnesSpelling = fitVideo("openrouter-videos", "openai/sora-2", catalog, {
      prompt: "Vertical 2K clip",
      aspect: "9:16",
      size: "2K",
    });
    expect(agnesSpelling.request).toMatchObject({ aspect: "9:16", size: "720x1280" });
    expect(agnesSpelling.adjustments).toEqual([{ field: "size", from: "2K", to: "720x1280" }]);
  });

  it("matches exact shape and nearest area when catalog sizes offer multiple shapes or resolutions", () => {
    const multi = {
      aspectRatios: ["16:9", "9:16", "1:1"],
      sizes: ["1280x720", "720x1280", "1920x1080", "1080x1920", "1024x1024"],
    };

    expect(
      fitVideo("openrouter-videos", "vendor/video", multi, {
        prompt: "Square loop",
        aspect: "1:1",
        size: "720p",
      }),
    ).toMatchObject({
      request: { aspect: "1:1", size: "1024x1024" },
      adjustments: [{ field: "size", from: "720p", to: "1024x1024" }],
    });

    expect(
      fitVideo("openrouter-videos", "vendor/video", multi, {
        prompt: "Vertical 1080p",
        aspect: "9:16",
        size: "1080p",
      }),
    ).toMatchObject({
      request: { aspect: "9:16", size: "1080x1920" },
      adjustments: [{ field: "size", from: "1080p", to: "1080x1920" }],
    });

    // When an unsupported aspect ties between portrait and landscape, larger ratio wins regardless of order.
    const portraitFirst = {
      aspectRatios: ["16:9", "9:16"],
      sizes: ["720x1280", "1280x720"],
    };
    expect(
      fitVideo("openrouter-videos", "vendor/video", portraitFirst, {
        prompt: "Square request on 16:9/9:16 model",
        aspect: "1:1",
        size: "720p",
      }),
    ).toMatchObject({
      request: { aspect: "16:9", size: "1280x720" },
      adjustments: [
        { field: "size", from: "720p", to: "1280x720" },
        { field: "aspect", from: "1:1", to: "16:9" },
      ],
    });
  });

  it("fits resolution names against catalog sizes on openai-videos instead of emitting unlisted dimensions", () => {
    const fitted = fitVideo(
      "openai-videos",
      "sora-2",
      { sizes: ["1280x720", "720x1280"] },
      { prompt: "City traffic", aspect: "9:16", size: "1080p" },
    );
    expect(fitted.request).toMatchObject({ duration: 4, aspect: "9:16", size: "720x1280" });
    expect(fitted.adjustments).toEqual([{ field: "size", from: "1080p", to: "720x1280" }]);
    expect(videoParameters("openai-videos", "sora-2", fitted.request)).toMatchObject({
      aspect: "9:16",
      size: "720x1280",
    });
  });

  it("keeps fallback dimensions on openai-videos without catalog sizes and respects single-aspect catalogs", () => {
    expect(
      fitVideo("openai-videos", "sora-2", undefined, {
        prompt: "No catalog",
        aspect: "9:16",
        size: "1080p",
      }).request,
    ).toMatchObject({ aspect: "9:16", size: "1080x1920" });

    expect(
      fitVideo(
        "openai-videos",
        "sora-2",
        { aspectRatios: ["9:16"] },
        { prompt: "Portrait only", size: "720p" },
      ).request,
    ).toMatchObject({ aspect: "9:16", size: "720x1280" });
  });

  it("preserves resolution fitting when a catalog lists both resolutions and sizes, or neither", () => {
    const both = {
      resolutions: ["720p", "1080p"],
      sizes: ["1280x720", "720x1280"],
    };
    expect(
      fitVideo("openrouter-videos", "vendor/both", both, {
        prompt: "Named resolution",
        size: "1080p",
      }),
    ).toMatchObject({
      request: { size: "1080p" },
      adjustments: [],
    });
    expect(
      fitVideo("openrouter-videos", "vendor/both", both, {
        prompt: "Explicit dimensions",
        size: "1920x1080",
      }),
    ).toMatchObject({
      request: { aspect: "16:9", size: "1280x720" },
      adjustments: [{ field: "size", from: "1920x1080", to: "1280x720" }],
    });

    expect(
      fitVideo("openrouter-videos", "vendor/unknown", undefined, {
        prompt: "Unknown catalog",
        size: "1080p",
      }),
    ).toMatchObject({
      request: { size: "1080p" },
      adjustments: [],
    });
  });

  it("fills the sole catalog size when size is omitted on a sizes-only model", () => {
    const fitted = fitVideo(
      "openrouter-videos",
      "vendor/fixed-frame",
      { sizes: ["1280x720"] },
      { prompt: "Default size", aspect: "9:16" },
    );
    expect(fitted.request).toMatchObject({ aspect: "16:9", size: "1280x720" });
    expect(fitted.adjustments).toEqual([{ field: "aspect", from: "9:16", to: "16:9" }]);

    const portraitOnly = fitVideo(
      "openrouter-videos",
      "vendor/portrait-only",
      { sizes: ["720x1280"] },
      { prompt: "Omitted aspect", size: "720p" },
    );
    expect(portraitOnly.request).toMatchObject({ aspect: "9:16", size: "720x1280" });
    expect(portraitOnly.adjustments).toEqual([{ field: "size", from: "720p", to: "720x1280" }]);
  });
});
