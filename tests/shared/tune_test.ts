import abcjs from "abcjs";
import { expect, test } from "bun:test";
import {
  frequency,
  RATE,
  samples,
  waveFile,
} from "../../src/client/ui/wave.js";
import {
  type AbcReader,
  readTune,
  spokenTune,
  tuneProblems,
  tuneWords,
} from "../../src/shared/lessons/tune.js";

const read = (abc: string) => readTune(abcjs as unknown as AbcReader, abc);
const pitches = (abc: string) => read(abc).notes.map(({ pitch }) => pitch);

/** The MIDI pitch a note name stands for, worked out without the library. */
function midi(name: string) {
  const [, letter, sign, octave] = name.match(/^([A-G])(#*|b*)(-?\d)$/) ?? [];
  const step = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter] ?? NaN;
  const shift = sign.startsWith("b") ? -sign.length : sign.length;
  return step + shift + 12 * (Number(octave) + 1);
}

test("a tune is read as its notes, with the key, the accidentals and the bars", () => {
  const { problems, voices, notes, seconds } = read(
    "M:4/4\nL:1/4\nQ:1/4=60\nK:Eb\nE =A ^F A | [EGB]2 z e |]",
  );
  expect(problems).toEqual([]);
  expect(voices).toEqual(["Eb4 A4 F#4 A4 | [Eb4 G4 Bb4] rest Eb5"]);
  expect(seconds).toBe(8);
  expect(notes.map(({ pitch }) => pitch)).toEqual([
    63, 69, 66, 69, 63, 67, 70, 75,
  ]);
  expect(notes.at(-1)).toEqual({ pitch: 75, start: 7, length: 1 });
});

test("the names and the sound agree in every key, clef and mode", () => {
  const body = "C ^D E _F | G =A B, c | ^^f __g a' c, |]";
  for (const root of ["C", "F#", "Bb", "Eb", "A", "D", "G", "Ab"]) {
    for (const mode of ["", "m", "dor", "phr", "lyd", "mix", "loc"]) {
      for (const clef of ["treble", "bass", "alto", "tenor"]) {
        const tune = `M:4/4\nL:1/4\nK:${root}${mode} clef=${clef}\n${body}`;
        const { voices, notes, problems } = read(tune);
        expect(problems, tune).toEqual([]);
        const named = voices[0].split(" ").filter((word) => word !== "|");
        expect(named.map(midi), tune).toEqual(notes.map(({ pitch }) => pitch));
      }
    }
  }
});

test("triplets, ties, broken rhythm, pickups, repeats and endings add up", () => {
  for (const abc of [
    "M:6/8\nL:1/8\nK:D\nA | d2 e f>ga | (3def a2 z d- | d3- d2 |]",
    "M:3/4\nL:1/4\nK:C\n|: C D E |[1 F2 G :|[2 F3 |]",
    'M:4/4\nL:1/8\nK:Am\n{g}a2 (gf) e4 |\n"Am" [Ace]8 |]\nw: one two',
    "K:C\nC3 D2 | E",
  ]) {
    expect(read(abc).problems, abc).toEqual([]);
  }
  // C D E, F2 G and the start again, with the other ending.
  expect(pitches("M:3/4\nL:1/4\nK:C\n|: C D E |[1 F2 G :|[2 F3 |]")).toEqual([
    60, 62, 64, 65, 67, 60, 62, 64, 65,
  ]);
});

test("two voices are read apart and play together", () => {
  const tune =
    "M:4/4\nL:1/2\nV:T clef=treble\nV:B clef=bass\n%%score {T B}\nK:G\nV:T\n[Bd] [ce] |]\nV:B\n[G,,G,] [C,G,] |]";
  const { problems, voices, notes } = read(tune);
  expect(problems).toEqual([]);
  expect(voices).toEqual(["[B4 D5] [C5 E5]", "[G2 G3] [C3 G3]"]);
  expect(notes.filter(({ start }) => start === 0)).toHaveLength(4);
  expect(read(tune.replace(" [C,G,]", "")).problems).toEqual([
    "The voices are not equally long: 4, 2 quarter notes.",
  ]);
});

test("each mistake is named", () => {
  const cases: [string, string][] = [
    ["C D E", "need the line K:"],
    ["T:A title\nK:C\nC", '"T:A title" cannot stand here'],
    ["%%MIDI program 40\nK:C\nC", "cannot stand here"],
    ["K:C transpose=2\nC", "cannot stand here"],
    ["K:H\nC", "cannot stand here"],
    ["K:C\nC h", '"h" is not a note'],
    ["K:C\nC & E", '"&" is not a note'],
    ["K:C\n!trill!C", "!trill! is not a sign"],
    ["K:C\nC [K:X] D", "K:X is not a key"],
    ["K:C\nC\nM:3/4\nD", "cannot stand among the notes"],
    ["K:C\n[V:2] C", 'Voice "2" has no V: line'],
    ["K:C\n[CE", "at line 2"],
    ["K:C\nz4", "There are no notes"],
    ["M:4/4\nL:1/4\nK:C\nC D E F G |]", "Bar 1 has 5 quarter notes"],
    ["Q:1/4=300\nK:C\nC", "The tempo is 300"],
    ["Q:1/4=40\nL:1/1\nK:C\nC C C C C C", "It lasts 36 seconds"],
    ["K:C\n[CDEFGABcd]", "9 notes sound at once"],
    ["K:C\nC,,,,", "lower than A0"],
    ["K:C\n|:C|1 C:|2".padEnd(200, "|:C|1 C:|2"), "cannot be read"],
    [`K:C\n${"C".repeat(2000)}`, "at most 2000 characters"],
  ];
  for (const [abc, words] of cases) {
    expect(read(abc).problems.join(" "), abc).toContain(words);
  }
  expect(tuneProblems("K:C\nC h")).toHaveLength(1);
  // The words of the library hold HTML, and none of it comes through.
  expect(read("K:C\n[C<E").problems.join()).not.toMatch(/<(span|b)/);
});

test("the words on a staff are found, and the notes can be said", () => {
  const abc = 'K:C\n"^tonic"C "G7"D |]\nw: one two';
  expect(tuneWords(abc)).toBe("^tonic . G7 . one two");
  expect(spokenTune(read("K:Eb\nE [Gc] z | ^F").voices)).toBe(
    "E flat 4, together G 4, C 5 rest, next bar: F sharp 4",
  );
});

/** The strongest of the pitches in a stretch of samples. */
function heard(mix: Float32Array, second: number) {
  const from = Math.round(second * RATE);
  let best = { pitch: 0, power: 0 };
  for (let pitch = 48; pitch <= 84; pitch++) {
    let [cos, sin] = [0, 0];
    for (let at = 0; at < 4096; at++) {
      const angle = (2 * Math.PI * frequency(pitch) * at) / RATE;
      cos += mix[from + at] * Math.cos(angle);
      sin += mix[from + at] * Math.sin(angle);
    }
    const power = cos ** 2 + sin ** 2;
    if (power > best.power) best = { pitch, power };
  }
  return best.pitch;
}

test("the samples hold the pitches of the tune, and the file says how long it is", () => {
  const { notes, seconds } = read("L:1/4\nQ:1/4=60\nK:Eb\nE F G A B c");
  const mix = samples(notes);
  expect(notes.map(({ start }) => heard(mix, start + 0.3))).toEqual([
    63, 65, 67, 68, 70, 72,
  ]);
  expect(Math.max(...mix)).toBeLessThanOrEqual(0.61);
  const file = waveFile(notes);
  expect(file.byteLength).toBe(44 + mix.length * 2);
  expect(mix.length / RATE).toBeGreaterThan(seconds);
  expect(new TextDecoder().decode(file.slice(0, 4))).toBe("RIFF");
  expect(samples([]).every((value) => value === 0)).toBe(true);
});
