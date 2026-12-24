// @ts-check
// The catalog of every diagnostic code the lesson/v1 resolver can emit. It is the single
// source for the served reference (GET /api/v1/diagnostics), the generated human document
// (docs/diagnostics.md) and the DiagnosticCode type in the downloadable validator.
//
// A test extracts every code from src/shared/authoring/resolver.js and fails when one is
// missing here, or when an entry here names a code the resolver no longer emits.

/**
 * @typedef {object} DiagnosticEntry
 * @property {string} code               Stable code. Never renamed; retired codes are removed.
 * @property {"error" | "warning"} severity
 * @property {string} path               Where the JSON Pointer points. `<i>`, `<j>` and `<k>` mark array indexes.
 * @property {string} meaning            What the resolver found.
 * @property {string} fix                What the author changes.
 * @property {boolean} schema            True when the JSON Schema alone also rejects the document.
 */

/** @type {DiagnosticEntry[]} */
export const DIAGNOSTICS = [
  // Document guards. These run first and alone: no other rule runs when one fires.
  {
    code: "document.object",
    severity: "error",
    path: "",
    schema: true,
    meaning: "The request body is not a JSON object.",
    fix: "Send one lesson document as a JSON object, not an array, string, number, null or boolean.",
  },
  {
    code: "document.nesting",
    severity: "error",
    path: "",
    schema: false,
    meaning: "The document nests deeper than 32 levels.",
    fix: "A lesson needs at most six levels. Remove the deeply nested value; it is not part of the contract.",
  },
  {
    code: "document.size",
    severity: "error",
    path: "",
    schema: false,
    meaning: "The serialized document is over 1,000,000 bytes.",
    fix: "Shorten capturedText excerpts or split the material into more than one lesson.",
  },

  // Top level.
  {
    code: "schema.unsupported",
    severity: "error",
    path: "/schema",
    schema: true,
    meaning: "The document does not declare schema lesson/v1.",
    fix: 'Set "schema": "lesson/v1" at the top level.',
  },
  {
    code: "title.required",
    severity: "error",
    path: "/title",
    schema: true,
    meaning: "title is missing or blank.",
    fix: "Give the lesson a title.",
  },
  {
    code: "assumedKnowledge.required",
    severity: "error",
    path: "/assumedKnowledge",
    schema: true,
    meaning: "assumedKnowledge is missing or blank.",
    fix: "State in one sentence what the learner already knows.",
  },
  {
    code: "concepts.required",
    severity: "error",
    path: "/concepts",
    schema: true,
    meaning: "concepts is missing or empty.",
    fix: "Add at least one Concept.",
  },
  {
    code: "sources.required",
    severity: "error",
    path: "/sources",
    schema: true,
    meaning: "sources is missing or empty.",
    fix: "Add at least one structured source with type, title and locator.",
  },

  // Concept.
  {
    code: "concept.id",
    severity: "error",
    path: "/concepts/<i>/id",
    schema: false,
    meaning: "The Concept ID is not a UUIDv4 or repeats another Concept's ID.",
    fix: "Generate a fresh UUIDv4 for each Concept.",
  },
  {
    code: "concept.title",
    severity: "error",
    path: "/concepts/<i>/title",
    schema: true,
    meaning: "The Concept title is missing or blank.",
    fix: "Give the Concept a title.",
  },
  {
    code: "concept.statement",
    severity: "error",
    path: "/concepts/<i>/statement",
    schema: true,
    meaning: "statement is present but not a non-empty string.",
    fix: "Write the statement as one sentence, or remove the field.",
  },
  {
    code: "pool.id",
    severity: "error",
    path: "/concepts/<i>/poolId",
    schema: false,
    meaning: "The poolId is not a UUIDv4 or repeats another Concept's poolId.",
    fix: "Generate a fresh UUIDv4 for each Concept's Pool.",
  },
  {
    code: "concept.options.count",
    severity: "error",
    path: "/concepts/<i>/options",
    schema: true,
    meaning: "The Concept does not own exactly three options.",
    fix: "Write exactly three options shared by every MCQ in the Concept.",
  },
  {
    code: "concept.option.id",
    severity: "error",
    path: "/concepts/<i>/options/<j>/id",
    schema: false,
    meaning: "The option ID repeats another option's ID in the Concept.",
    fix: "Use a short unique slug such as reuse or revalidate.",
  },
  {
    code: "concept.option.id.invalid",
    severity: "error",
    path: "/concepts/<i>/options/<j>/id",
    schema: true,
    meaning:
      "The option ID is missing, does not match ^[A-Za-z0-9_-]{1,64}$, or is __proto__, constructor or prototype.",
    fix: "Use a short unique slug such as reuse or revalidate.",
  },
  {
    code: "concept.option.text",
    severity: "error",
    path: "/concepts/<i>/options/<j>/text",
    schema: true,
    meaning: "The option text is missing or blank.",
    fix: "Write the option as the learner reads it.",
  },
  {
    code: "concept.options.ratio",
    severity: "error",
    path: "/concepts/<i>/options",
    schema: false,
    meaning:
      "The longest option is more than 1.35 times the length of the shortest, so length signals the key.",
    fix: "Lengthen the short options or shorten the long one until the ratio is at most 1.35.",
  },
  {
    code: "concept.cards.minimum",
    severity: "error",
    path: "/concepts/<i>/cards",
    schema: true,
    meaning: "The Concept has fewer than two Cards.",
    fix: "Split the idea into at least two Cards. Each Card teaches one idea.",
  },

  // Card.
  {
    code: "card.id",
    severity: "error",
    path: "/concepts/<i>/cards/<j>/id",
    schema: false,
    meaning:
      "The Card ID is not a UUIDv4 or repeats another Card's ID anywhere in the lesson.",
    fix: "Generate a fresh UUIDv4 for each Card.",
  },
  {
    code: "card.heading",
    severity: "error",
    path: "/concepts/<i>/cards/<j>/heading",
    schema: true,
    meaning: "The Card heading is missing or blank.",
    fix: "Give the Card a heading that states its one idea.",
  },
  {
    code: "card.heading.markup",
    severity: "error",
    path: "/concepts/<i>/cards/<j>/heading",
    schema: false,
    meaning:
      "The Card heading holds a tag or attribute outside the markup rule, or a tag without its pair.",
    fix: 'Use only <code>, <em>, <strong>, <sub>, <sup>, <span data-color="red"> and <mark data-color="yellow">, close each one, write &lt; for a literal <, and put a link in sources.',
  },
  {
    code: "card.body.paragraphs",
    severity: "error",
    path: "/concepts/<i>/cards/<j>/body",
    schema: true,
    meaning: "body is not a non-empty array of paragraph strings.",
    fix: "Write body as an array of paragraphs, one string each.",
  },
  {
    code: "card.body.markup",
    severity: "error",
    path: "/concepts/<i>/cards/<j>/body/<k>",
    schema: false,
    meaning:
      "A Card paragraph holds a tag or attribute outside the markup rule, or a tag without its pair.",
    fix: 'Use only <code>, <em>, <strong>, <sub>, <sup>, <span data-color="red"> and <mark data-color="yellow">, close each one, write &lt; for a literal <, and put a link in sources.',
  },
  {
    code: "card.words",
    severity: "error",
    path: "/concepts/<i>/cards/<j>/body",
    schema: false,
    meaning:
      "The Card is under 80 or over 200 words after inline HTML tags are stripped. The sentences on its Slides count. The words of a quote count toward the 80 and never toward the 200.",
    fix: "Write 80 to 200 words across the Card's paragraphs and the sentences on its Slides. Put the literal words of a source in a quote, which can be long.",
  },
  {
    code: "card.paragraphs.single",
    severity: "warning",
    path: "/concepts/<i>/cards/<j>/body",
    schema: false,
    meaning:
      "The Card has one paragraph, so the clamped corrective view has nothing to expand.",
    fix: "Split the Card into at least two paragraphs. The first is shown after a wrong answer.",
  },

  // Misconception.
  {
    code: "misconception.id",
    severity: "error",
    path: "/concepts/<i>/misconceptions/<j>/id",
    schema: false,
    meaning:
      "The misconception ID repeats another misconception's ID in the Concept.",
    fix: "Use a short unique slug that names the belief, such as fresh_means_newest.",
  },
  {
    code: "misconception.id.invalid",
    severity: "error",
    path: "/concepts/<i>/misconceptions/<j>/id",
    schema: true,
    meaning:
      "The misconception ID is missing, does not match ^[A-Za-z0-9_-]{1,64}$, or is a reserved name.",
    fix: "Use a short unique slug that names the belief, such as fresh_means_newest.",
  },
  {
    code: "misconception.statement",
    severity: "error",
    path: "/concepts/<i>/misconceptions/<j>/statement",
    schema: true,
    meaning: "The statement is missing or blank.",
    fix: "Write the belief itself, as the learner would hold it.",
  },
  {
    code: "misconception.card",
    severity: "error",
    path: "/concepts/<i>/misconceptions/<j>/correctingCardId",
    schema: false,
    meaning: "correctingCardId is not the ID of a Card in the same Concept.",
    fix: "Name a Card of this Concept that corrects the belief.",
  },
  {
    code: "misconception.unused",
    severity: "error",
    path: "/concepts/<i>/misconceptions/<j>",
    schema: false,
    meaning: "No MCQ distractor in the Concept maps to this misconception.",
    fix: "Map a distractor to it, or remove the misconception.",
  },

  // Question, any type.
  {
    code: "question.id",
    severity: "error",
    path: "/questions/<i>/id",
    schema: false,
    meaning:
      "The Question ID is not a UUIDv4 or repeats another Question's ID.",
    fix: "Generate a fresh UUIDv4 for each Question.",
  },
  {
    code: "question.concept",
    severity: "error",
    path: "/questions/<i>/conceptId",
    schema: false,
    meaning: "conceptId is not the ID of a Concept in this lesson.",
    fix: "Set conceptId to the id of the Concept the Question checks.",
  },
  {
    code: "question.pool",
    severity: "error",
    path: "/questions/<i>/poolId",
    schema: false,
    meaning: "poolId is not the poolId of the Question's Concept.",
    fix: "Copy the Concept's poolId onto the Question.",
  },
  {
    code: "question.type",
    severity: "error",
    path: "/questions/<i>/type",
    schema: true,
    meaning: "type is not mcq, numeric or short.",
    fix: "Use one of mcq, numeric or short.",
  },
  {
    code: "question.stem",
    severity: "error",
    path: "/questions/<i>/stem",
    schema: true,
    meaning: "The stem is missing or blank.",
    fix: "Write the question text.",
  },
  {
    code: "question.stem.unbound",
    severity: "error",
    path: "/questions/<i>/stem",
    schema: true,
    meaning:
      'The stem contains an unbound reference such as "the above", "the second" or "this approach", so it does not stand alone once the Cards are gone.',
    fix: "Name the thing directly. The stem must make sense with the Cards removed.",
  },
  {
    code: "question.reserved",
    severity: "error",
    path: "/questions/<i>/reserved",
    schema: true,
    meaning: "reserved is present but not a boolean.",
    fix: "Set reserved to true or false, or omit it for false.",
  },
  {
    code: "question.correctingCard",
    severity: "error",
    path: "/questions/<i>/correctingCardId",
    schema: false,
    meaning:
      "correctingCardId is not the ID of a Card in the Question's Concept.",
    fix: "Name the Card of this Concept shown after I don't know or a wrong numeric or short answer.",
  },
  {
    code: "question.feedback",
    severity: "error",
    path: "/questions/<i>/feedback",
    schema: true,
    meaning: "A numeric or short Question has no feedback string.",
    fix: "Write one or two sentences shown after any answer.",
  },
  {
    code: "question.feedback.markup",
    severity: "error",
    path: "/questions/<i>/feedback",
    schema: false,
    meaning:
      "The feedback of a numeric or short Question holds a tag or attribute outside the markup rule, or a tag without its pair.",
    fix: 'Use only <code>, <em>, <strong>, <sub>, <sup>, <span data-color="red"> and <mark data-color="yellow">, close each one, write &lt; for a literal <, and put a link in sources.',
  },

  // MCQ.
  {
    code: "mcq.key",
    severity: "error",
    path: "/questions/<i>/key",
    schema: false,
    meaning: "key is not one option ID of the Concept's shared option set.",
    fix: "Set key to the id of the correct option in the Concept's options.",
  },
  {
    code: "mcq.map.shape",
    severity: "error",
    path: "/questions/<i>/map",
    schema: true,
    meaning:
      "map is missing or is not an object of exactly two entries whose keys and values are local IDs.",
    fix: "Give map one entry per distractor: its option ID mapped to a misconception ID.",
  },
  {
    code: "mcq.feedback.shape",
    severity: "error",
    path: "/questions/<i>/feedback",
    schema: true,
    meaning:
      "feedback is missing or is not an object of exactly three entries with local-ID keys and non-empty text.",
    fix: "Give feedback one entry per option ID, including the key, each a sentence or two.",
  },
  {
    code: "mcq.feedback.missing",
    severity: "error",
    path: "/questions/<i>/feedback/<optionId>",
    schema: false,
    meaning:
      "An option of the Concept, possibly the key, has no feedback entry.",
    fix: "Add feedback for every option ID in the Concept's set, including the key.",
  },
  {
    code: "mcq.feedback.extra",
    severity: "error",
    path: "/questions/<i>/feedback/<optionId>",
    schema: false,
    meaning: "feedback has a key that is not an option ID of the Concept.",
    fix: "Remove the entry or correct the option ID.",
  },
  {
    code: "mcq.feedback.markup",
    severity: "error",
    path: "/questions/<i>/feedback/<optionId>",
    schema: false,
    meaning:
      "The feedback of an MCQ option holds a tag or attribute outside the markup rule, or a tag without its pair.",
    fix: 'Use only <code>, <em>, <strong>, <sub>, <sup>, <span data-color="red"> and <mark data-color="yellow">, close each one, write &lt; for a literal <, and put a link in sources.',
  },
  {
    code: "mcq.map.missing",
    severity: "error",
    path: "/questions/<i>/map/<optionId>",
    schema: false,
    meaning: "A distractor option has no map entry.",
    fix: "Map every non-key option ID to a misconception ID in the Concept.",
  },
  {
    code: "mcq.map.unknown",
    severity: "error",
    path: "/questions/<i>/map/<optionId>",
    schema: false,
    meaning:
      "The map entry names a misconception ID that is not in the Concept.",
    fix: "Use an id from the Concept's misconceptions, or add the misconception there.",
  },
  {
    code: "mcq.map.extra",
    severity: "error",
    path: "/questions/<i>/map/<optionId>",
    schema: false,
    meaning:
      "map has an entry for the key or for an ID that is not an option of the Concept.",
    fix: "Keep only the distractor option IDs in map.",
  },

  // Numeric.
  {
    code: "numeric.reserved",
    severity: "error",
    path: "/questions/<i>/reserved",
    schema: true,
    meaning: "A numeric Question is marked reserved.",
    fix: "Reserve an MCQ or short Question for the Wrap-up instead; numeric Questions are never reserved.",
  },
  {
    code: "numeric.answer",
    severity: "error",
    path: "/questions/<i>/answer",
    schema: true,
    meaning: "answer is not a finite number.",
    fix: "Set answer to a JSON number.",
  },
  {
    code: "numeric.answer.uncovered",
    severity: "error",
    path: "/questions/<i>/answer",
    schema: false,
    meaning:
      "The answer, written as a number, appears in no Card of the Question's Concept.",
    fix: "Teach the number in a Card of the Concept, or ask about a number the Cards contain.",
  },
  {
    code: "numeric.tolerance.missing",
    severity: "error",
    path: "/questions/<i>/tolerance",
    schema: true,
    meaning: "tolerance is missing or zero.",
    fix: "Set a positive tolerance from the claim being tested, not from the decimal places.",
  },
  {
    code: "numeric.tolerance",
    severity: "error",
    path: "/questions/<i>/tolerance",
    schema: true,
    meaning: "tolerance is present but not a non-negative finite number.",
    fix: "Set tolerance to a positive JSON number.",
  },
  {
    code: "numeric.unit",
    severity: "error",
    path: "/questions/<i>/unit",
    schema: true,
    meaning: "unit is present but not a string.",
    fix: "Set unit to a short string such as seconds, or omit it.",
  },

  // Short.
  {
    code: "short.answer",
    severity: "error",
    path: "/questions/<i>/answer",
    schema: true,
    meaning: "A short Question has no canonical answer string.",
    fix: "Set answer to the accepted text. Matching ignores case and surrounding whitespace.",
  },
  {
    code: "short.aliases",
    severity: "error",
    path: "/questions/<i>/aliases",
    schema: true,
    meaning: "aliases is present but not an array of non-empty strings.",
    fix: "List other accepted spellings as strings, or omit aliases.",
  },

  // Lesson-wide and per-Pool.
  {
    code: "lesson.key.longest",
    severity: "error",
    path: "/concepts",
    schema: false,
    meaning:
      "The key is the longest option in more than one third of the lesson's MCQs, so length signals the answer.",
    fix: "Rewrite options so the key is the longest in at most one third of MCQs, counted across the whole lesson.",
  },
  {
    code: "pool.reserved.missing",
    severity: "error",
    path: "/concepts/<i>/poolId",
    schema: false,
    meaning: "No Question of this Concept's Pool is reserved for the Wrap-up.",
    fix: "Mark at least one MCQ or short Question of the Pool reserved: true.",
  },
  {
    code: "pool.drawable.minimum",
    severity: "error",
    path: "/concepts/<i>/poolId",
    schema: false,
    meaning:
      "The Pool has fewer than three drawable (non-reserved) Questions, so the Check cannot ask once and re-ask twice.",
    fix: "Add drawable Questions to the Pool until it has at least three, plus one reserved.",
  },

  // Quotes.
  {
    code: "quote.shape",
    severity: "error",
    path: "/media/<i>/quote",
    schema: true,
    meaning:
      "quote is not an object with source, by, where and text, or has another property.",
    fix: "Send source, by, where and text, and nothing else.",
  },
  {
    code: "quote.place",
    severity: "error",
    path: "/media/<i>/at",
    schema: true,
    meaning: "The quote stands somewhere else than on a Card.",
    fix: "Use { card, after }.",
  },
  {
    code: "quote.source",
    severity: "error",
    path: "/media/<i>/quote/source",
    schema: false,
    meaning: "No entry of sources has this number.",
    fix: "Add the source to sources and send its place in that list, 0 for the first.",
  },
  {
    code: "quote.by",
    severity: "error",
    path: "/media/<i>/quote/by",
    schema: true,
    meaning: "by is missing, blank or longer than 200 characters.",
    fix: "Name the authors, or the organization behind the source. Shorten a long list with et al.",
  },
  {
    code: "quote.where",
    severity: "error",
    path: "/media/<i>/quote/where",
    schema: true,
    meaning: "where is missing, blank or longer than 200 characters.",
    fix: "Say where in the source the words are, such as Section 3.1, page 10.",
  },
  {
    code: "quote.text",
    severity: "error",
    path: "/media/<i>/quote/text",
    schema: true,
    meaning:
      "text is not a list of parts, each a non-empty string, { formula } with rows of pieces, or { lines }.",
    fix: "Send one string for each paragraph, { formula: [[left, = right]] } for a displayed formula, and { lines } for code whose lines and spaces have to stay.",
  },
  {
    code: "quote.text.markup",
    severity: "error",
    path: "/media/<i>/quote/text/<j>",
    schema: false,
    meaning:
      "The quote holds a tag or attribute outside the markup rule, or a tag without its pair.",
    fix: 'Use only <code>, <em>, <strong>, <sub>, <sup>, <span data-color="red"> and <mark data-color="yellow">, close each one, and write &lt; for a literal <.',
  },
  // Sounds.
  {
    code: "sound.shape",
    severity: "error",
    path: "/media/<i>/sound",
    schema: true,
    meaning:
      "sound is not an object with abc, or has a property other than abc, say and staff.",
    fix: "Send abc, and say or staff when you want them.",
  },
  {
    code: "sound.abc",
    severity: "error",
    path: "/media/<i>/sound/abc",
    schema: true,
    meaning:
      "The notes are missing, outside the accepted part of ABC, or do not add up.",
    fix: "Follow the message, which names the first five problems. The accepted part is in /docs/api-v1.md, under Sound.",
  },
  {
    code: "sound.say",
    severity: "error",
    path: "/media/<i>/sound/say",
    schema: true,
    meaning: "say is empty or has more than 300 characters.",
    fix: "Write one or two plain sentences, or leave say out.",
  },
  {
    code: "sound.staff",
    severity: "error",
    path: "/media/<i>/sound/staff",
    schema: true,
    meaning: "staff is not shown, or after stands outside a Question.",
    fix: "Write shown, write after in a Question, or leave staff out.",
  },
  {
    code: "sound.unread",
    severity: "warning",
    path: "/media/<i>",
    schema: false,
    meaning:
      "This validator does not read notes. It has only checked the letters.",
    fix: "Send the document to POST /api/v1/lesson-resolutions and compare the notes it lists with what you meant.",
  },
  // Slides.
  {
    code: "media.list",
    severity: "error",
    path: "/media",
    schema: true,
    meaning: "media is not an array, or has more than 500 entries.",
    fix: "Send an array of entries, or leave media out.",
  },
  {
    code: "media.entry",
    severity: "error",
    path: "/media/<i>",
    schema: true,
    meaning:
      "An entry has none of slides, sound and quote, has more than one, or has a property that is not in the contract.",
    fix: "Send at and one of the three, and nothing else.",
  },
  {
    code: "media.at",
    severity: "error",
    path: "/media/<i>/at",
    schema: true,
    meaning: "The place has none of the four shapes.",
    fix: "Use { card, after }, { question }, { question, feedback } or { concept, option }.",
  },
  {
    code: "media.at.card",
    severity: "error",
    path: "/media/<i>/at/card",
    schema: false,
    meaning: "No Card in the lesson has this ID.",
    fix: "Copy the id of the Card the Slides belong to.",
  },
  {
    code: "media.at.after",
    severity: "error",
    path: "/media/<i>/at/after",
    schema: false,
    meaning: "after is larger than the number of paragraphs in the Card.",
    fix: "Use the number of paragraphs that stand above, up to all of them.",
  },
  {
    code: "media.at.question",
    severity: "error",
    path: "/media/<i>/at/question",
    schema: false,
    meaning: "No Question in the lesson has this ID.",
    fix: "Copy the id of the Question the Slides belong to.",
  },
  {
    code: "media.at.feedback",
    severity: "error",
    path: "/media/<i>/at/feedback",
    schema: false,
    meaning: "The Question has no such feedback.",
    fix: "For an MCQ name the option's ID. For a numeric or short Question write true.",
  },
  {
    code: "media.at.option",
    severity: "error",
    path: "/media/<i>/at/option",
    schema: false,
    meaning: "No Concept with this ID has an option with this ID.",
    fix: "Copy the id of the Concept and of one of its three options.",
  },
  {
    code: "media.limit",
    severity: "error",
    path: "/media/<i>",
    schema: false,
    meaning:
      "The place already has as many as it can: three Slides and Sounds on a Card, two in a Question, one in a feedback or an option.",
    fix: "Join two sets into one with more slides, or move one.",
  },
  {
    code: "media.option.some",
    severity: "error",
    path: "/media/<i>",
    schema: false,
    meaning:
      "Some options of the Concept have a picture or a Sound and some do not.",
    fix: "Give all three options a picture, all three a Sound, or none of them anything.",
  },
  {
    code: "media.option.single",
    severity: "error",
    path: "/media/<i>/slides/steps",
    schema: false,
    meaning: "An option has several slides.",
    fix: "Keep one slide. Several belong under the text of the Question.",
  },
  {
    code: "media.answer",
    severity: "warning",
    path: "/media/<i>",
    schema: false,
    meaning:
      "Words or notes that come before the learner answers give the right answer away.",
    fix: "Follow the message. Leave it when the word or the comparison is part of the question.",
  },
  {
    code: "slides.shape",
    severity: "error",
    path: "/media/<i>/slides",
    schema: true,
    meaning:
      "slides is neither a drawing with box, svg and steps nor staves with steps, or has another property.",
    fix: "Send box, svg and steps for a drawing, or steps alone for staves.",
  },
  {
    code: "slides.box",
    severity: "error",
    path: "/media/<i>/slides/box",
    schema: true,
    meaning: "box is not [width, height] within the limits.",
    fix: "Use a width of 240 to 400 and a height of 40 to 400. 320 wide fits a phone.",
  },
  {
    code: "slides.svg",
    severity: "error",
    path: "/media/<i>/slides/svg",
    schema: true,
    meaning: "The drawing is missing, empty or over 8,000 characters.",
    fix: "Write the drawing as one string, without an outer <svg>. Round the numbers in long paths.",
  },
  {
    code: "slides.svg.drawing",
    severity: "error",
    path: "/media/<i>/slides/svg",
    schema: false,
    meaning:
      "The drawing holds an element, an attribute or a value outside the lists, a part ID twice, or a tag without its pair.",
    fix: "Follow the message, which names the first five. The lists are in /docs/api-v1.md, under Slides.",
  },
  {
    code: "slides.steps",
    severity: "error",
    path: "/media/<i>/slides/steps",
    schema: true,
    meaning: "steps is not a list of 1 to 10 slides.",
    fix: "Write one entry for each slide. A single picture has one.",
  },
  {
    code: "slides.step",
    severity: "error",
    path: "/media/<i>/slides/steps/<j>",
    schema: true,
    meaning:
      "A slide is not an object, or has a property that does not belong to its kind.",
    fix: "Give the slide say or alt. With a drawing add do when something changes, and without one add abc.",
  },
  {
    code: "slides.step.abc",
    severity: "error",
    path: "/media/<i>/slides/steps/<j>/abc",
    schema: true,
    meaning:
      "The notes on the slide are missing, outside the accepted part of ABC, or do not add up.",
    fix: "Follow the message, which names the first five problems. The accepted part is in /docs/api-v1.md, under Sound.",
  },
  {
    code: "slides.step.say",
    severity: "error",
    path: "/media/<i>/slides/steps/<j>",
    schema: true,
    meaning: "The slide has no words, or more than 300 characters.",
    fix: "Say in one or two plain sentences what this picture shows.",
  },
  {
    code: "slides.step.alt",
    severity: "error",
    path: "/media/<i>/slides/steps/<j>/alt",
    schema: false,
    meaning:
      "The slide has alt on a Card or in a feedback, or has both say and alt.",
    fix: "Use say there. In a Question or an option use one of the two.",
  },
  {
    code: "slides.step.do",
    severity: "error",
    path: "/media/<i>/slides/steps/<j>/do",
    schema: true,
    meaning: "do is not a list, or has more than 60 changes.",
    fix: "List the changes. Put parts that change together in one <g> with an id.",
  },
  {
    code: "slides.change",
    severity: "error",
    path: "/media/<i>/slides/steps/<j>/do/<k>",
    schema: true,
    meaning:
      "A change has no part ID, no change, or one outside show, hide, move, turn, scale, fill and stroke.",
    fix: "Follow the message, which gives the shape of each.",
  },
  {
    code: "slides.change.part",
    severity: "error",
    path: "/media/<i>/slides/steps/<j>/do/<k>/id",
    schema: false,
    meaning: "No part of the drawing has this ID.",
    fix: "Use an id that an element of the drawing has. The message lists them.",
  },

  // Sources.
  {
    code: "source.type",
    severity: "error",
    path: "/sources/<i>/type",
    schema: true,
    meaning: "The source type is missing or blank.",
    fix: "Name the kind of source, such as specification, documentation, repository, commit or conversation.",
  },
  {
    code: "source.title",
    severity: "error",
    path: "/sources/<i>/title",
    schema: true,
    meaning: "The source title is missing or blank.",
    fix: "Give the source a title.",
  },
  {
    code: "source.locator",
    severity: "error",
    path: "/sources/<i>/locator",
    schema: true,
    meaning: "The source locator is missing or blank.",
    fix: "Give a URL, path, commit SHA or other way to find the source again.",
  },
  {
    code: "source.capturedText",
    severity: "error",
    path: "/sources/<i>/capturedText",
    schema: true,
    meaning: "capturedText is present but neither a string nor null.",
    fix: "Set capturedText to an excerpt string, null, or omit it.",
  },

  // Provenance.
  {
    code: "provenance.required",
    severity: "error",
    path: "/provenance",
    schema: true,
    meaning:
      "provenance is missing, or its status is neither provided nor declined.",
    fix: 'Send { "status": "provided", ...five fields } or { "status": "declined" }. Omission is invalid.',
  },
  {
    code: "provenance.client",
    severity: "error",
    path: "/provenance/client",
    schema: true,
    meaning: "status is provided but client is missing or blank.",
    fix: "Name the agent product, or use unknown.",
  },
  {
    code: "provenance.harness",
    severity: "error",
    path: "/provenance/harness",
    schema: true,
    meaning: "status is provided but harness is missing or blank.",
    fix: "Name the runtime the agent ran in, or use unknown.",
  },
  {
    code: "provenance.model",
    severity: "error",
    path: "/provenance/model",
    schema: true,
    meaning: "status is provided but model is missing or blank.",
    fix: "Give the model identifier, or use unknown.",
  },
  {
    code: "provenance.client_version",
    severity: "error",
    path: "/provenance/client_version",
    schema: true,
    meaning: "status is provided but client_version is missing or blank.",
    fix: "Give the client version, or use unknown.",
  },
  {
    code: "provenance.session_reference",
    severity: "error",
    path: "/provenance/session_reference",
    schema: true,
    meaning: "status is provided but session_reference is missing or blank.",
    fix: "Give an opaque session reference, or use unknown.",
  },
];

/** Codes in catalog order. */
export const DIAGNOSTIC_CODES = DIAGNOSTICS.map((entry) => entry.code);

/** The reference document served at /api/v1/diagnostics. */
export const diagnosticsReference = {
  schema: "lesson/v1",
  ordering:
    "Diagnostics are sorted by JSON Pointer path (numeric segments numerically), then by code.",
  severities: {
    error:
      "The document is invalid. The resolution API answers 422 and no draft is created.",
    warning:
      "The document is valid. The resolution API answers 200 and includes the warning.",
  },
  guards:
    "document.object, document.nesting and document.size run first and alone; when one fires it is the only diagnostic.",
  schemaField:
    "schema: true means the JSON Schema at /api/v1/schemas/lesson/v1 also rejects a document that triggers this code. schema: false means only the resolver and the downloadable validator catch it.",
  diagnostics: DIAGNOSTICS,
};
