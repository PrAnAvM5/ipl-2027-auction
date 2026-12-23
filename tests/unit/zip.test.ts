import { expect, it } from "vitest";
import { isWholeZip } from "../../src/lib/scoring/zip.ts";

it("accepts a complete zip and refuses a web page or a download that was cut off", () => {
  const start = Buffer.from([0x50, 0x4b, 3, 4]);
  const end = Buffer.concat([Buffer.from([0x50, 0x4b, 5, 6]), Buffer.alloc(18)]);
  expect(isWholeZip(Buffer.concat([start, Buffer.alloc(100), end]))).toBe(true);
  expect(isWholeZip(Buffer.concat([start, Buffer.alloc(100)]))).toBe(false);
  expect(isWholeZip(Buffer.from("<!DOCTYPE html><title>One moment, please...</title>"))).toBe(false);
  expect(isWholeZip(Buffer.alloc(0))).toBe(false);
});
