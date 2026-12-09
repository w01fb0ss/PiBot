import { useT } from "@pibot/renderer-kit";
import { Button, CloseButton } from "@pibot/ui";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import styles from "./review-evidence.module.css";

type Point = { x: number; y: number };
type Mask = Point & { width: number; height: number };
const MAX_MASKS = 128;
const MAX_EDGE = 12_000;
const MAX_PIXELS = 16_000_000;

function pixelPoint(event: PointerEvent<HTMLCanvasElement>): Point {
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  return {
    x: Math.max(
      0,
      Math.min(canvas.width, ((event.clientX - rect.left) / rect.width) * canvas.width),
    ),
    y: Math.max(
      0,
      Math.min(canvas.height, ((event.clientY - rect.top) / rect.height) * canvas.height),
    ),
  };
}

function maskBetween(start: Point, end: Point): Mask | undefined {
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) return;
  if (start.x === end.x || start.y === end.y) return;
  const x = Math.floor(Math.min(start.x, end.x));
  const y = Math.floor(Math.min(start.y, end.y));
  return {
    x,
    y,
    width: Math.ceil(Math.max(start.x, end.x)) - x,
    height: Math.ceil(Math.max(start.y, end.y)) - y,
  };
}

function paint(target: HTMLCanvasElement, source: HTMLCanvasElement, masks: readonly Mask[]) {
  const context = target.getContext("2d", { alpha: false });
  if (!context || target.width !== source.width || target.height !== source.height)
    throw new Error("Evidence canvas is unavailable");
  context.drawImage(source, 0, 0);
  // The exported PNG has fully overwritten pixels and no original image or masks as attachments.
  // Pixels of the exported image, not interface colour: the mask stays opaque black in either theme.
  context.fillStyle = "black";
  for (const mask of masks) context.fillRect(mask.x, mask.y, mask.width, mask.height);
}

export function EvidenceScreenshot({
  image,
  close,
  verify,
}: {
  image: string;
  close: () => void;
  verify: (signal: AbortSignal) => Promise<string>;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [actualSize, setActualSize] = useState(false);
  const [source, setSource] = useState<HTMLCanvasElement>();
  const [masks, setMasks] = useState<Mask[]>([]);
  const [draft, setDraft] = useState<Mask>();
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const preview = useRef<HTMLCanvasElement>(null);
  const start = useRef<{ point: Point; id: number }>(undefined);
  const exportRequest = useRef<AbortController>(undefined);

  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    const input = new Image();
    input.src = image;
    void input
      .decode()
      .then(() => {
        if (cancelled) return;
        const { naturalWidth: width, naturalHeight: height } = input;
        if (
          !width ||
          !height ||
          width > MAX_EDGE ||
          height > MAX_EDGE ||
          width * height > MAX_PIXELS
        )
          throw new Error("Evidence image dimensions are unsupported");
        const snapshot = document.createElement("canvas");
        snapshot.width = width;
        snapshot.height = height;
        const context = snapshot.getContext("2d", { alpha: false });
        if (!context) throw new Error("Evidence image cannot be decoded");
        context.drawImage(input, 0, 0);
        setSource(snapshot);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
      input.src = "";
      exportRequest.current?.abort();
    };
  }, [editing, image]);

  useEffect(() => {
    if (!preview.current || !source) return;
    try {
      paint(preview.current, source, draft ? [...masks, draft] : masks);
    } catch {
      setSource(undefined);
      setError(true);
    }
  }, [source, masks, draft]);

  const reset = () => {
    setEditing(false);
    setActualSize(false);
    setSource(undefined);
    setMasks([]);
    setDraft(undefined);
    setConfirmed(false);
    setError(false);
    setBusy(false);
    start.current = undefined;
    exportRequest.current?.abort();
  };

  const save = async () => {
    if (!source || !confirmed || !masks.length || start.current || exportRequest.current) return;
    const request = new AbortController();
    exportRequest.current = request;
    setBusy(true);
    setError(false);
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
      if ((await verify(signal)) !== image) throw new Error("Evidence screenshot changed");
      signal.throwIfAborted();
      const copy = document.createElement("canvas");
      copy.width = source.width;
      copy.height = source.height;
      paint(copy, source, masks);
      const blob = await new Promise<Blob | null>((resolve) => copy.toBlob(resolve, "image/png"));
      signal.throwIfAborted();
      if (blob?.type !== "image/png" || !blob.size) throw new Error("PNG export failed");
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "pibot-evidence-redacted.png";
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      if (!request.signal.aborted) setError(true);
    } finally {
      exportRequest.current = undefined;
      if (!request.signal.aborted) setBusy(false);
    }
  };

  return (
    <div className={styles.image}>
      <CloseButton label={t("attachments.close")} onClick={close} />
      {!editing ? (
        <>
          <img src={image} alt={t("agentReview.screenshotAlt")} />
          <Button variant="ghost" onClick={() => setEditing(true)}>
            {t("agentReview.redactScreenshot")}
          </Button>
        </>
      ) : (
        <>
          <p className={styles.hint}>{t("agentReview.redactInstructions")}</p>
          {!source && !error && <p role="status">{t("common.loading")}</p>}
          {source && (
            <div className={actualSize ? styles.maskActualSize : undefined}>
              <canvas
                ref={preview}
                width={source.width}
                height={source.height}
                className={styles.maskCanvas}
                aria-label={t("agentReview.screenshotAlt")}
                onPointerDown={(event) => {
                  if (busy || start.current || masks.length >= MAX_MASKS || event.button !== 0)
                    return;
                  const canvas = event.currentTarget;
                  canvas.setPointerCapture(event.pointerId);
                  start.current = { point: pixelPoint(event), id: event.pointerId };
                  setConfirmed(false);
                }}
                onPointerMove={(event) => {
                  const drag = start.current;
                  if (drag?.id === event.pointerId)
                    setDraft(maskBetween(drag.point, pixelPoint(event)));
                }}
                onPointerUp={(event) => {
                  const drag = start.current;
                  if (drag?.id !== event.pointerId) return;
                  const mask = maskBetween(drag.point, pixelPoint(event));
                  if (mask) setMasks((previous) => [...previous, mask]);
                  start.current = undefined;
                  setDraft(undefined);
                }}
                onLostPointerCapture={(event) => {
                  if (start.current?.id !== event.pointerId) return;
                  start.current = undefined;
                  setDraft(undefined);
                }}
              />
            </div>
          )}
          {error && (
            <p role="alert" className={styles.error}>
              {t("agentReview.redactUnavailable")}
            </p>
          )}
          {source && (
            <label className={styles.maskConfirmation}>
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy || !masks.length}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              {t("agentReview.redactConfirm")}
            </label>
          )}
          <div className={styles.maskActions}>
            <Button variant="ghost" onClick={reset}>
              {t("common.cancel")}
            </Button>
            {source && (
              <>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setActualSize((value) => !value)}
                >
                  {t(actualSize ? "agentReview.redactFit" : "agentReview.redactActualSize")}
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy || !masks.length}
                  onClick={() => {
                    setMasks((previous) => previous.slice(0, -1));
                    setConfirmed(false);
                  }}
                >
                  {t("agentReview.redactUndo")}
                </Button>
                <Button disabled={busy || !confirmed || !masks.length} onClick={() => void save()}>
                  {t("agentReview.redactSave")}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
