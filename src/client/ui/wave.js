// @ts-check
// From notes to a sound file in memory. An iPhone on silent plays an audio element and not Web Audio,
// so the whole tune is computed at once as samples and handed over as one file. There is one plain
// tone, and nothing in a lesson can change it.

/** @typedef {import("../../shared/lessons/tune.js").SoundingNote} SoundingNote */

/** Samples a second. The highest overtone here is far below half of it. */
export const RATE = 22_050;
const HIGHEST = 9000;
/** How loud the tone and its overtones start. The higher ones also fade sooner. */
const OVERTONES = [1, 0.45, 0.22, 0.1, 0.05];
/** Seconds: how fast a note comes in, how long it rings after its end, and the silence at the end. */
const ATTACK = 0.01;
const RING = 0.28;
/** The loudest sample, as a part of the loudest one possible. */
const PEAK = 0.6;
const HEAD = 44;

/** @param {number} pitch  A MIDI pitch: 69 is the A of 440 Hz */
export const frequency = (pitch) => 440 * 2 ** ((pitch - 69) / 12);

/**
 * The samples of a tune, between -1 and 1.
 * @param {readonly SoundingNote[]} notes
 */
export function samples(notes) {
  const end = Math.max(0, ...notes.map(({ start, length }) => start + length));
  const mix = new Float32Array(Math.ceil((end + RING + 0.05) * RATE));
  for (const { pitch, start, length } of notes) {
    const from = Math.round(start * RATE);
    const count = Math.round((length + RING) * RATE);
    OVERTONES.forEach((loud, index) => {
      const pitchHertz = frequency(pitch) * (index + 1);
      if (pitchHertz > HIGHEST) return;
      const turn = (2 * Math.PI * pitchHertz) / RATE;
      const fade = ((1 + index * 0.6) * 1.6) / RATE;
      for (let at = 0; at < count && from + at < mix.length; at++) {
        const comes = Math.min(1, at / (ATTACK * RATE));
        const goes = Math.min(1, (count - at) / (RING * RATE));
        mix[from + at] +=
          loud * comes * goes * Math.exp(-at * fade) * Math.sin(turn * at);
      }
    });
  }
  let top = 0;
  for (const value of mix) top = Math.max(top, Math.abs(value));
  return top ? mix.map((value) => (value / top) * PEAK) : mix;
}

/**
 * A tune as a WAV file: one channel, 16 bits.
 * @param {readonly SoundingNote[]} notes
 */
export function waveFile(notes) {
  const mix = samples(notes);
  const size = mix.length * 2;
  const file = new DataView(new ArrayBuffer(HEAD + size));
  /** @param {number} at @param {string} letters */
  const word = (at, letters) => {
    for (const [index, letter] of [...letters].entries()) {
      file.setUint8(at + index, letter.charCodeAt(0));
    }
  };
  word(0, "RIFF");
  file.setUint32(4, HEAD - 8 + size, true);
  word(8, "WAVEfmt ");
  file.setUint32(16, 16, true);
  file.setUint16(20, 1, true);
  file.setUint16(22, 1, true);
  file.setUint32(24, RATE, true);
  file.setUint32(28, RATE * 2, true);
  file.setUint16(32, 2, true);
  file.setUint16(34, 16, true);
  word(36, "data");
  file.setUint32(40, size, true);
  for (const [index, value] of mix.entries()) {
    file.setInt16(HEAD + index * 2, Math.round(value * 32_767), true);
  }
  return file.buffer;
}
