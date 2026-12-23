// @ts-check
/** @typedef {import("./app.js").Nav} Nav */
/** @typedef {import("../../src/shared/learning/progress.js").Progress} Progress */
// Lesson overview surface: title, assumed knowledge, every Concept with how far it got, and the Start
// or Resume action. The learner can also put the lesson away here. When the server has a newer revision than the one the learner has progress on, the overview
// says so and offers two actions: continue this revision, or discard progress and start the new one.
// Discarding always asks for confirmation first.
import {
  actionButton,
  backButton,
  bind,
  CHECK,
  escape,
  icon,
  stateName,
} from "../../src/client/ui/controls.js";
import { comments } from "./comments.js";
import { move } from "./shelf.js";
import { openTags, tagText } from "./tags.js";
import { startLearning } from "./learn.js";
import { startDrilling } from "./drill.js";

/**
 * @param {HTMLElement} root
 * @param {import("../../src/client/learning/session.js").Session} session
 * @param {Progress} progress
 * @param {Nav} nav
 */
export function renderOverview(root, session, progress, nav) {
  const lesson = session.lesson;
  const label = progress.state === "not_started" ? "Start lesson" : "Resume";
  const outdated = nav.entry?.outdated === true;
  const intro = `<div class="intro"><h1>${escape(lesson.title)}</h1><p class="assumes">${escape(
    lesson.assumedKnowledge,
  )}</p>${tagLine(nav)}</div>`;
  const marks = `<span class="marks"><span class="state ${progress.state}">${stateName(
    progress,
  )}</span>${
    outdated ? '<span class="status outdated">Outdated</span>' : ""
  }</span>`;
  const facts = `<section class="facts" aria-label="Concepts"><div class="factshead"><strong>${lesson.concepts.length} concepts</strong>${marks}</div>${conceptList(
    lesson,
    progress,
  )}</section>`;
  const notice = nav.notice
    ? `<p class="notice bad" role="alert">${escape(nav.notice)}</p>`
    : "";
  const drillLabel = session.savedDrillCheckpoint
    ? "Resume every question"
    : "Every question";
  const drillNote = `<p class="drillnote">Already read the cards? Skip straight to every question, including the ones the Wrap-up holds back. Drill does not earn Learned.</p>`;
  const actions = outdated
    ? revisionChoice(nav, label, drillLabel)
    : `${drillNote}<div class="actions">${actionButton(label, "start")}${actionButton(
        drillLabel,
        "drill",
        true,
      )}</div>`;
  root.innerHTML = `<section class="page overview"><div class="topbar">${backButton(
    "shelf",
    "Back to shelf",
  )}${archiveButton(nav)}</div>${intro}${facts}${threads(lesson)}${notice}${actions}</section>`;
  bind(
    root,
    (action) => handle(action, session, nav),
    () => {},
  );
}

/**
 * Every Concept in order, with a dial that repeats the words a screen reader hears.
 * @param {import("../../src/shared/lessons/types.d.ts").Lesson} lesson
 * @param {Progress} progress
 */
function conceptList(lesson, progress) {
  const items = lesson.concepts.map((concept) => {
    const state = progress.conceptStates.find(({ id }) => id === concept.id);
    const started = concept.cards.some((card) =>
      progress.cardsSeen.has(card.id),
    );
    const [kind, label] = state?.learned
      ? ["learned", "Learned"]
      : state?.seen
        ? ["read", "Read"]
        : started
          ? ["part", "Started"]
          : ["", ""];
    const mark = kind === "learned" ? icon(CHECK) : "";
    const words = label ? `<span class="how">${label}</span>` : "";
    return `<li><span class="dial ${kind}" style="--part:${
      kind === "read" ? 1 : 0.5
    }" aria-hidden="true">${mark}</span><span>${escape(
      concept.title,
    )}</span>${words}</li>`;
  });
  return `<ol class="concepts">${items.join("")}</ol>`;
}

/** The comments with new replies, and those whose Card is gone. @param {import("../../src/shared/lessons/types.d.ts").Lesson} lesson */
function threads(lesson) {
  const listed = comments.listed(lesson);
  if (!listed.length) return "";
  const rows = listed.map(
    ({ id, body, fresh, gone }) =>
      `<li><button class="thread" data-action="thread:${escape(id)}"><span class="what">${escape(
        body,
      )}</span>${fresh || (gone ? '<span class="how">About a card that is gone</span>' : "")}</button></li>`,
  );
  return `<section class="facts" aria-label="Comments"><div class="factshead"><strong>Comments</strong></div><ul class="threads">${rows.join(
    "",
  )}</ul></section>`;
}

/** The lesson's tags, and the way to change them while the server can take it. @param {Nav} nav */
function tagLine(nav) {
  if (!nav.entry) return "";
  const { tags } = nav.entry;
  const edit =
    nav.remoteStatus === "ok"
      ? `<button class="textbtn" data-action="tags">${tags.length ? "Edit tags" : "Add tags"}</button>`
      : "";
  if (!tags.length && !edit) return "";
  return `<div class="lessontags">${tags
    .map((tag) => `<span class="ltag">${tagText(tag)}</span>`)
    .join("")}${edit}</div>`;
}

/** Put this lesson away, or bring it back. Only when the server can take it. @param {Nav} nav */
function archiveButton(nav) {
  if (!nav.entry || nav.remoteStatus !== "ok") return "";
  return nav.entry.archived
    ? '<button class="textbtn" data-action="restore">Restore</button>'
    : '<button class="textbtn" data-action="archive">Archive</button>';
}

/**
 * The two actions for an outdated revision, or the confirmation step once Discard was chosen.
 * Drill stays available on the old revision; it never touches progress.
 * @param {Nav} nav
 * @param {string} continueLabel
 * @param {string} drillLabel
 */
function revisionChoice(nav, continueLabel, drillLabel) {
  if (nav.confirmingDiscard) {
    const warning =
      '<div class="notice" id="discard-confirm"><strong>Discard your progress on this revision?</strong> Seen and Learned here are left behind, and the new revision starts from Not started. This cannot be undone.</div>';
    const actions = `<div class="actions stack">${actionButton(
      "Discard and start the new revision",
      "confirm-discard",
    )}${actionButton("Keep my progress", "keep", true)}</div>`;
    return `${warning}${actions}`;
  }
  const note =
    '<div class="notice" id="outdated-notice"><strong>A newer revision of this lesson exists.</strong> Your progress belongs to this revision and does not carry over. Continue here, or discard it and start the new revision.</div>';
  const actions = `<div class="actions stack">${actionButton(
    `${continueLabel} this revision`,
    "start",
  )}${actionButton(drillLabel, "drill", true)}${actionButton(
    "Discard progress and start the new revision",
    "discard",
    true,
  )}</div>`;
  return `${note}${actions}`;
}

/**
 * @param {string} action
 * @param {import("../../src/client/learning/session.js").Session} session
 * @param {Nav} nav
 */
async function handle(action, session, nav) {
  if (action.startsWith("thread:")) {
    return comments.open([action.slice("thread:".length)]);
  }
  if (action === "archive" && nav.entry) {
    const { lessonId } = nav.entry;
    await nav.show("shelf", "/");
    return move([lessonId], true, nav);
  }
  if (action === "tags" && nav.entry) {
    return openTags([nav.entry.lessonId], nav);
  }
  if (action === "restore" && nav.entry) {
    return move([nav.entry.lessonId], false, nav, false);
  }
  if (action === "shelf") {
    session.flow = null;
    nav.confirmingDiscard = false;
    return nav.show("shelf", "/");
  }
  if (action === "start") return startLearning(session, nav);
  if (action === "drill") return startDrilling(session, nav);
  if (action === "discard") {
    nav.confirmingDiscard = true;
    return nav.refresh();
  }
  if (action === "keep") {
    nav.confirmingDiscard = false;
    return nav.refresh();
  }
  if (action === "confirm-discard") return nav.discardAndStart();
}
