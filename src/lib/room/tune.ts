/** Our own tunes, as notes: [frequency in Hz, start, length, in beats]. Written for this app, so nobody else holds rights to them. */
export type Note = [hz: number, at: number, beats: number];
const D4 = 293.66, F4 = 349.23, G4 = 392, A4 = 440, C5 = 523.25, D5 = 587.33, F5 = 698.46;

/** The walk-out: about five seconds, played when the sound is switched on and when an auction part opens. */
export const WALK_OUT: Note[] = [
  [D4, 0, 0.5], [D4, 0.75, 0.25], [F4, 1, 0.5], [G4, 1.5, 0.5], [A4, 2, 1], [G4, 3, 0.5], [F4, 3.5, 0.5],
  [G4, 4, 0.5], [G4, 4.75, 0.25], [A4, 5, 0.5], [C5, 5.5, 0.5], [D5, 6, 1.5],
  [C5, 8, 0.5], [A4, 8.5, 0.5], [C5, 9, 0.5], [D5, 9.5, 0.5], [F5, 10, 2],
];
/** Drum hits under it, like a dhol: a low one and a high one. */
export const DRUMS: { low: number[]; high: number[] } = {
  low: [0, 1.5, 2, 3.5, 4, 5.5, 6, 7.5, 8, 9.5, 10],
  high: [0.5, 1, 2.5, 3, 4.5, 5, 6.5, 7, 7.25, 8.5, 9, 10.5, 10.75, 11],
};
export const NEXT_UP: Note[] = [[A4, 0, 0.4], [D5, 0.5, 1]];
export const SOLD: Note[] = [[D4, 1, 1.5], [A4, 1.25, 1.5], [D5, 1.5, 2]];
export const UNSOLD: Note[] = [[A4, 0, 0.6], [F4, 0.6, 1.2]];
