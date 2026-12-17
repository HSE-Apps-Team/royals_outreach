// Camera and barcode decoding for the attendance scanner.
//
// Why this is set up by hand instead of using a ready-made scanner widget:
// - Each frame is decoded at the camera's full resolution. Shrinking the frame
//   to the on-screen box size blurs the thin bars of Code 39.
// - Frames are decoded in a Web Worker with zxing-wasm (see barcodeWorker.ts),
//   so decoding is fast and never freezes the camera preview. If the worker
//   cannot start (an old browser, or the .wasm file failed to load), frames are
//   decoded on the page with @zxing/library instead, which is slower.
// - The decoder scans rows across the whole frame (not just the middle), reads
//   upside down, and retries with the image turned 90 degrees, so the card does
//   not have to be lined up exactly.
// - Every other attempt the frame is also turned a little before decoding, to
//   catch tilted cards (see TILT_CORRECTION_DEGREES). Once a card has been read
//   at some angle, that angle is tried first, so the second read that Code 39
//   needs (see AttendanceScanner.tsx) comes right after the first.
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HTMLCanvasElementLuminanceSource,
  HybridBinarizer,
  MultiFormatOneDReader,
} from "@zxing/library";
import type { WorkerReply, WorkerRequest } from "./barcodeWorker";

// Wait at least this long between decode attempts, so the page stays responsive and we do not
// read the same camera frame over and over. The worker is fast enough to try at about the
// camera's frame rate; the fallback decoder runs on the page, so it gets a longer pause.
const MIN_ATTEMPT_INTERVAL_MS = { worker: 30, fallback: 60 };

// Give up on the worker and use the fallback decoder if it is not ready by then.
const WORKER_START_TIMEOUT_MS = 10000;

// Frames wider than this are scaled down first. Bigger frames decode slower
// without helping much at normal card distances.
const MAX_DECODE_WIDTH = 1920;

// ZXing reads along straight rows, so a short, wide barcode tilted more than
// about 10 degrees has no row that crosses every bar. Every other attempt we
// turn the frame by one of these angles first. ZXing also retries each frame
// turned 90 degrees, so together these cover the card at almost any angle.
const TILT_CORRECTION_DEGREES = [20, -20, 40, -40];

// After a read at a tilted angle, keep trying that angle first for this long.
const PREFERRED_ANGLE_MS = 3000;

export type FacingMode = "environment" | "user";

/** A facing mode, or the deviceId of a camera picked by name. */
export type CameraChoice = FacingMode | string;

export type CameraOption = { id: string; label: string };

export type BarcodeCamera = {
  stop: () => void;
  setPaused: (shouldPause: boolean) => void;
  /** The zoom levels this camera offers, such as [1, 1.5, 2]. Empty when it cannot zoom. */
  zoomLevels: number[];
  /** The zoom level in use (1 when the camera cannot zoom). */
  zoom: number;
  /** Zooms the camera. Resolves to the level actually in use afterwards. */
  setZoom: (level: number) => Promise<number>;
};

// Zoom levels to offer, when the camera supports them.
const ZOOM_CHOICES = [1, 1.5, 2, 3];

// The zoom an iPhone starts at. The main back camera on iPhone Pro models cannot focus closer
// than about 15 to 20 cm, so a card held close looks blurry. Zooming in 2x lets the exec hold
// the card farther away, where it is sharp, and it still fills enough of the frame to read.
// Web pages cannot tell which iPhone model they are on, so every iPhone gets this; the exec can
// switch back to 1x on the zoom buttons. iPads report themselves as Macs and focus close fine.
const IPHONE_START_ZOOM = 2;

export function defaultZoom() {
  return typeof navigator !== "undefined" && /iPhone/.test(navigator.userAgent) ? IPHONE_START_ZOOM : 1;
}

export const FACING_MODE_CHOICES: { value: FacingMode; label: string }[] = [
  { value: "environment", label: "Back Camera" },
  { value: "user", label: "Front Camera" },
];

export function isFacingModeChoice(choice: CameraChoice): choice is FacingMode {
  return FACING_MODE_CHOICES.some((camera) => camera.value === choice);
}

const DECODE_HINTS = new Map<DecodeHintType, unknown>([
  [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_39, BarcodeFormat.CODE_128]],
  [DecodeHintType.TRY_HARDER, true],
]);

type DecodeResult = { text: string; isCode39: boolean } | null;

type FrameDecoder = {
  kind: "worker" | "fallback";
  /** The worker stopped working after it started. */
  isBroken: boolean;
  decode: (canvas: HTMLCanvasElement, canvasContext: CanvasRenderingContext2D) => Promise<DecodeResult>;
};

// The fallback decoder, used when the worker cannot start. It runs on the page.
// We use ZXing's 1D barcode reader directly instead of its MultiFormatReader.
// MultiFormatReader (version 0.23) prints a console warning on every frame
// that has no barcode, which floods the console and slows scanning.
function createFallbackDecoder(): FrameDecoder {
  const barcodeReader = new MultiFormatOneDReader(DECODE_HINTS);
  return {
    kind: "fallback",
    isBroken: false,
    async decode(canvas) {
      try {
        const luminance = new HTMLCanvasElementLuminanceSource(canvas);
        const result = barcodeReader.decode(new BinaryBitmap(new HybridBinarizer(luminance)), DECODE_HINTS);
        return { text: result.getText(), isCode39: result.getBarcodeFormat() === BarcodeFormat.CODE_39 };
      } catch {
        return null; // No barcode in this frame. This happens most of the time.
      }
    },
  };
}

// Starts the zxing-wasm worker. Resolves once it has loaded, or rejects if it cannot start.
function createWorkerDecoder(): Promise<FrameDecoder> {
  return new Promise((resolve, reject) => {
    if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") {
      reject(new Error("Web Workers or WebAssembly are not available."));
      return;
    }

    let worker: Worker;
    try {
      worker = new Worker(new URL("./barcodeWorker.ts", import.meta.url), { type: "module" });
    } catch (error) {
      reject(error);
      return;
    }

    let nextId = 0;
    const waiting = new Map<number, (result: DecodeResult) => void>();
    const failAll = () => {
      waiting.forEach((done) => done(null));
      waiting.clear();
    };

    const decoder: FrameDecoder = {
      kind: "worker",
      isBroken: false,
      decode(canvas, canvasContext) {
        if (decoder.isBroken) return Promise.resolve(null);
        const image = canvasContext.getImageData(0, 0, canvas.width, canvas.height);
        const id = ++nextId;
        return new Promise<DecodeResult>((done) => {
          waiting.set(id, done);
          // Hand the pixels to the worker instead of copying them.
          worker.postMessage({ id, image } satisfies WorkerRequest, [image.data.buffer]);
        });
      },
    };

    const startTimer = setTimeout(() => {
      worker.terminate();
      reject(new Error("The barcode decoder took too long to load."));
    }, WORKER_START_TIMEOUT_MS);

    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (data.type === "ready") {
        clearTimeout(startTimer);
        resolve(decoder);
      } else if (data.type === "failed") {
        clearTimeout(startTimer);
        worker.terminate();
        reject(new Error(data.error));
      } else {
        const done = waiting.get(data.id);
        waiting.delete(data.id);
        done?.(data.text ? { text: data.text, isCode39: data.isCode39 } : null);
      }
    };
    worker.onerror = (event) => {
      clearTimeout(startTimer);
      decoder.isBroken = true;
      worker.terminate();
      failAll();
      reject(new Error(event.message || "The barcode decoder could not start."));
    };
  });
}

// One decoder is shared by every camera start, so stopping and restarting the camera (or
// switching cameras) does not load the WebAssembly again.
let sharedDecoder: Promise<FrameDecoder> | null = null;

// Use the fast worker if it starts, otherwise the fallback decoder.
function getFrameDecoder(): Promise<FrameDecoder> {
  sharedDecoder ??= createWorkerDecoder().catch((error) => {
    console.warn("Barcode worker unavailable, using the slower fallback decoder:", error);
    return createFallbackDecoder();
  });
  return sharedDecoder;
}

// Start loading the decoder before the camera is turned on, so the first scan is not slowed
// down by the download. Safe to call more than once.
export function preloadBarcodeDecoder() {
  void getFrameDecoder();
}

// The worker crashed while scanning: switch to the fallback decoder for good.
function replaceBrokenDecoder(): FrameDecoder {
  const fallback = createFallbackDecoder();
  sharedDecoder = Promise.resolve(fallback);
  return fallback;
}

function buildCameraConstraints(choice: CameraChoice): MediaStreamConstraints {
  const whichCamera = isFacingModeChoice(choice)
    ? { facingMode: { ideal: choice } }
    : { deviceId: { exact: choice } };

  return { audio: false, video: { ...whichCamera, ...HD_SIZE } };
}

// Ask for HD. The browser gives the closest size the camera supports.
const HD_SIZE = { width: { ideal: 1920 }, height: { ideal: 1080 } };

// focusMode and zoom are not in TypeScript's DOM types yet.
type CameraCapabilities = MediaTrackCapabilities & {
  focusMode?: string[];
  zoom?: { min: number; max: number; step?: number };
};
type CameraSettings = MediaTrackSettings & { zoom?: number };

function cameraCapabilities(videoTrack: MediaStreamTrack): CameraCapabilities {
  try {
    return videoTrack.getCapabilities?.() || {};
  } catch {
    return {};
  }
}

// The zoom levels from ZOOM_CHOICES that this camera supports. Fewer than two means no zoom buttons.
function zoomLevelsFor(capabilities: CameraCapabilities): number[] {
  const range = capabilities.zoom;
  if (!range || !(range.max > range.min)) return [];
  const levels = ZOOM_CHOICES.filter((level) => level >= range.min && level <= range.max);
  return levels.length >= 2 ? levels : [];
}

// Turn on continuous autofocus (Chrome and Android; iPad and iPhone Safari autofocus on their own
// and do not list it) and set the zoom, where the camera supports them.
// applyConstraints replaces every constraint the track was opened with, so the HD size is sent
// again. Without it, Chrome can drop the camera back to a small default size.
// Each wish is its own "advanced" entry, so one the camera refuses does not cancel the other.
async function applyCameraSettings(videoTrack: MediaStreamTrack, zoom: number | null) {
  const capabilities = cameraCapabilities(videoTrack);
  const advanced: MediaTrackConstraintSet[] = [];
  if (capabilities.focusMode?.includes("continuous")) {
    advanced.push({ focusMode: "continuous" } as MediaTrackConstraintSet);
  }
  if (zoom !== null && zoomLevelsFor(capabilities).length > 0) {
    advanced.push({ zoom } as MediaTrackConstraintSet);
  }
  if (advanced.length === 0) return;
  try {
    await videoTrack.applyConstraints({ ...HD_SIZE, advanced });
  } catch {
    // Not supported on this device.
  }
}

// The zoom the camera is actually using.
function currentZoom(videoTrack: MediaStreamTrack): number {
  try {
    return (videoTrack.getSettings() as CameraSettings).zoom ?? 1;
  } catch {
    return 1;
  }
}

// List cameras by name. Names only show up after camera permission is granted.
export async function listCameras(): Promise<CameraOption[]> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((device) => device.kind === "videoinput" && device.deviceId)
      .map((device) => ({ id: device.deviceId, label: device.label }));
  } catch {
    return [];
  }
}

// Start the camera in the given <video> element and decode barcodes from it.
// onDecode(text, isCode39) is called for every successful read.
// zoom is the level to start at, used only if the camera can zoom.
// Returns controls: stop() turns the camera off, setPaused(true/false) skips decoding,
// setZoom(level) zooms.
export async function startBarcodeCamera({
  videoElement,
  cameraChoice,
  zoom = 1,
  onDecode,
}: {
  videoElement: HTMLVideoElement;
  cameraChoice: CameraChoice;
  zoom?: number;
  onDecode: (text: string, isCode39: boolean) => void;
}): Promise<BarcodeCamera> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser does not support camera access.");
  }

  const stream = await navigator.mediaDevices.getUserMedia(buildCameraConstraints(cameraChoice));
  const [videoTrack] = stream.getVideoTracks();

  // iPad Safari needs these to play the video inline instead of full screen.
  videoElement.setAttribute("playsinline", "true");
  videoElement.muted = true;
  videoElement.srcObject = stream;
  try {
    await videoElement.play();
  } catch (error) {
    // Release the camera so its light doesn't stay on.
    stream.getTracks().forEach((track) => track.stop());
    videoElement.srcObject = null;
    throw error;
  }

  // Set focus and zoom once the video is playing; Safari only lists zoom on a live camera.
  const zoomLevels = zoomLevelsFor(cameraCapabilities(videoTrack));
  const startZoom = zoomLevels.length > 0 ? closestLevel(zoomLevels, zoom) : null;
  await applyCameraSettings(videoTrack, startZoom);

  const canvas = document.createElement("canvas");
  const canvasContext = canvas.getContext("2d", { willReadFrequently: true })!;

  let isStopped = false;
  let isPaused = false;
  let nextAttemptTimer: ReturnType<typeof setTimeout> | undefined;
  let attemptNumber = 0;
  // The angle of the last successful read, tried first for a while after it.
  let lastHit = { degrees: 0, time: 0 };

  // Even attempts: the preferred angle, which is level (most cards are held level) unless a
  // card was just read at a tilt. Odd attempts: cycle through the other angles.
  const pickRotationDegrees = () => {
    attemptNumber++;
    const preferred = performance.now() - lastHit.time < PREFERRED_ANGLE_MS ? lastHit.degrees : 0;
    if (attemptNumber % 2 === 0) return preferred;
    const others = [0, ...TILT_CORRECTION_DEGREES].filter((degrees) => degrees !== preferred);
    return others[Math.floor(attemptNumber / 2) % others.length];
  };

  const drawFrame = (width: number, height: number, rotationDegrees: number) => {
    canvasContext.setTransform(1, 0, 0, 1, 0, 0);
    if (rotationDegrees === 0) {
      canvasContext.drawImage(videoElement, 0, 0, width, height);
      return;
    }
    // Turn around the centre. The corners that fall outside are filled white.
    canvasContext.fillStyle = "white";
    canvasContext.fillRect(0, 0, width, height);
    canvasContext.translate(width / 2, height / 2);
    canvasContext.rotate((rotationDegrees * Math.PI) / 180);
    canvasContext.drawImage(videoElement, -width / 2, -height / 2, width, height);
    canvasContext.setTransform(1, 0, 0, 1, 0, 0);
  };

  // Decode one frame, then schedule the next. Only one frame is decoded at a time.
  const decodeOneFrame = async () => {
    if (isStopped) return;
    const startedAt = performance.now();

    let decoder = await getFrameDecoder();
    if (decoder.isBroken) decoder = replaceBrokenDecoder();

    const frameWidth = videoElement.videoWidth;
    const frameHeight = videoElement.videoHeight;

    if (!isStopped && !isPaused && frameWidth > 0 && frameHeight > 0) {
      // Resize every frame in case the iPad was rotated.
      const scale = Math.min(1, MAX_DECODE_WIDTH / frameWidth);
      const decodeWidth = Math.round(frameWidth * scale);
      const decodeHeight = Math.round(frameHeight * scale);
      if (canvas.width !== decodeWidth || canvas.height !== decodeHeight) {
        canvas.width = decodeWidth;
        canvas.height = decodeHeight;
      }
      const rotationDegrees = pickRotationDegrees();
      drawFrame(decodeWidth, decodeHeight, rotationDegrees);

      const result = await decoder.decode(canvas, canvasContext);
      // The camera may have been stopped or paused while the frame was decoding.
      if (result && !isStopped && !isPaused) {
        lastHit = { degrees: rotationDegrees, time: performance.now() };
        onDecode(result.text, result.isCode39);
      }
    }

    if (isStopped) return;
    const elapsed = performance.now() - startedAt;
    nextAttemptTimer = setTimeout(decodeOneFrame, Math.max(0, MIN_ATTEMPT_INTERVAL_MS[decoder.kind] - elapsed));
  };

  void decodeOneFrame();

  return {
    stop() {
      isStopped = true;
      clearTimeout(nextAttemptTimer);
      stream.getTracks().forEach((track) => track.stop());
      videoElement.srcObject = null;
    },
    setPaused(shouldPause: boolean) {
      isPaused = shouldPause;
    },
    zoomLevels,
    zoom: zoomLevels.length > 0 ? currentZoom(videoTrack) : 1,
    async setZoom(level: number) {
      if (zoomLevels.length === 0 || isStopped) return 1;
      await applyCameraSettings(videoTrack, level);
      return currentZoom(videoTrack);
    },
  };
}

function closestLevel(levels: number[], wanted: number) {
  return levels.reduce((best, level) => (Math.abs(level - wanted) < Math.abs(best - wanted) ? level : best));
}
