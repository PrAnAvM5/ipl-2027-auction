/**
 * Works out how far this phone's clock is from the server's, so every phone shows the same
 * countdown even if its own clock is wrong.
 *
 * Each request gives one sample: the server's time is assumed to be from the middle of the
 * round trip, so the error is at most half the round trip. Of the last few samples we trust
 * the one with the shortest round trip.
 */
export class ServerClock {
  private samples: { offset: number; rtt: number }[] = [];

  constructor(private readonly keep = 6) {}

  sample(serverNow: number, sentAt: number, receivedAt: number) {
    const rtt = Math.max(0, receivedAt - sentAt);
    this.samples.push({ offset: serverNow - (sentAt + rtt / 2), rtt });
    if (this.samples.length > this.keep) this.samples.shift();
  }

  /** Server minus phone, in ms; null until the first sample. */
  get offset(): number | null {
    if (!this.samples.length) return null;
    return this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).offset;
  }

  now(localNow: number): number | null {
    const o = this.offset;
    return o === null ? null : localNow + o;
  }
}
