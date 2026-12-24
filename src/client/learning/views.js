// @ts-check
/** @typedef {import("./flow.js").Flow | import("./drill-flow.js").DrillFlow} ShellFlow */
/** @typedef {import("../../shared/learning/progress.js").Progress} Progress */
/** @typedef {import("../../shared/lessons/types.js").Card} Card */
/** @typedef {import("../../shared/lessons/types.js").Concept} Concept */
/** @typedef {import("../../shared/lessons/types.js").Lesson} Lesson */
/** @typedef {import("../../shared/lessons/types.js").Question} Question */
/** @typedef {import("../../shared/lessons/types.js").Slides} Slides */
/** @typedef {import("../../shared/lessons/types.js").Sound} Sound */
/** @typedef {import("../../shared/lessons/types.js").Quote} Quote */
/** @typedef {ReturnType<typeof cardFlow>} CardFlow */
/** @typedef {import("../../shared/lessons/lesson.js").Shown} Shown */
// Renders the Card, Question, feedback, corrective and summary views of the learning shell.
import { shuffled } from "../../shared/learning/shuffle.js";
import { drawSlide } from "../../shared/lessons/drawing.js";
import {
  cardFlow,
  card as findCard,
  feedbackMedia,
  optionMedia,
  questionMedia,
} from "../../shared/lessons/lesson.js";
import { renderMarkup } from "../../shared/lessons/markup.js";
import { answerInWords } from "../../shared/learning/answer.js";
import { describeOutcome } from "../../shared/learning/drill.js";
import {
  actionButton,
  BACK,
  backButton,
  CHECK,
  CHEVRON,
  escape,
  icon,
  PLAY,
  QUOTE,
} from "../ui/controls.js";

/**
 * A Card's paragraphs, Slides, Sounds and quotes. An agent wrote them, so only the markup in `markup.js` and
 * the drawings of `drawing.js` reach the page as HTML. `data-part` marks the text of a Card that a comment
 * can be about: the heading, then each paragraph, each sentence on a slide and each part of a quote, in
 * reading order.
 * @param {Lesson} lesson
 * @param {CardFlow} flow
 */
export function cardParts(lesson, flow) {
  return flow
    .map((part) => {
      if ("text" in part) return `<p data-part>${renderMarkup(part.text)}</p>`;
      if ("quote" in part) return quoteView(lesson, part.quote);
      return mediaView(lesson, part);
    })
    .join("");
}

/**
 * Literal words of a source, set apart by a line at their side. On top is one small line, what they are
 * from and where in it they are, and choosing it shows who wrote them and how to find the source.
 * @param {Lesson} lesson
 * @param {Quote} quote
 */
function quoteView(lesson, { source, by, where, text }) {
  const from = lesson.sources?.[source];
  const title = from ? `<cite>${escape(from.title)}</cite>` : "";
  const found = from ? `<p>${escape(from.locator)}</p>` : "";
  const credit = `<details class="credit"><summary>${icon(QUOTE)}<span class="from"><span class="sr">Quoted from </span>${title}<span class="where">${escape(where)}</span></span>${icon(CHEVRON)}</summary><p>${escape(by)}</p>${found}</details>`;
  const parts = text.map((part) => {
    if (typeof part === "string") {
      return `<p data-part>${renderMarkup(part)}</p>`;
    }
    // These scroll sideways, so the keyboard has to reach them.
    return "lines" in part
      ? `<pre data-part tabindex="0">${renderMarkup(part.lines)}</pre>`
      : `<div class="formula" data-part tabindex="0"><div>${formulaRows(part.formula)}</div></div>`;
  });
  return `<figure class="quoted"><figcaption>${credit}</figcaption><blockquote>${parts.join("")}</blockquote></figure>`;
}

/** The number of a formula, such as (12), which stands a little apart from it. */
const NUMBER = /^\(\d+[a-z]?\)$/;

/**
 * The rows of a formula, with its pieces under each other. The space after a piece and the line break
 * after a row are only for its text, which a comment quotes: `quotedText` in quote.js reads the same.
 * @param {string[][]} rows
 */
function formulaRows(rows) {
  return rows
    .map((row, index) => {
      const end = index + 1 < rows.length ? "\n" : "";
      const pieces = row.map(
        (piece, at) =>
          `<span${at && NUMBER.test(piece) ? ' class="number"' : ""}>${renderMarkup(piece)}${at + 1 < row.length ? " " : end}</span>`,
      );
      return `<div>${pieces.join("")}</div>`;
    })
    .join("");
}

/** Slides, or a Sound with everything it can show. @param {Lesson} lesson @param {Shown} shown */
function mediaView(lesson, shown) {
  return "slides" in shown
    ? slidesView(lesson, shown.slides)
    : soundView(lesson, shown.sound);
}

/**
 * Where a Sound or Slides are in the lesson. The page holds this number in place of the notes, so
 * nothing on it gives an answer away. `public/js/sound.js` plays the notes and draws the staves.
 * @param {Lesson} lesson
 * @param {Sound | Slides} shown
 */
function mediaNumber(lesson, shown) {
  return (lesson.media ?? []).findIndex(
    (entry) =>
      ("sound" in entry && entry.sound === shown) ||
      ("slides" in entry && entry.slides === shown),
  );
}

/**
 * The place of a staff. A screen reader hears its notes, or `label` when there is one: before an
 * answer the names would give it away.
 * @param {number | string} number
 * @param {string} [label]
 */
function staffView(number, label) {
  const named = label ? ` role="img" aria-label="${escape(label)}"` : "";
  return `<span class="staff" data-staff="${number}"${named}></span>`;
}

const UNNAMED = "Notes on a staff";

/** @param {Lesson} lesson @param {Sound} sound @param {string} label @param {boolean} [short]  Only the sign on the button */
function playButton(lesson, sound, label, short = false) {
  const words = short ? "" : `<span>${label}</span>`;
  return `<button type="button" class="play" data-sound="${mediaNumber(lesson, sound)}" aria-label="${label}">${icon(PLAY)}${words}</button>`;
}

/**
 * A button that plays notes, with their staff and a sentence. Before the answer to a Question whose
 * staff comes after it, there is only the button.
 * @param {Lesson} lesson
 * @param {Sound} sound
 * @param {boolean} [waits]  The learner has not answered yet
 */
export function soundView(lesson, sound, waits = false) {
  const { staff, say } = sound;
  const hidden = waits && staff === "after";
  const label = waits ? UNNAMED : undefined;
  const notes =
    staff && !hidden ? staffView(mediaNumber(lesson, sound), label) : "";
  const words = say && !hidden ? `<p data-part>${escape(say)}</p>` : "";
  return `<div class="sound">${notes}${playButton(lesson, sound, "Play the sound")}<p class="soundnote" role="status"></p>${words}</div>`;
}

/**
 * The picture of one slide: a drawing, or the place of a staff.
 * @param {Lesson} lesson
 * @param {Slides} slides
 * @param {number} index
 * @param {boolean} waits
 */
function pictureView(lesson, slides, index, waits) {
  if ("svg" in slides) return drawSlide(slides, index);
  const step = slides.steps[index];
  const label = "alt" in step ? step.alt : waits ? UNNAMED : undefined;
  return staffView(`${mediaNumber(lesson, slides)}.${index}`, label);
}

/**
 * One picture, or several with arrows and dots. Every slide is on the page, and `public/js/slides.js`
 * chooses the one that shows. The longest sentence keeps the box at one size, and a comment finds its
 * words on any slide.
 * @param {Lesson} lesson
 * @param {Slides} slides
 * @param {boolean} [waits]  The learner has not answered yet
 */
export function slidesView(lesson, slides, waits = false) {
  const { steps } = slides;
  const drawn = steps
    .map(
      (_, index) =>
        `<div class="picture${index ? " off" : ""}">${pictureView(lesson, slides, index, waits)}</div>`,
    )
    .join("");
  // Staves differ in height, so they stand on each other and the tallest one keeps the place.
  const pictures =
    "svg" in slides ? drawn : `<div class="staves">${drawn}</div>`;
  const says = steps
    .map(
      (step, index) =>
        `<p data-part${index ? ' class="off"' : ""}>${escape("say" in step ? step.say : "")}</p>`,
    )
    .join("");
  const spoken = steps.some((step) => "say" in step)
    ? `<div class="says">${says}</div>`
    : "";
  const picture = `${pictures}${spoken}`;
  if (steps.length === 1) return `<div class="slides">${picture}</div>`;
  const dots = steps
    .map((_, index) => `<i${index ? "" : ' class="on"'}></i>`)
    .join("");
  return `<div class="slides" role="group" aria-label="${steps.length} slides" tabindex="0" data-slides>${picture}<div class="slidesnav"><button type="button" class="turn" data-turn="-1" aria-label="Previous slide">${icon(
    BACK,
  )}</button><span class="dots" aria-hidden="true">${dots}</span><button type="button" class="turn" data-turn="1" aria-label="Next slide">${icon(
    CHEVRON,
  )}</button></div><p class="sr" role="status"></p></div>`;
}

/**
 * @param {Lesson} lesson
 * @param {Concept} concept
 * @param {Card} card
 * @param {ShellFlow} flow
 * @param {boolean} [corrected]  The learner read this Card in another wording
 */
export function cardView(lesson, concept, card, flow, corrected = false) {
  const notice =
    flow.screen === "corrective"
      ? '<div class="notice"><span><strong>Correcting card.</strong> Review this idea, then return to the question.</span></div>'
      : "";
  const position = `${escape(concept.title)} · Card ${
    flow.cardIndex + 1
  } of ${concept.cards.length}`;
  const mark = corrected
    ? '<button class="textbtn corrected" data-action="corrected">Corrected</button>'
    : "";
  return `${notice}<div class="cardbody" data-card="${escape(card.id)}"><div class="cardtop"><p class="eyebrow">${position}</p>${mark}</div><h2 data-part>${renderMarkup(card.heading)}</h2>${cardParts(
    lesson,
    cardFlow(lesson, card),
  )}</div>`;
}

/**
 * The correcting Card clamped to its first paragraph. The rest folds behind a disclosure, its Slides
 * with it, so the action row above it stays reachable without scrolling.
 * @param {Lesson} lesson
 * @param {Card} card
 */
export function clampedCardView(lesson, card) {
  const flow = cardFlow(lesson, card);
  const [first] = flow.filter((part) => "text" in part);
  const rest = flow.filter((part) => part !== first);
  const more = rest.length
    ? `<details class="more"><summary>Read the rest of this card</summary>${cardParts(
        lesson,
        rest,
      )}</details>`
    : "";
  return `<aside class="corrects" data-card="${escape(card.id)}" aria-label="Correcting card"><p class="eyebrow">Corrected by</p><h3 data-part>${renderMarkup(card.heading)}</h3>${cardParts(lesson, [first])}${more}</aside>`;
}

/**
 * An option that has a picture or a Sound, once it is answered, with the words that waited.
 * @param {Lesson} lesson
 * @param {Question} question
 * @param {import("./flow.js").Feedback} feedback
 */
function answeredOption(lesson, question, { about, idk }) {
  if (typeof about !== "string") return "";
  const media = optionMedia(lesson, question.conceptId, about);
  if (!media) return "";
  const label = idk ? "The answer" : "Your answer";
  const text = answerInWords(lesson, question, about);
  return `<div class="answered"><p class="eyebrow">${label}</p><p>${escape(text)}</p>${mediaView(lesson, media)}</div>`;
}

/** Where the comments on a Question go, under it. `public/js/comments.js` fills it. @param {Question} question */
function commentsOn(question) {
  return `<div class="about" data-question="${escape(question.id)}"></div>`;
}

/**
 * Verdict, option feedback with its Slides or Sound and, for a chosen distractor, the belief behind
 * it. A Sound of the Question whose staff waited for the answer comes back with it.
 * @param {Lesson} lesson
 * @param {Question | undefined} question
 * @param {import("./flow.js").Feedback} feedback
 */
export function feedbackView(lesson, question, feedback) {
  const className = feedback.correct ? "feedback good" : "feedback";
  const verdict = feedback.correct
    ? "Correct"
    : feedback.idk
      ? "Recorded"
      : "Not quite";
  const mark = feedback.correct ? icon(CHECK) : "";
  const belief = feedback.belief
    ? `<div class="belief">The belief behind that option: <b>${escape(
        feedback.belief,
      )}</b></div>`
    : "";
  const corrective = feedback.cardId
    ? '<button class="source" data-action="corrective">Review the correcting card</button>'
    : "";
  const waited = question
    ? questionMedia(lesson, question.id).filter(
        (one) => "sound" in one && one.sound.staff === "after",
      )
    : [];
  const about =
    question && feedback.about !== undefined
      ? feedbackMedia(lesson, question.id, feedback.about)
      : [];
  const shown =
    [...waited, ...about].map((one) => mediaView(lesson, one)).join("") +
    (question ? answeredOption(lesson, question, feedback) : "");
  return `<div class="${className}"><p class="verdict">${mark}${verdict}</p><p>${renderMarkup(feedback.text)}</p></div>${shown}${belief}${corrective}${question ? commentsOn(question) : ""}`;
}

/**
 * Small deterministic string hash (FNV-1a, 32-bit) so an option order can depend on the Question.
 * @param {string} value
 */
function hashString(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * The option display order for one MCQ. It depends on the attempt seed and the Question ID, so it
 * survives a reload of the same attempt yet differs between the Questions of one Concept.
 * @param {Concept} concept
 * @param {Question} question
 * @param {{ seed: number }} flow
 */
export function optionOrder(concept, question, flow) {
  return shuffled(
    concept.options,
    (flow.seed + hashString(String(question.id))) >>> 0,
  );
}

/**
 * One option. Its text often names the answer, so one with a picture or a Sound has a number until the
 * learner has answered. The play button stands beside it: hearing an option does not choose it.
 * @param {Lesson} lesson
 * @param {Concept} concept
 * @param {Concept["options"][number]} option
 * @param {number} index  Its place on the screen
 */
function optionView(lesson, concept, option, index) {
  /** @param {string} content */
  const button = (content) =>
    `<button class="opt" data-answer="${escape(option.id)}">${content}</button>`;
  const media = optionMedia(lesson, concept.id, option.id);
  if (!media) return button(escape(option.text));
  const name = `Option ${index + 1}`;
  /** @param {string | undefined} say */
  const words = (say) => (say ? `<span>${escape(say)}</span>` : "");
  if ("slides" in media) {
    const [step] = media.slides.steps;
    return button(
      `<span>${name}</span><span class="picture">${pictureView(lesson, media.slides, 0, true)}</span>${words("say" in step ? step.say : undefined)}`,
    );
  }
  const { sound } = media;
  const notes = sound.staff
    ? staffView(mediaNumber(lesson, sound), UNNAMED)
    : "";
  return `<div class="optrow">${playButton(lesson, sound, `Play option ${index + 1}`, true)}${button(
    `<span>${name}</span>${notes}${words(sound.say)}`,
  )}</div>`;
}

/**
 * The MCQ options, or the typed-answer form. The typed form submits on Enter as well as on the
 * Answer button: `bind` in controls.js turns the form's submit event into the `submit` action.
 * @param {Lesson} lesson
 * @param {Concept} concept
 * @param {Question} question
 * @param {ShellFlow} flow
 */
function answerForm(lesson, concept, question, flow) {
  if (question.type === "mcq") {
    const options = optionOrder(concept, question, flow);
    const buttons = options.map((option, index) =>
      optionView(lesson, concept, option, index),
    );
    return `<div class="opts">${buttons.join("")}</div>`;
  }
  const numeric = question.type === "numeric";
  const hint = !numeric
    ? "One word or a short phrase"
    : question.unit
      ? `Answer in ${escape(question.unit)}`
      : "Answer with a number";
  const kind = numeric ? numberField(lesson) : "";
  return `<form class="fieldwrap" data-submit="submit"><span class="hintline">${hint}</span><input class="field" id="answer"${kind} aria-label="Answer" autocomplete="off"><button class="go" type="submit">Answer</button></form>`;
}

/**
 * The browser reads the number, with a decimal comma where the device uses one, and asks again for
 * a word or nothing instead of letting it count as a wrong answer. The iPhone's number pad has no
 * minus sign, so a lesson with an answer below zero gets the larger keyboard for all its numbers:
 * on that one question alone it would give the sign away.
 * @param {Lesson} lesson
 */
function numberField(lesson) {
  const belowZero = lesson.questions.some(
    (question) => question.type === "numeric" && question.answer < 0,
  );
  const pad = belowZero ? "" : ' inputmode="decimal"';
  return ` type="number" step="any" required${pad}`;
}

/**
 * @param {Lesson} lesson
 * @param {Concept} concept
 * @param {Question} question
 * @param {ShellFlow} flow
 */
export function questionView(lesson, concept, question, flow) {
  const kind =
    flow.flowKind === "check"
      ? "Concept check"
      : flow.flowKind === "drill"
        ? drillKind(flow)
        : "Wrap-up";
  const from = `${kind} · ${escape(concept?.title || "Review")}`;
  return `<div class="prompt"><p class="from">${from}</p><p class="qhead">${escape(
    question.stem,
  )}</p></div>${questionMedia(lesson, question.id)
    .map((one) =>
      "sound" in one
        ? soundView(lesson, one.sound, true)
        : slidesView(lesson, one.slides, true),
    )
    .join(
      "",
    )}${answerForm(lesson, concept, question, flow)}${commentsOn(question)}`;
}

/**
 * "Every question · 4 of 12" while drilling.
 * @param {import("./drill-flow.js").DrillFlow} flow
 */
function drillKind(flow) {
  return `Every question · ${
    flow.total - flow.queue.length + 1
  } of ${flow.total}`;
}

/**
 * The drill summary: what happened to each Concept, and the reminder that drill never earns
 * Learned. No score and no percentage.
 * @param {ReturnType<typeof import("../../shared/learning/drill.js").reduceDrill>} outcomes
 */
export function drillSummaryView(outcomes) {
  const hero = `<div class="lessonhero"><p class="eyebrow">Every question</p><h1>Every question seen</h1><p>You went through every question in every pool, reserved ones included. Drill does not earn Learned. That comes from the Wrap-up in a normal run.</p></div>`;
  const lines = outcomes.map(
    (outcome) =>
      `<div class="line"><span>${escape(outcome.title)}</span><b>${describeOutcome(
        outcome,
      )}</b></div>`,
  );
  return `${hero}<div class="summary drill">${lines.join("")}</div>`;
}

/** @param {Lesson} lesson */
export function summaryView(lesson) {
  const count = lesson.concepts.length;
  const hero = `<div class="lessonhero"><span class="seal" aria-hidden="true">${icon(
    CHECK,
  )}</span><h1>Learned</h1><p>You completed every concept and its Wrap-up question.</p></div>`;
  const concepts = lesson.concepts.map(
    (concept) =>
      `<li><span class="dial learned" aria-hidden="true">${icon(
        CHECK,
      )}</span><span>${escape(concept.title)}</span></li>`,
  );
  const summary = `<section class="summary facts"><div class="line"><span>Concepts learned</span><b>${count} of ${count}</b></div><ol class="concepts">${concepts.join(
    "",
  )}</ol></section>`;
  return hero + summary;
}

/**
 * The replaceable region of the learning shell.
 * @param {Lesson} lesson
 * @param {ShellFlow} flow
 * @param {Concept} concept
 * @param {Card | Question | undefined} item
 * @param {boolean} [corrected]  The Card reads otherwise than when the learner read it
 */
export function regionView(lesson, flow, concept, item, corrected) {
  if (flow.screen === "summary") return summaryView(lesson);
  if (flow.screen === "card" || flow.screen === "corrective") {
    if (!item || !("heading" in item)) {
      throw new Error(`The ${flow.screen} screen has no Card to show`);
    }
    return cardView(lesson, concept, item, flow, corrected);
  }
  if (flow.feedback) {
    const answered = item && "stem" in item ? item : undefined;
    return feedbackView(lesson, answered, flow.feedback);
  }
  if (!item || !("stem" in item)) {
    throw new Error("The question screen has no Question to show");
  }
  return questionView(lesson, concept, item, flow);
}

/**
 * The clamped correcting Card shown under the action row after a wrong or unknown answer.
 * @param {Lesson} lesson
 * @param {ShellFlow} flow
 */
export function afterFooterView(lesson, flow) {
  if (flow.screen !== "question" || !flow.feedback?.cardId) return "";
  const card = findCard(lesson, flow.feedback.cardId);
  return card ? clampedCardView(lesson, card) : "";
}

/**
 * The mobile action row under the region.
 * @param {ShellFlow} flow
 */
export function footerView(flow) {
  const back = backButton("back", "Back");
  if (flow.screen === "summary" && flow.flowKind === "drill") {
    return `<div class="actions">${actionButton(
      "Back to overview",
      "overview",
    )}</div>`;
  }
  if (flow.screen === "summary") {
    return `<div class="actions">${actionButton(
      "Back to shelf",
      "shelf",
    )}</div>`;
  }
  if (flow.screen === "card") {
    return `<div class="actions">${back}${actionButton(
      "Continue",
      "continue",
    )}</div>`;
  }
  if (flow.screen === "corrective") {
    return `<div class="actions">${back}${actionButton(
      "Return to questions",
      "return",
    )}</div>`;
  }
  if (flow.feedback) {
    const retry =
      !flow.feedback.correct &&
      !flow.feedback.idk &&
      flow.flowKind === "check" &&
      flow.queue.length > 1;
    const label = retry ? "Try another from this concept" : "Continue";
    return `<div class="actions">${back}${actionButton(
      label,
      "advance",
    )}</div>`;
  }
  return `<div class="actions">${back}<button class="idk" data-action="idk">I don't know</button></div>`;
}

/** Fill shown once a Concept is opened but not yet read through. Enough to read as started. */
const STARTED_FILL = 40;

/**
 * @param {Concept} concept
 * @param {Progress} progress
 */
function conceptFill(concept, progress) {
  // A Concept always has at least two Cards.
  const lastCard = concept.cards[concept.cards.length - 1];
  if (
    progress.learnedConcepts.has(concept.id) ||
    progress.cardsSeen.has(lastCard.id)
  )
    return 100;
  if (progress.cardsSeen.has(concept.cards[0].id)) return STARTED_FILL;
  return 0;
}

/** @param {import("./flow.js").Flow} flow */
function wrapUpFill(flow) {
  const total = flow.wrapTotal || 1;
  const answered = total - flow.queue.length + (flow.feedback?.correct ? 1 : 0);
  return Math.min(100, Math.round(100 * (answered / total)));
}

/**
 * One rail segment. The segment, not the rail, carries the role: a bare `<i>` under an
 * `aria-label`led `<div>` announced nothing at all, and the Concept title the schema calls
 * "shown on the rail" was never exposed. The `<i>`/`<b>` tags stay so the stylesheet and the
 * audit selectors keep working; the progressbar role is what assistive tech reads.
 * @param {number} fill percentage, 0-100
 * @param {string} label what this segment measures
 */
function railSegment(fill, label) {
  return (
    `<i role="progressbar" aria-label="${escape(
      label,
    )}" aria-valuemin="0" aria-valuemax="100"` +
    ` aria-valuenow="${fill}" aria-valuetext="${fill}% complete"><b style="width:${fill}%"></b></i>`
  );
}

/**
 * Segmented rail for a drill run: one segment per Concept, filled by how many of its Questions
 * this run has answered. Learning progress is not shown, because drill does not change it.
 * @param {Lesson} lesson
 * @param {ReturnType<typeof import("../../shared/learning/drill.js").reduceDrill>} outcomes
 */
export function drillRailView(lesson, outcomes) {
  const segments = lesson.concepts.map((concept) => {
    const outcome = outcomes.find((candidate) => candidate.id === concept.id);
    const fill =
      outcome && outcome.questions
        ? Math.round(100 * (outcome.asked / outcome.questions))
        : 0;
    return railSegment(fill, concept.title);
  });
  return `<div class="rail" role="group" aria-label="Drill progress">${segments.join(
    "",
  )}</div>`;
}

/**
 * Segmented Concept rail, with one extra segment during the Wrap-up.
 * @param {Lesson} lesson
 * @param {import("./flow.js").Flow | null} flow
 * @param {Progress} progress
 */
export function railView(lesson, flow, progress) {
  const segments = lesson.concepts.map((concept) =>
    railSegment(conceptFill(concept, progress), concept.title),
  );
  const wrapUp =
    flow?.flowKind === "wrap_up"
      ? railSegment(wrapUpFill(flow), "Wrap-up")
      : "";
  return `<div class="rail" role="group" aria-label="Concept progress">${segments.join(
    "",
  )}${wrapUp}</div>`;
}
