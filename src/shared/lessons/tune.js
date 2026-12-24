// @ts-check
// Notes in a lesson: ABC text, from the author's words to the notes that sound. ABC is a large
// language and its readers are forgiving, so only a small part of it is accepted here, and what is
// accepted has to add up. The server and the browser read a tune with the same library, abcjs,
// which the caller hands over: the browser loads it only for a lesson that has notes.

/** The most characters in one tune, and the most notes. */
export const ABC_CHARACTERS = 2000;
export const ABC_NOTES = 400;
/** The longest a tune can last in seconds, with its repeats. */
export const TUNE_SECONDS = 30;
/** Quarter notes a minute: the slowest, the fastest, and the tempo of a tune without `Q:`. */
export const TEMPO = { least: 40, most: 200, usual: 100 };
/** The most notes at once, and the lowest and highest one: A0 and C8, the ends of a piano. */
export const TUNE_VOICES = 8;
export const TUNE_PITCH = [21, 108];

/** What the fields before the notes can say. */
const HEADER = {
  X: /^\d{1,4}$/,
  M: /^(none|C\|?|([1-9]|1[0-6])\/(1|2|4|8|16))$/,
  L: /^1\/(1|2|4|8|16|32)$/,
  Q: /^\d{1,2}\/(1|2|4|8|16)=\d{1,3}$/,
  V: /^[A-Za-z0-9]{1,8}( clef=(treble|bass|alto|tenor))?( name="[^"<>&\\]{1,20}")?$/,
  K: /^(none|[A-G][#b]? ?(m|min|minor|maj|major|dor|dorian|phr|phrygian|lyd|lydian|mix|mixolydian|aeo|aeolian|loc|locrian|ion|ionian)?)( clef=(treble|bass|alto|tenor))?$/,
};
const FIELDS =
  "X:, M:4/4, L:1/4, Q:1/4=80, V:1 clef=bass, %%score {1 2} and K:Eb, with K: last";
const SCORE = /^%%(score|staves) [A-Za-z0-9 {}()[\]|]{1,60}$/;
/** What stands between the notes: words in quotes, signs, a change of key or voice. */
const WORDS = /"([^"\n]{1,40})"/g;
const SIGNS = /!(fermata|accent|>|[0-5])!/g;
const INLINE = /\[(K|V):([^\]\n]*)\]/g;
const NOT_NOTES = /[^A-Ga-gz\d\s[\](){}|:<>/,'^_=-]/gu;

/**
 * A tune taken apart: its header, and each line after it.
 * @param {string} abc
 */
function lines(abc) {
  const all = abc.trim().split(/\r?\n/);
  const key = all.findIndex((line) => line.startsWith("K:"));
  return { header: all.slice(0, key + 1), body: all.slice(key + 1) };
}

/** The value of a header field, or undefined. @param {string[]} header @param {string} name */
function field(header, name) {
  return header
    .find((line) => line.startsWith(`${name}:`))
    ?.slice(2)
    .trim();
}

/**
 * Everything in a tune that is outside the accepted part of ABC, in words. This needs no library, so
 * the validator that agents download finds these too.
 * @param {string} abc
 * @returns {string[]}
 */
export function tuneProblems(abc) {
  if (abc.length > ABC_CHARACTERS) {
    return [`The notes have at most ${ABC_CHARACTERS} characters.`];
  }
  const { header, body } = lines(abc);
  if (!header.length) {
    return [`The notes need the line K: before them. Before K: go ${FIELDS}.`];
  }
  const problems = new Set();
  const voices = new Set();
  let written = 0;
  for (const line of header) {
    const name = line.slice(0, 1);
    const value = line.slice(2).trim();
    if (SCORE.test(line)) continue;
    const accepted = line[1] === ":" && HEADER[/** @type {"X"} */ (name)];
    if (!accepted || !accepted.test(value)) {
      problems.add(
        `"${line.slice(0, 40)}" cannot stand here. It is ${FIELDS}.`,
      );
    } else if (name === "V") voices.add(value.split(" ")[0]);
  }
  /** @param {string} value */
  const voice = (value) => {
    if (!voices.has(value.trim())) {
      problems.add(`Voice "${value.trim()}" has no V: line before K:.`);
    }
  };
  for (const line of body) {
    if (/^w:/.test(line)) continue;
    if (/^V:/.test(line)) {
      voice(line.slice(2));
      continue;
    }
    const music = line
      .replaceAll(INLINE, (_, name, value) => {
        if (name === "V") voice(value);
        else if (!HEADER.K.test(value.trim())) {
          problems.add(`K:${value} is not a key.`);
        }
        return " ";
      })
      .replaceAll(WORDS, " ")
      .replaceAll(SIGNS, " ");
    if (/^[A-Za-z]:/.test(line) || /^%/.test(line)) {
      problems.add(
        `"${line.slice(0, 40)}" cannot stand among the notes. Lines there are notes, w: with words under them, and V: for a voice.`,
      );
      continue;
    }
    written += music.match(/[A-Ga-g]/g)?.length ?? 0;
    const [sign] = music.match(/![^!\s]*!?/) ?? [];
    const [other] = music.replaceAll(/![^!\s]*!?/g, " ").match(NOT_NOTES) ?? [];
    if (sign) {
      problems.add(
        `${sign} is not a sign here. The signs are !fermata!, !accent! and a finger, !1! to !5!.`,
      );
    }
    if (other) {
      problems.add(
        `"${other}" is not a note or a sign here. Notes are A to G and a to g, a rest is z, and words go in quotes.`,
      );
    }
  }
  if (written > ABC_NOTES) {
    problems.add(`It has ${written} notes, and the most is ${ABC_NOTES}.`);
  }
  return [...problems];
}

/** The words a learner reads on the staff: in quotes, under the notes and beside a voice. @param {string} abc */
export function tuneWords(abc) {
  const under = lines(abc).body.filter((line) => line.startsWith("w:"));
  const quoted = [...abc.matchAll(WORDS)].map(([, words]) => words);
  return [...quoted, ...under.map((line) => line.slice(2).trim())].join(" . ");
}

/**
 * What this module uses of abcjs.
 * @typedef {{ parseOnly: (abc: string) => Tune[] }} AbcReader
 * @typedef {object} Tune
 * @property {string[]} [warnings]
 * @property {{ staff?: { key?: { accidentals?: Accidental[] }, voices?: Drawn[][] }[] }[]} lines
 * @property {(options: { chordsOff: boolean }) => { totalDuration: number, tracks: Played[][] }} setUpAudio
 * @typedef {{ acc: string, note: string }} Accidental
 * @typedef {object} Drawn  A note, a rest, a bar line or a change of key on a staff
 * @property {string} el_type
 * @property {string} [type]
 * @property {number} [duration]
 * @property {object} [rest]
 * @property {{ pitch: number, accidental?: string }[]} [pitches]
 * @property {Accidental[]} [accidentals]
 * @property {number} [startTriplet]
 * @property {number} [tripletMultiplier]
 * @property {boolean} [endTriplet]
 * @property {string} [startEnding]
 * @typedef {{ cmd: string, pitch: number, start: number, duration: number }} Played
 */

/** One note that sounds: a MIDI pitch, and when and how long in seconds. @typedef {{ pitch: number, start: number, length: number }} SoundingNote */

/**
 * @typedef {object} TuneReading
 * @property {string[]} problems
 * @property {string[]} voices  What each voice plays, as written: "C4 [E4 G4] | rest F#4"
 * @property {SoundingNote[]} notes  With repeats played out
 * @property {number} seconds
 */

const SPELLED = {
  sharp: "#",
  flat: "b",
  dblsharp: "##",
  dblflat: "bb",
  natural: "",
};

const SIGN_WORDS = {
  "#": "sharp",
  b: "flat",
  "##": "double sharp",
  bb: "double flat",
};

/** Note names as an author reads them: C4 is the C in the middle of a piano. @param {number} pitch @param {string} accidental */
function noteName(pitch, accidental) {
  const step = ((pitch % 7) + 7) % 7;
  const sign = SPELLED[/** @type {"sharp"} */ (accidental)] ?? "";
  return `${"CDEFGAB"[step]}${sign}${4 + Math.floor(pitch / 7)}`;
}

/** How long a bar is, as a part of a whole note, or null when the tune has no meter. @param {string} abc */
function barLength(abc) {
  const meter = field(lines(abc).header, "M") ?? "none";
  if (meter === "none") return null;
  if (meter.startsWith("C")) return 1;
  const [beats, unit] = meter.split("/").map(Number);
  return beats / unit;
}

/** @param {string} abc  Quarter notes a minute. */
export function tuneTempo(abc) {
  const tempo = field(lines(abc).header, "Q");
  if (!tempo) return TEMPO.usual;
  const [length, count] = tempo.split("=");
  const [part, whole] = length.split("/").map(Number);
  return ((Number(count) * part) / whole) * 4;
}

/** The voices of a tune, each as one row of everything drawn in it, from the first line to the last. @param {Tune} tune */
function drawnVoices(tune) {
  /** @type {Map<string, Drawn[]>} */
  const voices = new Map();
  for (const line of tune.lines) {
    (line.staff ?? []).forEach((staff, staffIndex) =>
      (staff.voices ?? []).forEach((drawn, voiceIndex) => {
        const name = `${staffIndex}.${voiceIndex}`;
        const key = { el_type: "key", accidentals: staff.key?.accidentals };
        voices.set(name, [...(voices.get(name) ?? []), key, ...drawn]);
      }),
    );
  }
  return [...voices.values()];
}

/**
 * What one voice plays, in words, and how long each of its bars is.
 * @param {Drawn[]} drawn
 */
function readVoice(drawn) {
  /** @type {Map<string, string>} */
  let key = new Map();
  /** Accidentals written in this bar. @type {Map<number, string>} */
  let written = new Map();
  let triplet = 1;
  let length = 0;
  let opens = true;
  /** @type {string[]} */
  const words = [];
  /** `free`: a bar at a repeat, an ending or a double line can be a part of one. @type {{ length: number, free: boolean }[]} */
  const bars = [];
  for (const item of drawn) {
    if (item.el_type === "key") {
      key = new Map(
        (item.accidentals ?? []).map(({ note, acc }) => [
          note.toUpperCase(),
          acc,
        ]),
      );
    } else if (item.el_type === "bar") {
      written = new Map();
      const parts = item.type !== "bar_thin" || !!item.startEnding;
      if (length > 0) {
        bars.push({ length, free: opens || parts });
        words.push("|");
      }
      opens = parts || (length === 0 && opens);
      length = 0;
    } else if (item.el_type === "note") {
      if (item.startTriplet) triplet = item.tripletMultiplier ?? 1;
      length += (item.duration ?? 0) * triplet;
      if (item.endTriplet) triplet = 1;
      const names = (item.pitches ?? []).map(({ pitch, accidental }) => {
        if (accidental) written.set(pitch, accidental);
        const letter = "CDEFGAB"[((pitch % 7) + 7) % 7];
        return noteName(pitch, written.get(pitch) ?? key.get(letter) ?? "");
      });
      if (names.length > 1) words.push(`[${names.join(" ")}]`);
      else words.push(names[0] ?? "rest");
    }
  }
  if (length > 0) bars.push({ length, free: true });
  if (words.at(-1) === "|") words.pop();
  if (bars.length) bars[bars.length - 1].free = true;
  return { words: words.join(" "), bars };
}

const NEAR = 0.0005;

/** A length in quarter notes, for a message. @param {number} length */
const quarters = (length) => String(Math.round(length * 400) / 100);

/** The most notes that sound at the same time. @param {SoundingNote[]} notes */
function together(notes) {
  return Math.max(
    0,
    ...notes.map(
      ({ start }) =>
        notes.filter(
          (other) =>
            other.start <= start + NEAR &&
            other.start + other.length > start + NEAR,
        ).length,
    ),
  );
}

/**
 * Read a tune: what is wrong with it, what it says, and the notes that sound.
 * @param {AbcReader} reader
 * @param {string} abc
 * @returns {TuneReading}
 */
export function readTune(reader, abc) {
  const problems = tuneProblems(abc);
  if (!problems.length) {
    try {
      return readAccepted(reader, abc);
    } catch {
      // The library gives up on some repeats and endings that have no partner.
      problems.push(
        "This cannot be read. Look at the repeats, the endings and the brackets.",
      );
    }
  }
  return { problems, voices: [], notes: [], seconds: 0 };
}

/** @param {AbcReader} reader @param {string} abc @returns {TuneReading} */
function readAccepted(reader, abc) {
  /** @type {string[]} */
  const problems = [];
  const tempo = tuneTempo(abc);
  if (tempo < TEMPO.least || tempo > TEMPO.most) {
    problems.push(
      `The tempo is ${Math.round(tempo)} quarter notes a minute. It is ${TEMPO.least} to ${TEMPO.most}.`,
    );
    return { problems, voices: [], notes: [], seconds: 0 };
  }
  const [tune] = reader.parseOnly(abc);
  // The library's own warnings hold HTML around the place. The words before it are enough.
  for (const warning of tune.warnings ?? []) {
    const [, line, column, what] =
      warning.match(/:(\d+):(\d+): ([^:<]*)/) ?? [];
    problems.push(
      `${(what ?? "This cannot be read").trim()}, at line ${line ?? "?"}, character ${column ?? "?"}.`,
    );
  }
  const read = drawnVoices(tune).map(readVoice);
  const bar = barLength(abc);
  read.forEach(({ bars }, voice) => {
    const where = read.length > 1 ? ` of voice ${voice + 1}` : "";
    bars.forEach(({ length, free }, index) => {
      if (bar === null) return;
      if (length > bar + NEAR || (length < bar - NEAR && !free)) {
        problems.push(
          `Bar ${index + 1}${where} has ${quarters(length)} quarter notes, and the meter gives it ${quarters(bar)}.`,
        );
      }
    });
  });
  const lengths = read.map(({ bars }) =>
    bars.reduce((sum, { length }) => sum + length, 0),
  );
  if (lengths.some((length) => Math.abs(length - lengths[0]) > NEAR)) {
    problems.push(
      `The voices are not equally long: ${lengths.map(quarters).join(", ")} quarter notes.`,
    );
  }

  const { totalDuration, tracks } = tune.setUpAudio({ chordsOff: true });
  const whole = 240 / tempo;
  const notes = tracks
    .flat()
    .filter(({ cmd }) => cmd === "note")
    .map(({ pitch, start, duration }) => ({
      pitch,
      start: start * whole,
      length: duration * whole,
    }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const seconds = totalDuration * whole;
  if (!notes.length) problems.push("There are no notes in it.");
  if (seconds > TUNE_SECONDS + NEAR) {
    problems.push(
      `It lasts ${Math.ceil(seconds)} seconds, and the most is ${TUNE_SECONDS}.`,
    );
  }
  if (notes.length > ABC_NOTES) {
    problems.push(
      `It plays ${notes.length} notes, and the most is ${ABC_NOTES}.`,
    );
  } else if (together(notes) > TUNE_VOICES) {
    problems.push(
      `${together(notes)} notes sound at once, and the most is ${TUNE_VOICES}.`,
    );
  }
  if (
    notes.some(({ pitch }) => pitch < TUNE_PITCH[0] || pitch > TUNE_PITCH[1])
  ) {
    problems.push("A note is lower than A0 or higher than C8.");
  }
  return { problems, voices: read.map(({ words }) => words), notes, seconds };
}

/**
 * The voices of a tune for a screen reader: "E flat 4, F 4".
 * @param {string[]} voices
 */
export function spokenTune(voices) {
  return voices
    .map((voice) =>
      voice
        .replaceAll(" | ", ", next bar: ")
        .replaceAll(/([A-G])(##|bb|#|b)?(-?\d)/g, (_, letter, sign, octave) =>
          [letter, sign && SIGN_WORDS[/** @type {"#"} */ (sign)], octave]
            .filter(Boolean)
            .join(" "),
        )
        .replaceAll(/(\d|rest) (?=[A-G[r])/g, "$1, ")
        .replaceAll("[", "together ")
        .replaceAll("]", ""),
    )
    .join(". Next voice: ");
}
