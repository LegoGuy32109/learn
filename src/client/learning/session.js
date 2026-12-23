// @ts-check
/** @typedef {import("../../shared/lessons/types.js").Lesson} Lesson */
// Learner session: holds the loaded evidence for one Lesson and appends new evidence through the
// storage repository. The learner is on one Lesson Revision; events of its earlier revisions count as
// the rule for corrections says. Progress and checkpoints are projections rebuilt by shared reducers.
// Drill evidence is a separate stream with its own checkpoint; it never feeds the progress reducer,
// and stays with the revision it was made on.
// Evidence is read and written under one progress epoch: a discard advances the epoch, and evidence
// from an older epoch is never part of this session.
// Every learning and navigation event this device creates enters the outbox in the same transaction
// as its store, so it is queued for upload before the UI can update; `onEvidence` then lets the sync
// client know. Drill evidence stays on the device. The resume checkpoint is the one that depends on
// the most learning evidence, so a stale checkpoint from another device never moves this one back.
import { localRepository } from "../storage/repository.js";
import { isCheckpoint, isDrillCheckpoint } from "../storage/records.js";
import { carry, cardWording } from "../../shared/learning/corrections.js";
import { reduceProgress } from "../../shared/learning/progress.js";
import { selectCheckpointEvent } from "../../shared/learning/sync.js";
import { movedFlow, resumedFlow } from "./moved.js";
import {
  DRILL_CHECKPOINTED,
  reduceDrillCheckpoint,
} from "../../shared/learning/drill.js";

function now() {
  return new Date().toISOString();
}

/**
 * Only evidence for this revision under this epoch counts. Events written before epochs existed
 * carry none and belong to epoch 0.
 * @template {{ lessonRevisionId?: unknown, epoch?: unknown }} E
 * @param {E[]} events
 * @param {string} revisionId
 * @param {number} epoch
 * @returns {E[]}
 */
export function evidenceFor(events, revisionId, epoch) {
  return events.filter(
    (event) =>
      event.lessonRevisionId === revisionId && (event.epoch ?? 0) === epoch,
  );
}

/**
 * The events of any of these revisions under this epoch.
 * @template {{ lessonRevisionId?: unknown, epoch?: unknown }} E
 * @param {E[]} events
 * @param {ReadonlyMap<string, unknown>} revisions
 * @param {number} epoch
 * @returns {E[]}
 */
export function evidenceOf(events, revisions, epoch) {
  return events.filter(
    (event) =>
      revisions.has(String(event.lessonRevisionId)) &&
      (event.epoch ?? 0) === epoch,
  );
}

/**
 * An event as this session records it: the envelope every stream shares, plus the fields its type
 * carries. The shared reducers narrow by `type` before they read those fields.
 * @typedef {{ id: string, type: string, lessonRevisionId: string, epoch: number, occurredAt: string } & Record<string, unknown>} RecordedEvent
 */

/** @typedef {import("./flow.js").Flow & { learningEventFrontier: string[] }} Checkpoint */
/** @typedef {import("./drill-flow.js").DrillFlow & { drillEventFrontier: string[] }} DrillCheckpoint */

/**
 * @typedef {object} Session
 * @property {Lesson} lesson  The revision the learner is on
 * @property {import("../storage/repository.js").Origin | null} origin  Who sent that revision, when this device knows
 * @property {RecordedEvent[]} learningEvents  Of every revision this device has
 * @property {() => import("../../shared/learning/corrections.js").Carried<RecordedEvent>} carried  What they mean for `lesson`
 * @property {() => import("./flow.js").Standing} standing
 * @property {(cardId: string) => Lesson | null} readIn  The revision whose wording of a corrected Card the learner read last, or null when it is not corrected
 * @property {(attempt: import("./flow.js").Attempt) => import("./flow.js").Flow | null} resume  Where the learner goes on, or null at the start
 * @property {(revisions: Lesson[]) => void} know  Other revisions of the Lesson that this device has now
 * @property {import("./flow.js").Flow | null} flow
 * @property {Checkpoint | null} savedCheckpoint
 * @property {RecordedEvent[]} drillEvents
 * @property {import("./drill-flow.js").DrillFlow | null} drillFlow
 * @property {DrillCheckpoint | null} savedDrillCheckpoint
 * @property {"shelf"|"overview"|"learn"|"drill"} surface
 * @property {() => Promise<void>} load
 * @property {(type: string, data?: Record<string, unknown>) => Promise<void>} recordEvent
 * @property {() => Promise<void>} saveCheckpoint
 * @property {() => Promise<import("../../shared/learning/progress.js").Progress>} rebuildProgress
 * @property {(type: string, predicate?: (event: RecordedEvent) => boolean) => boolean} hasEvent
 * @property {(type: string, data?: Record<string, unknown>) => Promise<void>} recordDrillEvent
 * @property {() => Promise<void>} saveDrillCheckpoint
 * @property {() => Promise<void>} endDrill
 * @property {() => Promise<boolean>} reload  Re-read evidence after a merge; true when the resume checkpoint changed
 */

/**
 * The open learning flow. The learning surface renders, and its actions run, only while one is open.
 * @param {Session} session
 * @returns {import("./flow.js").Flow}
 */
export function openFlow(session) {
  if (!session.flow) throw new Error("No learning flow is open");
  return session.flow;
}

/**
 * The open drill run. The drill surface renders, and its actions run, only while one is open.
 * @param {Session} session
 * @returns {import("./drill-flow.js").DrillFlow}
 */
export function openDrillFlow(session) {
  if (!session.drillFlow) throw new Error("No drill run is open");
  return session.drillFlow;
}

/**
 * @param {Lesson} lesson
 * @param {number} epoch
 * @param {string} type
 * @param {Record<string, unknown>} data
 */
function event(lesson, epoch, type, data) {
  return {
    id: crypto.randomUUID(),
    type,
    lessonRevisionId: lesson.revisionId,
    epoch,
    occurredAt: now(),
    ...data,
  };
}

/**
 * @param {Lesson} lesson
 * @param {{ epoch: number }} [stream]  The Lesson's progress stream; new evidence is written under its epoch.
 * @param {{ onEvidence?: () => void }} [hooks]  `onEvidence` runs after each learning or navigation event is stored and queued.
 * @param {import("../storage/repository.js").CachedRevision[]} [known]  The revisions of the Lesson on this device
 * @returns {Session}
 */
export function createSession(
  lesson,
  stream = { epoch: 0 },
  hooks = {},
  known = [],
) {
  const EPOCH = stream.epoch;
  const revisions = new Map(
    [...known.map((cached) => cached.lesson), lesson].map((one) => [
      one.revisionId,
      one,
    ]),
  );
  const onEvidence = hooks.onEvidence ?? (() => {});
  /**
   * The canonical resume position from this device's navigation evidence, or null. A checkpoint an
   * older build wrote in a shape this one cannot resume is no position: the lesson starts again
   * from its first Card, and Seen and Learned, which come from the learning events, are kept.
   * @returns {Promise<Checkpoint | null>}
   */
  async function rebuildCheckpoint() {
    const navigation = evidenceOf(
      await localRepository.events("navigation_events"),
      revisions,
      EPOCH,
    );
    const selected = selectCheckpointEvent(navigation, session.learningEvents);
    const checkpoint = selected?.checkpoint;
    if (!selected || !isCheckpoint(checkpoint)) return null;
    const from = revisions.get(selected.lessonRevisionId);
    if (!from || from === lesson) return checkpoint;
    // From the event's ID, so every device starts the same Check again.
    const attempt = {
      seed: Number.parseInt(selected.id.slice(0, 7), 16) || 0,
      attemptId: selected.id,
    };
    return {
      ...movedFlow(
        from,
        lesson,
        checkpoint,
        session.standing(),
        session.learningEvents,
        attempt,
      ),
      learningEventFrontier: checkpoint.learningEventFrontier,
    };
  }
  const progressKey = `progress:${lesson.revisionId}:${EPOCH}`;
  const checkpointKey = `checkpoint:${lesson.revisionId}:${EPOCH}`;
  const drillCheckpointKey = `drill_checkpoint:${lesson.revisionId}:${EPOCH}`;
  /** @type {Session} */
  const session = {
    lesson,
    origin:
      known.find((cached) => cached.lesson.revisionId === lesson.revisionId)
        ?.origin ?? null,
    learningEvents: [],
    flow: null,
    savedCheckpoint: null,
    drillEvents: [],
    drillFlow: null,
    savedDrillCheckpoint: null,
    surface: "shelf",

    carried: () => carry(lesson, revisions, session.learningEvents),

    standing() {
      const { events, redo } = session.carried();
      return { ...reduceProgress(lesson, events), redo };
    },

    readIn(cardId) {
      if (!session.carried().corrected.includes(cardId)) return null;
      const read = session.learningEvents
        .filter((event) => event.type === "card_seen")
        .filter((event) => event.cardId === cardId)
        .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
        .map((event) => revisions.get(event.lessonRevisionId))
        .filter((one) => one && cardWording(one, cardId) !== null);
      return read.at(-1) ?? null;
    },

    resume(attempt) {
      const saved = session.savedCheckpoint;
      return saved && resumedFlow(lesson, saved, session.standing(), attempt);
    },

    know(more) {
      for (const one of more) {
        if (!revisions.has(one.revisionId)) revisions.set(one.revisionId, one);
      }
    },

    async load() {
      await localRepository.seed(lesson);
      session.learningEvents = evidenceOf(
        await localRepository.events("learning_events"),
        revisions,
        EPOCH,
      );
      session.drillEvents = evidenceFor(
        await localRepository.events("drill_events"),
        lesson.revisionId,
        EPOCH,
      );
      const storedCheckpoint = await localRepository.projection(checkpointKey);
      session.savedCheckpoint = isCheckpoint(storedCheckpoint)
        ? storedCheckpoint
        : null;
      if (!session.savedCheckpoint) {
        session.savedCheckpoint = await rebuildCheckpoint();
        if (session.savedCheckpoint) {
          await localRepository.projection(
            checkpointKey,
            session.savedCheckpoint,
          );
        }
      }
      const storedDrill = await localRepository.projection(drillCheckpointKey);
      session.savedDrillCheckpoint = isDrillCheckpoint(storedDrill)
        ? storedDrill
        : null;
      if (!session.savedDrillCheckpoint) {
        const replayed = reduceDrillCheckpoint(session.drillEvents);
        session.savedDrillCheckpoint = isDrillCheckpoint(replayed)
          ? replayed
          : null;
        if (session.savedDrillCheckpoint) {
          await localRepository.projection(
            drillCheckpointKey,
            session.savedDrillCheckpoint,
          );
        }
      }
    },

    async recordEvent(type, data = {}) {
      const recorded = event(lesson, EPOCH, type, data);
      session.learningEvents.push(recorded);
      await localRepository.appendOutgoing("learning_events", recorded);
      await session.rebuildProgress();
      onEvidence();
    },

    async saveCheckpoint() {
      if (!session.flow) return;
      const checkpoint = {
        ...structuredClone(session.flow),
        learningEventFrontier: session.learningEvents.map((event) => event.id),
      };
      session.savedCheckpoint = checkpoint;
      await localRepository.appendOutgoing(
        "navigation_events",
        event(lesson, EPOCH, "navigation_checkpointed", { checkpoint }),
      );
      await localRepository.projection(checkpointKey, checkpoint);
      onEvidence();
    },

    /**
     * Another device's events were merged into this device's stores. Re-read the evidence, replay the
     * shared reducers and store the projections again. The live flow is untouched.
     */
    async reload() {
      const before = JSON.stringify(session.savedCheckpoint ?? null);
      session.learningEvents = evidenceOf(
        await localRepository.events("learning_events"),
        revisions,
        EPOCH,
      );
      session.savedCheckpoint = await rebuildCheckpoint();
      await localRepository.projection(checkpointKey, session.savedCheckpoint);
      await session.rebuildProgress();
      return JSON.stringify(session.savedCheckpoint ?? null) !== before;
    },

    async recordDrillEvent(type, data = {}) {
      const recorded = event(lesson, EPOCH, type, data);
      session.drillEvents.push(recorded);
      await localRepository.append("drill_events", recorded);
    },

    async saveDrillCheckpoint() {
      if (!session.drillFlow) return;
      const checkpoint = {
        ...structuredClone(session.drillFlow),
        drillEventFrontier: session.drillEvents.map(
          (candidate) => candidate.id,
        ),
      };
      session.savedDrillCheckpoint = checkpoint;
      await session.recordDrillEvent(DRILL_CHECKPOINTED, { checkpoint });
      await localRepository.projection(drillCheckpointKey, checkpoint);
    },

    /** Close the drill run: a null checkpoint means there is nothing to resume. */
    async endDrill() {
      session.drillFlow = null;
      session.savedDrillCheckpoint = null;
      await session.recordDrillEvent(DRILL_CHECKPOINTED, { checkpoint: null });
      await localRepository.projection(drillCheckpointKey, null);
    },

    async rebuildProgress() {
      const progress = reduceProgress(lesson, session.carried().events);
      await localRepository.projection(progressKey, progress);
      return progress;
    },

    hasEvent(type, predicate = () => true) {
      return session.learningEvents.some(
        (event) => event.type === type && predicate(event),
      );
    },
  };
  return session;
}
