// The two APIs PDF.js 6's "legacy" build uses without polyfilling them (checked by scanning the build).
// With these, PDF.js runs on Android System WebView 113 (Android 14 emulator image); without them it needs 119+.
if (typeof Promise.withResolvers !== "function") {
  Promise.withResolvers = function withResolvers() {
    let resolve, reject;
    const promise = new this((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}
if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any !== "function") {
  AbortSignal.any = function any(signals) {
    const ctl = new AbortController();
    for (const s of signals) {
      if (s.aborted) {
        ctl.abort(s.reason);
        return ctl.signal;
      }
      s.addEventListener("abort", () => ctl.abort(s.reason), { once: true, signal: ctl.signal });
    }
    return ctl.signal;
  };
}
// ArrayBuffer.prototype.transfer / transferToFixedLength (Chrome 114). The copy does not detach the
// source buffer like the real one; PDF.js only uses it to hand data over, so a copy is equivalent.
for (const name of ["transfer", "transferToFixedLength"]) {
  if (typeof ArrayBuffer.prototype[name] !== "function") {
    Object.defineProperty(ArrayBuffer.prototype, name, {
      configurable: true,
      writable: true,
      value(newLength = this.byteLength) {
        const out = new ArrayBuffer(newLength);
        new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(newLength, this.byteLength)));
        return out;
      },
    });
  }
}
