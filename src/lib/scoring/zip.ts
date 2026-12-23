/** True if the bytes are a complete zip: the right first bytes, and the index that is written last. */
export function isWholeZip(b: Buffer): boolean {
  return b.length > 22 && b.readUInt32LE(0) === 0x04034b50 && b.subarray(-65_557).includes(Buffer.from([0x50, 0x4b, 5, 6]));
}
