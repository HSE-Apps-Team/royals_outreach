/// <reference lib="webworker" />
// Decodes camera frames for the attendance scanner off the main thread, so the camera preview
// and the rest of the page stay smooth while a frame is being read.
//
// It uses zxing-wasm (ZXing-C++ compiled to WebAssembly). In our benchmark of synthetic camera
// frames it was about 5 times faster per frame than @zxing/library, and it read dim, noisy
// frames that @zxing/library missed. It works the same on iPad/iPhone Safari and Android Chrome,
// which is why we do not use the browser's own BarcodeDetector: Safari does not have it.
//
// The .wasm file is served from public/zxing/, not from the jsDelivr CDN (the library's
// default), so a school network that blocks the CDN cannot break scanning. Its name carries the
// library version. After updating zxing-wasm, copy node_modules/zxing-wasm/dist/reader/zxing_reader.wasm
// to public/zxing/zxing_reader-<new version>.wasm. If the file is missing, the scanner falls
// back to the slower @zxing/library decoder (see barcodeCamera.ts).
import { prepareZXingModule, readBarcodes, ZXING_WASM_VERSION, type ReaderOptions } from "zxing-wasm/reader";

export type WorkerRequest = { id: number; image: ImageData };

export type WorkerReply =
  | { type: "ready" }
  | { type: "failed"; error: string }
  | { type: "result"; id: number; text: string | null; isCode39: boolean };

const WASM_URL = `/zxing/zxing_reader-${ZXING_WASM_VERSION}.wasm`;

const READER_OPTIONS: ReaderOptions = {
  formats: ["Code39", "Code128"],
  // Scan more rows across the frame, not just a few near the middle.
  tryHarder: true,
  // Also read the frame turned 90, 180 and 270 degrees, so sideways and upside down cards work.
  tryRotate: true,
  // Also try a smaller copy of the frame, which helps when the card is held very close.
  tryDownscale: true,
  // Student IDs are dark bars on a light card; skipping the inverted pass saves time.
  tryInvert: false,
  maxNumberOfSymbols: 1,
};

const post = (reply: WorkerReply) => self.postMessage(reply);

prepareZXingModule({
  overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? WASM_URL : prefix + path) },
  fireImmediately: true,
}).then(
  () => post({ type: "ready" }),
  (error: unknown) => post({ type: "failed", error: String(error) }),
);

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    const [result] = await readBarcodes(data.image, READER_OPTIONS);
    post({ type: "result", id: data.id, text: result?.text ?? null, isCode39: result?.format === "Code39" });
  } catch {
    post({ type: "result", id: data.id, text: null, isCode39: false });
  }
};
