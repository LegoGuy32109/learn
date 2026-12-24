import { expect, test } from "bun:test";
import { ok as assert } from "node:assert/strict";
import {
  type AuthoredLesson,
  authoredLesson,
  DEMO_LESSON as lesson,
} from "../support/demo-lesson.ts";
import {
  CHORD,
  DOT,
  ofType,
  onFirstCard,
  PASSAGE,
  quotedOnFirstCard,
  SCALE,
} from "../support/slides.ts";
import { readNotes } from "../../src/server/tunes.ts";
import manifest from "../../fixtures/authoring/manifest.json" with { type: "json" };
import {
  MAX_DOCUMENT_BYTES,
  resolveLesson,
} from "../../src/shared/authoring/resolver.js";

const fixturesRoot = new URL("../../fixtures/", import.meta.url);

async function fixture(file: string): Promise<unknown> {
  return JSON.parse(await Bun.file(new URL(file, fixturesRoot)).text());
}

test("lesson/v1 resolver is deterministic and write-free", async () => {
  const first = await resolveLesson(lesson);
  const second = await resolveLesson(structuredClone(lesson));
  assert(first.valid, JSON.stringify(first.diagnostics));
  assert(first.fingerprint?.startsWith("sha256:"));
  expect<string | null>(first.fingerprint).toStrictEqual(second.fingerprint);
  expect(first.normalizedLesson?.title).toStrictEqual(lesson.title);
  expect(first.diagnostics).toStrictEqual([]);
});

test("the fingerprint ignores object key order and provenance but follows authored array order", async () => {
  const reordered = {
    ...structuredClone(lesson),
    concepts: lesson.concepts.map((concept) =>
      Object.fromEntries(Object.entries(concept).reverse()),
    ),
    provenance: { status: "declined" },
  };
  const swapped = structuredClone(lesson);
  swapped.concepts.reverse();
  const base = await resolveLesson(lesson);
  expect((await resolveLesson(reordered)).fingerprint).toStrictEqual(
    base.fingerprint,
  );
  assert((await resolveLesson(swapped)).fingerprint !== base.fingerprint);
});

test("resolver requires explicit provenance", async () => {
  const { provenance: _provenance, ...input } = structuredClone(lesson);
  const result = await resolveLesson(input);
  expect(result.valid).toStrictEqual(false);
  assert(
    result.diagnostics.some(
      (diagnostic) => diagnostic.code === "provenance.required",
    ),
  );
});

test("declined provenance is explicit and valid", async () => {
  const input = structuredClone(lesson);
  input.provenance = { status: "declined" };
  assert((await resolveLesson(input)).valid);
});

test("every authoring fixture resolves to its manifest outcome", async () => {
  for (const entry of manifest) {
    const result = await resolveLesson(await fixture(entry.file));
    const codes = result.diagnostics.map((diagnostic) => diagnostic.code);
    expect(
      result.valid,
      `${entry.file}: ${JSON.stringify(result.diagnostics)}`,
    ).toStrictEqual(entry.valid);
    if (entry.exact) expect(codes, entry.file).toStrictEqual(entry.codes);
    else {
      for (const code of entry.codes) {
        assert(
          codes.includes(code),
          `${entry.file} lacks ${code}: ${codes.join(", ")}`,
        );
      }
    }
    for (const diagnostic of result.diagnostics) {
      assert(
        diagnostic.path === "" || diagnostic.path.startsWith("/"),
        `${entry.file}: ${diagnostic.path} is not a JSON Pointer`,
      );
      assert(["error", "warning"].includes(diagnostic.severity));
    }
  }
});

test("each rule has a fixture that triggers only that rule", () => {
  // A code the fixture's one mistake necessarily causes is listed as `implied` and does not count.
  const own = (entry: (typeof manifest)[number]) =>
    entry.codes.filter(
      (code) =>
        !(("implied" in entry ? entry.implied : []) as string[]).includes(code),
    );
  const isolated = new Set(
    manifest
      .filter((entry) => entry.exact && own(entry).length === 1)
      .map((entry) => own(entry)[0]),
  );
  const required = [
    "concept.options.count",
    "mcq.key",
    "mcq.map.missing",
    "mcq.map.unknown",
    "mcq.feedback.missing",
    "misconception.card",
    "misconception.unused",
    "pool.reserved.missing",
    "numeric.reserved",
    "card.body.paragraphs",
    "card.words",
    "concept.options.ratio",
    "lesson.key.longest",
    "question.stem.unbound",
    "numeric.answer.uncovered",
    "numeric.tolerance.missing",
    "pool.drawable.minimum",
    "card.paragraphs.single",
  ];
  for (const code of required) {
    assert(isolated.has(code), `no isolated fixture for ${code}`);
  }
});

test("a lesson with only warnings resolves valid and includes them", async () => {
  const result = await resolveLesson(
    await fixture("authoring/valid/warning-single-paragraph-card.json"),
  );
  assert(result.valid);
  expect(
    result.diagnostics.map((diagnostic) => [
      diagnostic.severity,
      diagnostic.code,
    ]),
  ).toStrictEqual([["warning", "card.paragraphs.single"]]);
  assert(result.fingerprint);
});

test("diagnostics are ordered by path, then code, whatever the input order", async () => {
  const { title: _title, ...input } = structuredClone(lesson);
  input.questions[9].stem =
    "Compared with the previous one, what does no-store mean?";
  const numeric = input.questions[1];
  assert(numeric.type === "numeric");
  numeric.tolerance = 0;
  numeric.answer = 181;
  input.concepts[0].misconceptions[0].correctingCardId =
    input.concepts[1].cards[0].id;
  const result = await resolveLesson(input);
  const pairs = result.diagnostics.map(
    (diagnostic) => `${diagnostic.path} ${diagnostic.code}`,
  );
  expect(pairs).toStrictEqual([
    "/concepts/0/misconceptions/0/correctingCardId misconception.card",
    "/questions/1/answer numeric.answer.uncovered",
    "/questions/1/tolerance numeric.tolerance.missing",
    "/questions/9/stem question.stem.unbound",
    "/title title.required",
  ]);
});

test("numeric segments sort numerically so /questions/10 follows /questions/9", async () => {
  const input = structuredClone(lesson);
  input.questions[10].stem =
    "As mentioned before, which directive means store nothing?";
  input.questions[9].stem =
    "Other than the one already covered, which directive means store nothing?";
  const result = await resolveLesson(input);
  expect(result.diagnostics.map((diagnostic) => diagnostic.path)).toStrictEqual(
    ["/questions/9/stem", "/questions/10/stem"],
  );
});

test("card word counts strip inline HTML before counting", async () => {
  const input = structuredClone(lesson);
  const card = input.concepts[0].cards[0];
  const words = card.body
    .join(" ")
    .replace(/<[^>]+>/g, "")
    .trim()
    .split(/\s+/).length;
  card.body = [
    card.body.join(" ") +
      " <code>" +
      Array.from({ length: 200 - words + 1 }, (_, index) => `tag${index}`).join(
        " ",
      ) +
      "</code>",
  ];
  const result = await resolveLesson(input);
  expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toStrictEqual(
    ["card.paragraphs.single", "card.words"],
  );
  const tagged = structuredClone(lesson);
  tagged.concepts[0].cards[0].body = tagged.concepts[0].cards[0].body.map(
    (paragraph: string) => `<mark data-color="blue">${paragraph}</mark>`,
  );
  expect((await resolveLesson(tagged)).diagnostics).toStrictEqual([]);
});

test("the normalized lesson keeps only contract fields and trims text", async () => {
  const base = structuredClone(lesson);
  const input = {
    ...base,
    title: "  padded  ",
    unknownField: { nested: [1, 2, 3] },
    concepts: [
      { ...base.concepts[0], surprise: "ignored" },
      ...base.concepts.slice(1),
    ],
  };
  const result = await resolveLesson(input);
  assert(result.valid, JSON.stringify(result.diagnostics));
  const normalized = result.normalizedLesson;
  expect(normalized.title).toStrictEqual("padded");
  expect("unknownField" in normalized).toStrictEqual(false);
  expect("surprise" in normalized.concepts[0]).toStrictEqual(false);
  expect(normalized.questions[0].reserved).toStrictEqual(false);
  expect(normalized.questions[3].reserved).toStrictEqual(true);
  expect(Object.keys(normalized.questions[0].feedback)).toStrictEqual(
    [...Object.keys(normalized.questions[0].feedback)].sort(),
  );
});

test("adversarial documents are rejected without a crash or a hang", async () => {
  let deep: unknown = [];
  for (let depth = 0; depth < 100_000; depth++) deep = [deep];
  const nested = await resolveLesson({
    ...structuredClone(lesson),
    extra: deep,
  });
  expect(nested.diagnostics.map((diagnostic) => diagnostic.code)).toStrictEqual(
    ["document.nesting"],
  );

  const huge = structuredClone(lesson);
  huge.assumedKnowledge = "x".repeat(MAX_DOCUMENT_BYTES + 1);
  const oversized = await resolveLesson(huge);
  expect(
    oversized.diagnostics.map((diagnostic) => diagnostic.code),
  ).toStrictEqual(["document.size"]);

  const scalars = await Promise.all(
    [null, 1, "lesson", [], true].map((value) => resolveLesson(value)),
  );
  for (const result of scalars) {
    expect(
      result.diagnostics.map((diagnostic) => diagnostic.code),
    ).toStrictEqual(["document.object"]);
  }

  const polluted = JSON.parse(
    '{"__proto__":{"valid":true},"constructor":{"prototype":{"x":1}},"schema":"lesson/v1"}',
  );
  const result = await resolveLesson(polluted);
  expect(result.valid).toStrictEqual(false);
  expect(({} as { valid?: unknown }).valid).toStrictEqual(undefined);
});

test("a long card is counted in time that grows with its length", async () => {
  for (const unit of ["<a", "<em>", "< ", "a ", "&"]) {
    const document = authoredLesson(lesson.title);
    document.concepts[0].cards[0].body = [
      unit.repeat(Math.ceil(300_000 / unit.length)),
    ];
    const start = performance.now();
    await resolveLesson(document);
    expect(performance.now() - start, unit).toBeLessThan(1500);
  }
});

test("an ID must be a string: an array holding a valid UUID is rejected, not coerced", async () => {
  const cases: Array<[string, (input: AuthoredLesson) => void]> = [
    [
      "concept.id",
      (input) => {
        Object.assign(input.concepts[0], { id: [input.concepts[0].id] });
      },
    ],
    [
      "pool.id",
      (input) => {
        Object.assign(input.concepts[0], {
          poolId: [input.concepts[0].poolId],
        });
      },
    ],
    [
      "card.id",
      (input) => {
        const card = input.concepts[0].cards[0];
        Object.assign(card, { id: [card.id] });
      },
    ],
    [
      "question.id",
      (input) => {
        Object.assign(input.questions[0], { id: [input.questions[0].id] });
      },
    ],
  ];
  for (const [code, mutate] of cases) {
    const input = authoredLesson(lesson.title);
    mutate(input);
    const result = await resolveLesson(input);
    expect(result.valid, code).toStrictEqual(false);
    assert(
      result.diagnostics.some((diagnostic) => diagnostic.code === code),
      `${code} is reported for an array-wrapped ID`,
    );
  }
});

test("a document must name its schema: schemaVersion alone is not lesson/v1", async () => {
  const { schema: _schema, ...unnamed } = authoredLesson(
    lesson.title,
  ) as AuthoredLesson & { schema?: string };
  const result = await resolveLesson({ ...unnamed, schemaVersion: 1 });
  expect(result.valid).toStrictEqual(false);
  expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toStrictEqual(
    ["schema.unsupported"],
  );
});

test("Slides come back as they were sent, and a lesson without them keeps its fingerprint", async () => {
  const drawn = await resolveLesson(onFirstCard(structuredClone(lesson)));
  assert(drawn.valid, JSON.stringify(drawn.diagnostics));
  expect(drawn.normalizedLesson.media?.[0]).toMatchObject({ slides: DOT });
  const again = await resolveLesson({
    ...drawn.normalizedLesson,
    schema: "lesson/v1",
  });
  expect(again.fingerprint).toStrictEqual(drawn.fingerprint);

  const plain = await resolveLesson(lesson);
  const empty = await resolveLesson({ ...lesson, media: [] });
  assert(plain.valid && empty.valid);
  expect("media" in empty.normalizedLesson).toBe(false);
  expect<string>(empty.fingerprint).toStrictEqual(plain.fingerprint);
  assert(drawn.fingerprint !== plain.fingerprint);
});

test("the sentences on Slides count toward the words of their Card", async () => {
  const say = "word ".repeat(55).trim();
  const long = { ...DOT, steps: [1, 2, 3, 4].map(() => ({ say })) };
  const result = await resolveLesson(
    onFirstCard(structuredClone(lesson), long),
  );
  expect(result.diagnostics.map(({ code }) => code)).toStrictEqual([
    "card.words",
  ]);
  expect(result.diagnostics[0].message).toContain("sentences on its Slides");
});

/** A quote of so many words. */
const ofWords = (count: number) => ({
  ...PASSAGE,
  text: ["word ".repeat(count).trim()],
});

test("a quote can be long, and the words of the author still cannot", async () => {
  const good = await resolveLesson(
    quotedOnFirstCard(structuredClone(lesson), ofWords(3000)),
  );
  assert(good.valid, JSON.stringify(good.diagnostics));
  expect(good.diagnostics).toStrictEqual([]);

  const wordy = quotedOnFirstCard(structuredClone(lesson), ofWords(3000));
  wordy.concepts[0].cards[0].body.push("word ".repeat(200));
  const refused = await resolveLesson(wordy);
  expect(refused.diagnostics.map(({ code }) => code)).toStrictEqual([
    "card.words",
  ]);
  expect(refused.diagnostics[0].message).toContain("without its quotes");
});

test("a short introduction is enough for a Card with a quote", async () => {
  const codes = async (words: number) => {
    const input = quotedOnFirstCard(structuredClone(lesson), ofWords(words));
    input.concepts[0].cards[0].body = ["Read how the paper says it. 180"];
    const { diagnostics } = await resolveLesson(input);
    return diagnostics.map(({ code }) => code);
  };
  expect(await codes(200)).toStrictEqual([]);
  expect(await codes(20)).toStrictEqual(["card.words"]);
});

test("a numeric answer can be in a quote", async () => {
  const { answer, conceptId } = ofType(lesson, "numeric");
  const strip = (input: AuthoredLesson) => {
    for (const { id, cards } of input.concepts) {
      if (id !== conceptId) continue;
      for (const card of cards) {
        card.body = card.body.map((text) =>
          text.replaceAll(String(answer), "many"),
        );
      }
    }
    return input;
  };
  const without = await resolveLesson(strip(structuredClone(lesson)));
  expect(without.diagnostics.map(({ code }) => code)).toStrictEqual([
    "numeric.answer.uncovered",
  ]);
  const said = { ...PASSAGE, text: [`It takes ${answer}.`] };
  const quoted = strip(quotedOnFirstCard(structuredClone(lesson), said));
  expect((await resolveLesson(quoted)).diagnostics).toStrictEqual([]);
});

test("a quote keeps its line breaks, and the spaces in its listings", async () => {
  const text = [
    "  One \r\n  two.  ",
    { lines: "\n\n  if a  \r\n    b\n\n  c \n\n" },
  ];
  const result = await resolveLesson(
    quotedOnFirstCard(structuredClone(lesson), { ...PASSAGE, text }),
  );
  assert(result.valid, JSON.stringify(result.diagnostics));
  const media = result.normalizedLesson.media ?? [];
  expect(media[0]).toMatchObject({
    quote: { text: ["One\ntwo.", { lines: "  if a\n    b\n\n  c" }] },
  });
  const again = await resolveLesson({
    ...result.normalizedLesson,
    schema: "lesson/v1",
  });
  expect(again.fingerprint).toStrictEqual(result.fingerprint);
});

test("words that show before the answer and name it bring a warning", async () => {
  const told = async (say: string, at: (lesson: AuthoredLesson) => object) => {
    const input = structuredClone(lesson) as AuthoredLesson;
    const slides = { ...DOT, steps: [{ say }] };
    Object.assign(input, { media: [{ at: at(input), slides }] });
    const { valid, diagnostics } = await resolveLesson(input);
    assert(valid, JSON.stringify(diagnostics));
    return diagnostics.map(({ code }) => code);
  };
  const short = ofType(lesson, "short");
  const asked = () => ({ question: short.id });
  const warned = ["media.answer"];
  expect(await told(`It is ${short.answer.toUpperCase()}!`, asked)).toEqual(
    warned,
  );
  expect(await told(`It is x${short.answer}x`, asked)).toEqual([]);
  expect(await told("Nothing here.", asked)).toEqual([]);
  const after = () => ({ question: short.id, feedback: true });
  expect(await told(`It is ${short.answer}.`, after)).toEqual([]);
  const mcq = ofType(lesson, "mcq");
  const right = lesson.concepts
    .flatMap(({ options }) => options)
    .find(({ id }) => id === mcq.key);
  assert(right);
  expect(await told(right.text, () => ({ question: mcq.id }))).toEqual(warned);
});

/** The demo lesson with these Sounds at these places, resolved with the notes read. */
function withSounds(
  sounds: (lesson: AuthoredLesson) => { at: object; sound: object }[],
) {
  const input = authoredLesson(lesson.title);
  return resolveLesson({ ...input, media: sounds(input) }, readNotes);
}

test("a Sound comes back with the notes it holds, on a refused lesson too", async () => {
  const card = ({ concepts }: AuthoredLesson) => ({
    card: concepts[0].cards[0].id,
    after: 1,
  });
  const good = await withSounds((input) => [{ at: card(input), sound: SCALE }]);
  assert(good.valid, JSON.stringify(good.diagnostics));
  expect(good.diagnostics).toStrictEqual([]);
  expect(good.normalizedLesson.media?.[0]).toMatchObject({ sound: SCALE });
  const scale = ["C4 D4 E4 F4 | G4 A4 B4 C5"];
  const sounds = [{ path: "/media/0/sound", voices: scale, seconds: 4 }];
  expect(good.sounds).toStrictEqual(sounds);

  const abc = "M:4/4\nL:1/4\nK:C\nC | D E F | G |]";
  const bad = await withSounds((input) => [
    { at: card(input), sound: { abc } },
  ]);
  expect(bad.diagnostics.map(({ code }) => code)).toStrictEqual(["sound.abc"]);
  expect(bad.diagnostics[0].message).toContain("Bar 2 has 3 quarter notes");
  expect(bad.sounds?.[0].voices).toStrictEqual(["C4 | D4 E4 F4 | G4"]);

  const after = await withSounds((input) => [
    { at: card(input), sound: { ...SCALE, staff: "after" } },
  ]);
  expect(after.diagnostics.map(({ code }) => code)).toStrictEqual([
    "sound.staff",
  ]);
});

test("without the library a Sound is taken as it is, and a warning says that nobody read it", async () => {
  const input = authoredLesson(lesson.title);
  const at = { card: input.concepts[0].cards[0].id, after: 0 };
  const alone = await resolveLesson({
    ...input,
    media: [{ at, sound: SCALE }],
  });
  expect(alone.valid).toBe(true);
  expect(alone.sounds).toBeUndefined();
  expect(alone.diagnostics.map(({ code }) => code)).toStrictEqual([
    "sound.unread",
  ]);
  const read = await withSounds(() => [{ at, sound: SCALE }]);
  expect(alone.fingerprint).toStrictEqual(read.fingerprint);
});

test("a Question that plays or names its answer brings a warning, and a staff that waits does not", async () => {
  const mcq = ofType(lesson, "mcq");
  const concept = lesson.concepts.find(({ id }) => id === mcq.conceptId);
  assert(concept);
  const right = concept.options.find(({ id }) => id === mcq.key);
  const abc = (note: string) => `L:1/4\nK:C\n${note}`;
  const asks = async (sound: object) => {
    const { valid, diagnostics } = await withSounds(() => [
      { at: { question: mcq.id }, sound },
      ...concept.options.map(({ id }, index) => ({
        at: { concept: concept.id, option: id },
        sound: { abc: abc(id === mcq.key ? "C" : "DE"[index % 2]) },
      })),
    ]);
    assert(valid, JSON.stringify(diagnostics));
    return diagnostics.map(({ code }) => code);
  };
  expect(await asks({ abc: abc("G") })).toStrictEqual([]);
  expect(await asks({ abc: abc("C") })).toStrictEqual(["media.answer"]);
  const say = `This is: ${right?.text}`;
  expect(await asks({ abc: abc("G"), say })).toStrictEqual(["media.answer"]);
  expect(await asks({ abc: abc("G"), say, staff: "after" })).toStrictEqual([]);
});

test("staves on slides are read back slide by slide, and a mistake names its slide", async () => {
  const input = onFirstCard(authoredLesson(lesson.title), CHORD);
  const good = await resolveLesson(input, readNotes);
  assert(good.valid, JSON.stringify(good.diagnostics));
  expect(good.normalizedLesson.media?.[0]).toMatchObject({ slides: CHORD });
  expect(good.sounds?.map(({ path, voices }) => [path, ...voices])).toEqual([
    ["/media/0/slides/steps/0", "[C4 E4]"],
    ["/media/0/slides/steps/1", "[C4 E4 G4]"],
  ]);
  const steps = [CHORD.steps[0], { say: "Wrong.", abc: "K:C\nH" }];
  const bad = await resolveLesson(
    onFirstCard(authoredLesson(lesson.title), { steps }),
    readNotes,
  );
  expect(bad.diagnostics.map(({ code, path }) => [code, path])).toEqual([
    ["slides.step.abc", "/media/0/slides/steps/1/abc"],
  ]);
});
