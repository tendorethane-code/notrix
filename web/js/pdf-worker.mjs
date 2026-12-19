// PDF.js worker entry: polyfills first (imports evaluate in order), then the real worker.
// Re-exported so PDF.js's main-thread fallback ("fake worker") can still find WorkerMessageHandler.
import "./polyfills.js";
export * from "../vendor/pdfjs/pdf.worker.min.mjs";
