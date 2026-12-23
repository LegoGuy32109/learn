// What an agent reads first, and where the learner manages the labels their agents use. Labels are
// made and turned off only from the learner's own browser: a label can never make another one.
import type {
  AgentLabelReply,
  AgentLabelsReply,
} from "../../shared/api/v1.d.ts";
import {
  agentPrompt,
  MAX_LABEL_NAME,
  MAX_LABELS,
} from "../../shared/agents/label.js";
import { field } from "../../shared/json.js";
import { agentProblem, presentedLabel } from "../agents/access.ts";
import { newPhrase } from "../agents/phrase.ts";
import { guide } from "../api-docs/guide.ts";
import type { Dependencies } from "../dependencies.ts";
import { crossSite, json, jsonBody, problem } from "../http.ts";
import type { Label } from "../repositories/agents.ts";
import { type Route, route } from "./route.ts";

/** The account of the browser session. A token or a label is not enough here. */
async function learner(
  request: Request,
  dependencies: Dependencies,
): Promise<string | Response> {
  const refused = request.method === "GET" ? null : crossSite(request);
  if (refused) return refused;
  const session = await dependencies.sessions.read(request);
  if (session) return session.accountId;
  if (await presentedLabel(request, dependencies)) {
    return agentProblem(
      403,
      "Not for agents",
      "label.forbidden",
      "A label cannot manage labels. Your user does it in Settings.",
    );
  }
  return problem(401, "Authentication required", "Sign in to manage labels.");
}

/** A label's name as the learner typed it, or null when it cannot be one. */
function labelName(body: unknown): string | null {
  const name = field(body, "name");
  if (typeof name !== "string") return null;
  const trimmed = name.replaceAll(/\s+/g, " ").trim();
  return trimmed && trimmed.length <= MAX_LABEL_NAME ? trimmed : null;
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
      const accountId = await learner(request, dependencies);
      if (accountId instanceof Response) return accountId;
      const labels = await agents.labels(accountId);
      return json(
        {
          labels: labels.map((label) => reply(request, label)),
          max: MAX_LABELS,
        } satisfies AgentLabelsReply,
        200,
        privately,
      );
    }),

    route("POST", "/api/v1/agent-labels", async (request) => {
      const accountId = await learner(request, dependencies);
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
      const accountId = await learner(request, dependencies);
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
        const accountId = await learner(request, dependencies);
        if (accountId instanceof Response) return accountId;
        if (!(await agents.turnOffLabel(accountId, params.labelId))) {
          return problem(404, "Not found", NO_LABEL);
        }
        return new Response(null, { status: 204, headers: privately });
      },
    ),
  ];
}
