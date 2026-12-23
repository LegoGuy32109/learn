// What an agent reads first, and where the learner manages the labels their agents use. Labels are
// made and turned off only from the learner's own browser: a label can never make another one.
import type {
  AgentChangeReply,
  AgentChangesReply,
  AgentLabelReply,
  AgentLabelsReply,
  CommentReply,
  NoteChangeReply,
  ThreadChangeReply,
  UndoReply,
} from "../../shared/api/v1.d.ts";
import {
  agentPrompt,
  MAX_LABEL_NAME,
  MAX_LABELS,
} from "../../shared/agents/label.js";
import { field } from "../../shared/json.js";
import { learner, presentedLabel } from "../agents/access.ts";
import { newPhrase } from "../agents/phrase.ts";
import { undoChanges } from "../agents/undo.ts";
import { guide } from "../api-docs/guide.ts";
import type { Dependencies } from "../dependencies.ts";
import { json, jsonBody, problem } from "../http.ts";
import {
  isNoteChange,
  type Label,
  type LessonAction,
  type LoggedChange,
  type NoteAction,
  type ThreadAction,
} from "../repositories/agents.ts";
import type { Wording } from "../repositories/notes.ts";
import { type Route, route } from "./route.ts";

/** A label's name as the learner typed it, or null when it cannot be one. */
function labelName(body: unknown): string | null {
  const name = field(body, "name");
  if (typeof name !== "string") return null;
  const trimmed = name.replaceAll(/\s+/g, " ").trim();
  return trimmed && trimmed.length <= MAX_LABEL_NAME ? trimmed : null;
}

/** A time in milliseconds; none is the beginning. Null when it is not one. */
function moment(value: unknown): number | null {
  const time = Number(value ?? 0);
  return Number.isSafeInteger(time) && time >= 0 && value !== "" ? time : null;
}

function invalidSince(): Response {
  return problem(
    422,
    "Invalid time",
    "Send since as a time in milliseconds, or leave it out for every change.",
  );
}

/** The log as the learner reads it: one entry for each lesson, the last changed first. */
function byLesson(
  changes: LoggedChange[],
  titles: Map<string, string>,
): AgentChangeReply[] {
  return summed<LessonAction>(changes, "lessonId").map(([lessonId, entry]) => ({
    lessonId,
    title: titles.get(lessonId) ?? null,
    ...entry,
  }));
}

/** The same for comments. */
function byThread(
  changes: LoggedChange[],
  comments: CommentReply[],
): ThreadChangeReply[] {
  const known = new Map(comments.map((comment) => [comment.id, comment]));
  return summed<ThreadAction>(changes, "subjectId").flatMap(
    ([commentId, entry]) => {
      const comment = known.get(commentId);
      return comment
        ? { commentId, body: comment.body, place: comment.place, ...entry }
        : [];
    },
  );
}

/** The same for notes, each in its newest wording. */
function byNote(changes: LoggedChange[], wordings: Wording[]) {
  const bodies = new Map(wordings.map(({ id, body }) => [id, body]));
  return summed<NoteAction>(changes, "subjectId").flatMap(
    ([noteId, entry]): NoteChangeReply | [] => {
      const body = bodies.get(noteId);
      return body === undefined ? [] : { noteId, body, ...entry };
    },
  );
}

/** Who did what to each lesson, comment or note, the last changed first. */
function summed<Action>(
  changes: LoggedChange[],
  about: "lessonId" | "subjectId",
) {
  const entries = new Map<
    string,
    { agents: string[]; actions: Action[]; lastChangedAt: number }
  >();
  for (const change of changes) {
    const { agent, changedAt } = change;
    const id = change[about];
    if (!id) continue;
    const entry = entries.get(id) ?? {
      agents: [],
      actions: [],
      lastChangedAt: changedAt,
    };
    const action = change.action as Action;
    if (!entry.agents.includes(agent)) entry.agents.push(agent);
    if (!entry.actions.includes(action)) entry.actions.push(action);
    entry.lastChangedAt = Math.max(entry.lastChangedAt, changedAt);
    entries.set(id, entry);
  }
  return [...entries].sort(([, a], [, b]) => b.lastChangedAt - a.lastChangedAt);
}

const NO_LABEL = "No such label works on this account.";

export function agentRoutes(dependencies: Dependencies): Route[] {
  const { agents } = dependencies;
  const reply = (request: Request, label: Label): AgentLabelReply => ({
    ...label,
    prompt: agentPrompt(new URL(request.url).origin, label.phrase),
  });
  const privately = { "cache-control": "private, no-store" };

  return [
    route("GET", "/api/v1/guide", async (request) => {
      const label = await presentedLabel(request, dependencies);
      const note =
        label && typeof label === "object"
          ? { account: label.displayName }
          : label;
      return new Response(guide(new URL(request.url).origin, note), {
        headers: {
          "content-type": "text/markdown; charset=utf-8",
          ...privately,
        },
      });
    }),

    route("GET", "/api/v1/agent-labels", async (request) => {
      const accountId = await learner(request, dependencies, "manage labels");
      if (accountId instanceof Response) return accountId;
      const [labels, former] = await Promise.all([
        agents.labels(accountId),
        agents.formerLabels(accountId),
      ]);
      return json(
        {
          former,
          labels: labels.map((label) => reply(request, label)),
          max: MAX_LABELS,
        } satisfies AgentLabelsReply,
        200,
        privately,
      );
    }),

    route("POST", "/api/v1/agent-labels", async (request) => {
      const accountId = await learner(request, dependencies, "manage labels");
      if (accountId instanceof Response) return accountId;
      const parsed = await jsonBody(request);
      if (parsed instanceof Response) return parsed;
      const name = labelName(parsed);
      if (!name) {
        return problem(
          422,
          "Invalid label name",
          `Give the label a name, 1 to ${MAX_LABEL_NAME} characters.`,
        );
      }
      const label = await agents.createLabel(accountId, name, newPhrase());
      if (!label) {
        return problem(
          409,
          "Too many labels",
          `An account can have ${MAX_LABELS} labels. Turn one off first.`,
          { code: "labels.limit" },
        );
      }
      return json(reply(request, label), 201, privately);
    }),

    route("PUT", "/api/v1/agent-labels/:labelId", async (request, params) => {
      const accountId = await learner(request, dependencies, "manage labels");
      if (accountId instanceof Response) return accountId;
      const label = await agents.replaceLabel(
        accountId,
        params.labelId,
        newPhrase(),
      );
      if (!label) return problem(404, "Not found", NO_LABEL);
      return json(reply(request, label), 200, privately);
    }),

    route(
      "DELETE",
      "/api/v1/agent-labels/:labelId",
      async (request, params) => {
        const accountId = await learner(request, dependencies, "manage labels");
        if (accountId instanceof Response) return accountId;
        if (!(await agents.turnOffLabel(accountId, params.labelId))) {
          return problem(404, "Not found", NO_LABEL);
        }
        return new Response(null, { status: 204, headers: privately });
      },
    ),

    route(
      "GET",
      "/api/v1/agent-labels/:labelId/changes",
      async (request, { labelId }) => {
        const accountId = await learner(request, dependencies, "see changes");
        if (accountId instanceof Response) return accountId;
        const since = moment(new URL(request.url).searchParams.get("since"));
        if (since === null) return invalidSince();
        const [changes, shelf, deleted] = await Promise.all([
          agents.changes(accountId, labelId, since),
          dependencies.lessons.shelf(accountId),
          dependencies.lessons.deletedLessons(accountId),
        ]);
        const ofNotes = changes.filter(isNoteChange);
        const ids = new Set(
          changes.flatMap((change) =>
            isNoteChange(change) ? [] : (change.subjectId ?? []),
          ),
        );
        const [comments, wordings] = await Promise.all([
          dependencies.comments.named(accountId, [...ids]),
          ofNotes.length ? dependencies.notes.wordings(accountId, "all") : [],
        ]);
        const titles = new Map(
          [...shelf, ...deleted].map(({ lessonId, title }) => [
            lessonId,
            title,
          ]),
        );
        return json(
          {
            lessons: byLesson(changes, titles),
            threads: byThread(changes, comments),
            notes: byNote(ofNotes, wordings),
          } satisfies AgentChangesReply,
          200,
          privately,
        );
      },
    ),

    route(
      "POST",
      "/api/v1/agent-labels/:labelId/undo",
      async (request, { labelId }) => {
        const accountId = await learner(request, dependencies, "undo changes");
        if (accountId instanceof Response) return accountId;
        const parsed = await jsonBody(request);
        if (parsed instanceof Response) return parsed;
        const since = moment(field(parsed, "since"));
        if (since === null) return invalidSince();
        return json(
          (await undoChanges(
            dependencies,
            accountId,
            labelId,
            since,
          )) satisfies UndoReply,
          200,
          privately,
        );
      },
    ),
  ];
}
