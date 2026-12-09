import { useRef, useState } from "react";
import { Image, type LayoutChangeEvent, type NativeTouchEvent, View } from "react-native";
import { useSharedText } from "../../../runtime/context.tsx";
import { useColors } from "../../../theme/use-theme.ts";
import type { ScreenshotMask } from "./screenshot-png.ts";

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Camera = Point & { zoom: number };
type Gesture =
  | { kind: "single"; id: number; start: Point; camera: Camera; drawing: boolean }
  | {
      kind: "pinch";
      first: number;
      second: number;
      center: Point;
      distance: number;
      camera: Camera;
    };

const initialCamera: Camera = { x: 0, y: 0, zoom: 1 };
const maxZoom = 8;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const centerOf = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** The same geometry handles both platforms, with masks stored in the source PNG's pixels. */
export function ScreenshotCanvas({
  previewUri,
  imageSize,
  masks,
  drawing,
  disabled,
  onDraw,
  onError,
}: {
  previewUri: string;
  imageSize: Size;
  masks: readonly ScreenshotMask[];
  drawing: boolean;
  disabled: boolean;
  onDraw: (mask: ScreenshotMask) => void;
  onError: () => void;
}) {
  const colors = useColors();
  const shared = useSharedText();
  const [ready, setReady] = useState(false);
  const [area, setArea] = useState<Size>({ width: 0, height: 0 });
  const [camera, setCamera] = useState(initialCamera);
  const current = useRef(camera);
  const origin = useRef<Point>({ x: 0, y: 0 });
  const gesture = useRef<Gesture | undefined>(undefined);
  const [draft, setDraft] = useState<ScreenshotMask>();
  const locked = disabled || !ready;
  const fit = Math.min(
    Math.max(0, area.width - 24) / imageSize.width,
    Math.max(0, area.height - 12) / imageSize.height,
  );

  const frame = (view: Camera) => {
    const scale = fit * view.zoom;
    const width = imageSize.width * scale;
    const height = imageSize.height * scale;
    return {
      scale,
      width,
      height,
      left: (area.width - width) / 2 + view.x,
      top: (area.height - height) / 2 + view.y,
    };
  };
  const setView = (next: Camera) => {
    const { width, height } = frame(next);
    const limitX = Math.max(0, (width - area.width) / 2);
    const limitY = Math.max(0, (height - area.height) / 2);
    const bounded = {
      ...next,
      x: clamp(next.x, -limitX, limitX),
      y: clamp(next.y, -limitY, limitY),
    };
    current.current = bounded;
    setCamera(bounded);
  };
  const local = (touch: NativeTouchEvent) => ({
    x: touch.pageX - origin.current.x,
    y: touch.pageY - origin.current.y,
  });
  const toPixel = (point: Point, picture: ReturnType<typeof frame>) => ({
    x: clamp((point.x - picture.left) / picture.scale, 0, imageSize.width),
    y: clamp((point.y - picture.top) / picture.scale, 0, imageSize.height),
  });
  const rectangle = (start: Point, end: Point, view: Camera): ScreenshotMask | undefined => {
    const picture = frame(view);
    const a = toPixel(start, picture);
    const b = toPixel(end, picture);
    const width = Math.abs(a.x - b.x);
    const height = Math.abs(a.y - b.y);
    if (width >= 1 && height >= 1)
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width, height };
  };
  const endGesture = () => {
    gesture.current = undefined;
    setDraft(undefined);
  };
  const layout = ({ nativeEvent: { layout: next } }: LayoutChangeEvent) => {
    if (area.width === next.width && area.height === next.height) return;
    endGesture();
    current.current = initialCamera;
    setCamera(initialCamera);
    setArea({ width: next.width, height: next.height });
  };
  const beginPinch = (a: NativeTouchEvent, b: NativeTouchEvent) => {
    const first = local(a);
    const second = local(b);
    gesture.current = {
      kind: "pinch",
      first: a.identifier,
      second: b.identifier,
      center: centerOf(first, second),
      distance: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
      camera: current.current,
    };
    setDraft(undefined);
  };
  const start = (event: NativeTouchEvent) => {
    if (locked || !fit) return;
    const [first, second] = event.touches;
    if (!first) return;
    if (!gesture.current) {
      origin.current = {
        x: first.pageX - first.locationX,
        y: first.pageY - first.locationY,
      };
    }
    if (second) return beginPinch(first, second);
    const point = local(first);
    const picture = frame(current.current);
    const inside =
      point.x >= picture.left &&
      point.x <= picture.left + picture.width &&
      point.y >= picture.top &&
      point.y <= picture.top + picture.height;
    if (!drawing || inside)
      gesture.current = {
        kind: "single",
        id: first.identifier,
        start: point,
        camera: current.current,
        drawing,
      };
  };
  const move = (event: NativeTouchEvent) => {
    if (locked || !fit) return;
    const [first, second] = event.touches;
    if (!first) return;
    const active = gesture.current;
    if (second) {
      const a =
        active?.kind === "pinch" && event.touches.find((t) => t.identifier === active.first);
      const b =
        active?.kind === "pinch" && event.touches.find((t) => t.identifier === active.second);
      if (!a || !b || active?.kind !== "pinch") return beginPinch(first, second);
      const p = local(a);
      const q = local(b);
      const center = centerOf(p, q);
      const from = active.camera;
      const zoom = clamp(
        (from.zoom * Math.hypot(q.x - p.x, q.y - p.y)) / active.distance,
        1,
        maxZoom,
      );
      const ratio = zoom / from.zoom;
      // Keep the source point under the midpoint anchored, including while the two fingers pan.
      const centeredOffset = (position: number, started: number, offset: number, length: number) =>
        position - length / 2 - (started - length / 2 - offset) * ratio;
      return setView({
        zoom,
        x: centeredOffset(center.x, active.center.x, from.x, area.width),
        y: centeredOffset(center.y, active.center.y, from.y, area.height),
      });
    }
    if (active?.kind !== "single" || active.id !== first.identifier) return;
    const point = local(first);
    if (active.drawing) setDraft(rectangle(active.start, point, active.camera));
    else
      setView({
        ...active.camera,
        x: active.camera.x + point.x - active.start.x,
        y: active.camera.y + point.y - active.start.y,
      });
  };
  const end = (event: NativeTouchEvent) => {
    // Lifting one finger after pinching must never turn the remaining touch into a mask.
    if (event.touches.length) return;
    const active = gesture.current;
    if (!locked && active?.kind === "single" && active.drawing) {
      const last = event.changedTouches.find((touch) => touch.identifier === active.id);
      const mask = last && rectangle(active.start, local(last), active.camera);
      if (mask) onDraw(mask);
    }
    endGesture();
  };

  const picture = frame(camera);
  return (
    <View
      style={{ flex: 1, overflow: "hidden" }}
      onLayout={layout}
      onStartShouldSetResponder={() => !locked}
      onResponderTerminationRequest={() => false}
      onResponderTerminate={endGesture}
      onTouchStart={(event) => start(event.nativeEvent)}
      onTouchMove={(event) => move(event.nativeEvent)}
      onTouchEnd={(event) => end(event.nativeEvent)}
      onTouchCancel={endGesture}
    >
      {fit > 0 && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: picture.left,
            top: picture.top,
            width: picture.width,
            height: picture.height,
          }}
        >
          <Image
            accessibilityLabel={shared("agentReview.screenshotAlt")}
            source={{ uri: previewUri }}
            style={{ width: picture.width, height: picture.height }}
            resizeMode="stretch"
            fadeDuration={0}
            onLoad={() => setReady(true)}
            onError={onError}
          />
          {(draft ? [...masks, draft] : masks).map((mask, index) => (
            <View
              // biome-ignore lint/suspicious/noArrayIndexKey: covers are ordered and only appended or removed from the end.
              key={index}
              style={{
                position: "absolute",
                left: mask.x * picture.scale,
                top: mask.y * picture.scale,
                width: mask.width * picture.scale,
                height: mask.height * picture.scale,
                // Match the opaque black pixels the export will write in either theme.
                backgroundColor: colors["logo-mask-cutout"],
              }}
            />
          ))}
        </View>
      )}
    </View>
  );
}
