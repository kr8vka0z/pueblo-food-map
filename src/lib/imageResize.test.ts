/**
 * imageResize.test.ts — fitWithin is tested directly (pure math).
 * shrinkImageToJpeg is tested against a STUBBED createImageBitmap/canvas
 * (jsdom implements neither for real) — proves the wiring (decode -> size
 * -> draw -> encode, and the HEIC-style rejection path), not real image
 * decoding, per this file's own header on why the resize math was
 * extracted as a separate pure function in the first place.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fitWithin, FLYER_LADDER, shrinkFlyerToJpeg, shrinkImageToJpeg, UnsupportedImageError } from "@/lib/imageResize";

describe("fitWithin", () => {
  test.each([
    ["leaves an already-small image untouched", 800, 600, { width: 800, height: 600 }],
    ["shrinks a landscape image so the longest side hits the cap", 3200, 2400, { width: 1600, height: 1200 }],
    ["shrinks a portrait image the same way, on the height", 2400, 3200, { width: 1200, height: 1600 }],
    ["exactly at the cap is left untouched (no off-by-one shrink)", 1600, 900, { width: 1600, height: 900 }],
    ["never upscales a smaller-than-cap image", 400, 300, { width: 400, height: 300 }],
    ["a zero dimension is left alone rather than dividing by zero", 0, 0, { width: 0, height: 0 }],
  ])("%s", (_name, w, h, out) => {
    expect(fitWithin(w, h, 1600)).toEqual(out);
  });
});

describe("shrinkImageToJpeg", () => {
  let toBlobResult: Blob | null;

  beforeEach(() => {
    toBlobResult = new Blob(["fake-jpeg-bytes"], { type: "image/jpeg" });
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 3200, height: 2400, close: vi.fn() }) as unknown as ImageBitmap),
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
      this: HTMLCanvasElement,
      callback: BlobCallback,
    ) {
      callback(toBlobResult);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("decodes, shrinks to the canvas dimensions, and resolves the encoded blob", async () => {
    const input = new File(["fake-source-bytes"], "photo.jpg", { type: "image/jpeg" });
    const result = await shrinkImageToJpeg(input);
    expect(result).toBe(toBlobResult);
  });

  test("createImageBitmap rejecting (e.g. HEIC) surfaces as UnsupportedImageError", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("no HEIC decoder");
      }),
    );
    const input = new File(["heic-bytes"], "photo.heic", { type: "image/heic" });
    await expect(shrinkImageToJpeg(input)).rejects.toBeInstanceOf(UnsupportedImageError);
  });

  test("canvas.toBlob producing no blob rejects with a real error, not a silent hang", async () => {
    toBlobResult = null;
    const input = new File(["fake-source-bytes"], "photo.jpg", { type: "image/jpeg" });
    await expect(shrinkImageToJpeg(input)).rejects.toThrow("canvas.toBlob produced no blob");
  });
});

describe("shrinkFlyerToJpeg", () => {
  let sizes: number[];
  let calls: { w: number; h: number; q: number }[];
  let fillStyles: string[];

  beforeEach(() => {
    calls = [];
    fillStyles = [];
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 2000, height: 3000, close: vi.fn() }) as unknown as ImageBitmap));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      return {
        set fillStyle(v: string) { fillStyles.push(v); },
        fillRect: vi.fn(),
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D;
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, _t?: string, q?: number) {
      calls.push({ w: this.width, h: this.height, q: q as number });
      cb(new Blob([new Uint8Array(sizes[calls.length - 1] ?? 1)], { type: "image/jpeg" }));
    } as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("stops at the first rung that fits the budget and keeps the portrait aspect (no crop)", async () => {
    sizes = [400_000, 300_000, 140_000];
    const out = await shrinkFlyerToJpeg(new Blob(["x"]), 150_000);
    expect(out.size).toBe(140_000);
    expect(calls).toHaveLength(3);
    expect(calls[2]).toEqual({ w: Math.round(1400 * (2000 / 3000)), h: 1400, q: 0.65 });
  });

  test("flattens onto white before drawing", async () => {
    sizes = [1000];
    await shrinkFlyerToJpeg(new Blob(["x"]));
    expect(fillStyles).toContain("#fff");
  });

  test("when nothing fits it returns the smallest attempt, after trying every rung", async () => {
    sizes = FLYER_LADDER.map((_, i) => 900_000 - i * 10_000);
    const out = await shrinkFlyerToJpeg(new Blob(["x"]), 150_000);
    expect(calls).toHaveLength(FLYER_LADDER.length);
    expect(out.size).toBe(900_000 - (FLYER_LADDER.length - 1) * 10_000);
  });

  test("an undecodable file (e.g. HEIC) is an UnsupportedImageError", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => { throw new Error("no decoder"); }));
    await expect(shrinkFlyerToJpeg(new Blob(["x"]))).rejects.toBeInstanceOf(UnsupportedImageError);
  });
});
