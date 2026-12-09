import type { VideoApi, VideoModelSupport } from "@pibot/protocol-base";
import type { GenerateVideo } from "@pibot/videos-contract";

/**
 * A request after it was fitted to what the chosen model accepts. Aspect ratios and sizes can
 * take the catalog's own spelling (for example 9:21 or 2K), which the tool schema never offers.
 */
export type FittedVideo = Omit<GenerateVideo, "aspect" | "size" | "duration"> & {
  duration: number;
  aspect?: string;
  size?: string;
};
export type VideoAdjustment = {
  field: "duration" | "aspect" | "size" | "seed";
  from: string;
  /** Absent when the model has no such setting and the value is left out. */
  to?: string;
};

/** No supported value exists, so the program cannot fix the request; `text` is for the Bot. */
export class VideoFitError extends Error {
  readonly text: string;
  constructor(text: string) {
    super("video_parameters_invalid");
    this.text = text;
  }
}

export const defaultDurations: Record<VideoApi, number> = {
  "openai-videos": 4,
  "gemini-veo": 8,
  "gemini-omni": 10,
  kling: 5,
  "ark-seedance": 5,
  agnes: 5,
  "openrouter-videos": 5,
};

type Support = VideoModelSupport & {
  /** The API has no size setting at all. */
  noSize?: boolean;
  /** The API takes only width×height sizes, never a resolution name. */
  dimensionsOnly?: boolean;
};

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

/**
 * Limits each API documents for every model, so they hold without a catalog. Anything a provider
 * varies by model and does not publish is left out: those values pass through unchanged.
 * Gemini Omni: https://ai.google.dev/gemini-api/docs/video
 * Kling: https://app.klingai.com/global/dev/document-api (duration "5" | "10")
 * Agnes: https://wiki.agnes-ai.com/en/docs/agnes-video-25
 */
function knownSupport(api: VideoApi, model: string): Support {
  switch (api) {
    case "gemini-omni":
      return {
        durations: range(3, 15),
        aspectRatios: ["16:9", "9:16"],
        resolutions: ["360p", "720p", "1080p", "4k"],
        seed: false,
      };
    case "agnes":
      return {
        durations: range(4, 12),
        resolutions: model === "agnes-video-2.5-flash" ? ["720P"] : ["720P", "1080P", "1K", "2K"],
        seed: true,
      };
    case "kling":
      return {
        durations: [5, 10],
        aspectRatios: ["16:9", "9:16", "1:1"],
        noSize: true,
        seed: false,
      };
    case "gemini-veo":
      return {
        ...(/veo-3/.test(model) && { durations: [4, 6, 8] }),
        aspectRatios: ["16:9", "9:16"],
        resolutions: ["720p", "1080p"],
        seed: false,
      };
    case "ark-seedance":
      return { resolutions: ["480p", "720p", "1080p"], seed: false };
    case "openai-videos":
      return {
        ...(/^sora-2(?:-|$)/.test(model) && { durations: [4, 8, 12] }),
        aspectRatios: ["16:9", "9:16"],
        dimensionsOnly: true,
        seed: false,
      };
    case "openrouter-videos":
      return {};
  }
}

const dimensions = (size: string) => {
  const match = /^([1-9][0-9]{1,3})x([1-9][0-9]{1,3})$/.exec(size);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : undefined;
};
const ratio = (aspect: string) => {
  const [width = 1, height = 1] = aspect.split(":").map(Number);
  return width / height;
};
const resolutionRank = (size: string) => {
  const p = /^([0-9]{3,4})p$/i.exec(size);
  if (p) return Number(p[1]);
  const k = /^([1-8])k$/i.exec(size);
  return k ? ({ 1: 1080, 2: 1440, 4: 2160, 8: 4320 }[Number(k[1])] ?? 1080) : undefined;
};
const ratioDistance = (a: number, b: number) => Math.abs(Math.log(a / b));

/** The closest value; a tie goes to the larger one, so a clip never comes out shorter or smaller. */
function nearest<T>(values: readonly T[], score: (value: T) => number, size: (value: T) => number) {
  let best = values[0] as T;
  for (const value of values.slice(1)) {
    const delta = score(value) - score(best);
    if (delta < -1e-9 || (Math.abs(delta) <= 1e-9 && size(value) > size(best))) best = value;
  }
  return best;
}

const commonAspects = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "9:21", "3:2", "2:3"];
function aspectOf(width: number, height: number, choices: readonly string[] = commonAspects) {
  return nearest(
    choices,
    (aspect) => ratioDistance(ratio(aspect), width / height),
    (aspect) => ratio(aspect),
  );
}

function nearestResolution(rank: number, choices: readonly string[]) {
  const ranked = choices.filter((choice) => resolutionRank(choice) !== undefined);
  if (!ranked.length) return undefined;
  return nearest(
    ranked,
    (choice) => Math.abs((resolutionRank(choice) ?? 0) - rank),
    (choice) => resolutionRank(choice) ?? 0,
  );
}

/** Same shape first, then the closest area. */
function nearestDimensions(width: number, height: number, choices: readonly string[]) {
  const parsed = choices.flatMap((choice) => {
    const size = dimensions(choice);
    return size ? [{ choice, ...size }] : [];
  });
  if (!parsed.length) return undefined;
  const shape = Math.min(
    ...parsed.map((size) => ratioDistance(size.width / size.height, width / height)),
  );
  const sameShape = parsed.filter(
    (size) => ratioDistance(size.width / size.height, width / height) <= shape + 1e-9,
  );
  return nearest(
    sameShape,
    (size) => ratioDistance(size.width * size.height, width * height),
    (size) => size.width * size.height,
  ).choice;
}

const landscape: Record<number, string> = { 480: "854x480", 720: "1280x720", 1080: "1920x1080" };

function fitAspect(aspect: string | undefined, choices: readonly string[] | undefined) {
  if (!choices?.length) return aspect;
  if (aspect) {
    if (choices.includes(aspect)) return aspect;
    const target = ratio(aspect);
    return nearest(
      choices,
      (choice) => ratioDistance(ratio(choice), target),
      (choice) => ratio(choice),
    );
  }
  return choices.includes("16:9") ? "16:9" : choices[0];
}

function fitSize(
  api: VideoApi,
  support: Support,
  size: string,
  aspect: string | undefined,
): { size?: string; aspect?: string } {
  if (support.noSize) return {};
  const dims = dimensions(size);
  if (dims) {
    const shape = aspectOf(dims.width, dims.height, support.aspectRatios);
    if (support.sizes) {
      if (support.sizes.includes(size)) return { size };
      const fitted = nearestDimensions(dims.width, dims.height, support.sizes);
      return fitted ? { size: fitted } : { size };
    }
    if (api === "openai-videos" || (api === "openrouter-videos" && !support.resolutions))
      return { size };
    // These APIs name a resolution instead of a frame size; the short side is the resolution.
    const resolution = nearestResolution(
      Math.min(dims.width, dims.height),
      support.resolutions ?? [],
    );
    return resolution ? { size: resolution, aspect: aspect ?? shape } : { size };
  }
  const rank = resolutionRank(size);
  if (rank !== undefined && (support.dimensionsOnly || (support.sizes && !support.resolutions))) {
    const targetAspect = fitAspect(aspect, support.aspectRatios);
    const targetRatio = targetAspect ? ratio(targetAspect) : 16 / 9;
    if (support.sizes) {
      // Scale from the resolution's short side so shape matching preserves the requested aspect.
      const width = targetRatio >= 1 ? rank * targetRatio : rank;
      const height = targetRatio >= 1 ? rank : rank / targetRatio;
      const fitted = nearestDimensions(width, height, support.sizes);
      if (fitted) return { size: fitted };
    }
    const short = Number(nearestResolution(rank, ["480p", "720p", "1080p"])?.slice(0, -1) ?? 720);
    const wide = landscape[short] ?? "1280x720";
    const [width, height] = wide.split("x");
    return { size: targetRatio < 1 ? `${height}x${width}` : wide };
  }
  if (!support.resolutions || rank === undefined)
    return { size: api === "agnes" ? size : size.replace(/P$/, "p") };
  const exact = support.resolutions.find((choice) => choice.toLowerCase() === size.toLowerCase());
  return { size: exact ?? nearestResolution(rank, support.resolutions) ?? size };
}

/**
 * Fits a request to the chosen model before the paid confirmation: values the model does not
 * accept move to the closest accepted one (and are listed as adjustments), a setting the model
 * lacks is left out, and only a request no value can fix is refused.
 */
export function fitVideo(
  api: VideoApi,
  model: string,
  catalog: VideoModelSupport | undefined,
  input: GenerateVideo,
): { request: FittedVideo; adjustments: VideoAdjustment[] } {
  // The provider's own catalog is newer and more specific than the per-API defaults.
  const support: Support = { ...knownSupport(api, model), ...catalog };
  const adjustments: VideoAdjustment[] = [];
  const frame = input.firstFrame;
  if (frame) {
    const isUrl = "url" in frame;
    if (api === "agnes" && !isUrl)
      throw new VideoFitError(
        "Agnes accepts a first frame only as a publicly reachable image URL (firstFrame.url). Ask the person for a public link to the image, or generate from text without firstFrame.",
      );
    if (isUrl && api !== "agnes" && api !== "openrouter-videos")
      throw new VideoFitError(
        "This provider cannot fetch an image link. Use a current-topic image attachment ID or a readable image path in this workspace as firstFrame.",
      );
    if (support.frames && !support.frames.includes("first_frame"))
      throw new VideoFitError(
        `${model} does not accept a first-frame image. Choose a model whose list_video_models entry lists first_frame, or generate from text without firstFrame.`,
      );
  }
  let seed = input.seed;
  if (seed !== undefined && support.seed === false) {
    adjustments.push({ field: "seed", from: String(seed) });
    seed = undefined;
  }
  let duration = input.duration ?? defaultDurations[api];
  if (support.durations && !support.durations.includes(duration)) {
    const target = duration;
    duration = nearest(
      support.durations,
      (value) => Math.abs(value - target),
      (value) => value,
    );
    if (input.duration !== undefined)
      adjustments.push({ field: "duration", from: String(input.duration), to: String(duration) });
  }
  let aspect: string | undefined = input.aspect;
  let size: string | undefined = input.size;
  if (input.size !== undefined) {
    const fitted = fitSize(api, support, input.size, input.aspect);
    size = fitted.size;
    aspect = fitted.aspect ?? aspect;
    if (size?.toLowerCase() !== input.size.toLowerCase())
      adjustments.push({ field: "size", from: input.size, ...(size && { to: size }) });
  } else if (support.resolutions?.length === 1 && !support.dimensionsOnly) {
    // The only resolution the model offers is also the one it will bill for.
    size = support.resolutions[0];
  } else if (
    support.sizes?.length === 1 &&
    (!support.resolutions || support.dimensionsOnly) &&
    !support.noSize
  ) {
    // Same for a frame-size-only model with a single supported size.
    size = support.sizes[0];
  }
  const dims = size ? dimensions(size) : undefined;
  if (dims && (api === "openrouter-videos" || api === "openai-videos")) {
    // A frame size fixes the shape; a different ratio sent beside it is refused by the provider.
    const shape = aspectOf(dims.width, dims.height, support.aspectRatios);
    if (input.aspect && input.aspect !== shape)
      adjustments.push({ field: "aspect", from: input.aspect, to: shape });
    aspect = shape;
  }
  if (aspect && support.aspectRatios && !support.aspectRatios.includes(aspect)) {
    const fitted = fitAspect(aspect, support.aspectRatios);
    if (fitted) {
      if (input.aspect && !adjustments.some((item) => item.field === "aspect"))
        adjustments.push({ field: "aspect", from: input.aspect, to: fitted });
      aspect = fitted;
    }
  }
  if (!aspect && support.aspectRatios && !support.aspectRatios.includes("16:9") && !dims)
    // Most APIs fall back to 16:9 when no ratio is sent; send one this model accepts instead.
    aspect = support.aspectRatios[0];
  const { aspect: _aspect, size: _size, duration: _duration, seed: _seed, ...rest } = input;
  return {
    request: {
      ...rest,
      duration,
      ...(aspect && { aspect }),
      ...(size && { size }),
      ...(seed !== undefined && { seed }),
    },
    adjustments,
  };
}

/** A short English list for the Bot's tool result. */
export function adjustmentText(adjustments: VideoAdjustment[]) {
  return adjustments
    .map(({ field, from, to }) => {
      const unit = field === "duration" ? " s" : "";
      return to === undefined
        ? `${field} ${from} left out (not supported)`
        : `${field} ${from}${unit} → ${to}${unit}`;
    })
    .join("; ");
}
