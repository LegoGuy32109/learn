// @ts-check
// A comment's thread as the learner sees it: what the server has, with what this device still has to
// send. Each thing the learner does in a thread is one step, kept with the comment until it is sent.
import { field } from "../../shared/json.js";

/** @typedef {import("../../shared/api/v1.d.ts").ThreadMessage} ThreadMessage */
/** @typedef {import("./place.js").Comment} Comment */
/** @typedef {import("./store.js").CommentRecord} CommentRecord */

/**
 * `key` names the step, so a finished request takes away exactly that one. `problem` is why the server
 * refused it; it is not sent again as it is.
 * @typedef {{ key: string, problem?: string } & (
 *   | { kind: "reply", replyId: string, body: string, writtenAt: number }
 *   | { kind: "edit", replyId: string, body: string }
 *   | { kind: "remove", replyId: string }
 *   | { kind: "settled", settled: boolean, at: number }
 *   | { kind: "read", at: number }
 * )} Step
 */
/** @typedef {Comment & Required<Pick<Comment, "replies" | "settledAt" | "settledBy" | "readAt">>} Thread */

/** A comment that was stored before threads has none of their fields. @param {Comment} comment @returns {Thread} */
function whole(comment) {
  return {
    ...comment,
    replies: comment.replies ?? [],
    settledAt: comment.settledAt ?? null,
    settledBy: comment.settledBy ?? null,
    readAt: comment.readAt ?? null,
  };
}

/** The thread after one step. @param {Comment} comment @param {Step} step @returns {Thread} */
export function after(comment, step) {
  const thread = whole(comment);
  switch (step.kind) {
    case "reply": {
      if (thread.replies.some(({ id }) => id === step.replyId)) return thread;
      /** @type {ThreadMessage} */
      const reply = {
        id: step.replyId,
        from: "learner",
        agent: null,
        label: null,
        body: step.body,
        writtenAt: step.writtenAt,
        changedAt: step.writtenAt,
      };
      return {
        ...thread,
        replies: [...thread.replies, reply],
        settledAt: null,
        settledBy: null,
      };
    }
    case "edit":
      return {
        ...thread,
        replies: thread.replies.map((reply) =>
          reply.id === step.replyId ? { ...reply, body: step.body } : reply,
        ),
      };
    case "remove":
      return {
        ...thread,
        replies: thread.replies.filter(({ id }) => id !== step.replyId),
      };
    case "settled":
      if ((thread.settledAt !== null) === step.settled) return thread;
      return {
        ...thread,
        settledAt: step.settled ? step.at : null,
        settledBy: null,
      };
    case "read":
      return { ...thread, readAt: Math.max(thread.readAt ?? 0, step.at) };
  }
}

/** @param {Pick<CommentRecord, "comment" | "steps">} record @returns {Thread} */
export function threadOf({ comment, steps = [] }) {
  return steps.reduce(after, whole(comment));
}

/**
 * The steps still to send once this one is added. A later one of the same kind replaces the earlier.
 * @param {Step[]} steps
 * @param {Step} step
 * @returns {Step[]}
 */
export function withStep(steps, step) {
  if (step.kind === "edit" || step.kind === "remove") {
    const refused = steps.find(
      (one) =>
        one.kind === "reply" && one.replyId === step.replyId && one.problem,
    );
    // The server never took this reply, so there is nothing there to change.
    if (refused?.kind === "reply") {
      const rest = steps.filter((one) => one !== refused);
      return step.kind === "remove"
        ? rest
        : [
            ...rest,
            { ...refused, key: step.key, body: step.body, problem: "" },
          ];
    }
  }
  /** @param {Step} one */
  const replaced = (one) => {
    switch (step.kind) {
      case "edit":
      case "remove":
        return one.kind === "edit" && one.replyId === step.replyId;
      case "settled":
      case "read":
        return one.kind === step.kind;
      case "reply":
        return false;
    }
  };
  return [...steps.filter((one) => !replaced(one)), step];
}

/** Agents' replies that the learner has not seen. @param {Thread} thread */
export function unread({ replies, readAt }) {
  return replies.filter(
    ({ from, writtenAt }) => from === "agent" && writtenAt > (readAt ?? 0),
  );
}

/** @param {unknown} value @returns {value is Step[]} */
export function areSteps(value) {
  return (
    Array.isArray(value) &&
    value.every(
      (step) =>
        typeof field(step, "key") === "string" &&
        typeof field(step, "kind") === "string",
    )
  );
}
