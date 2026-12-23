// Who is calling. Every route that serves an account's data asks here: the browser session first, then
// a personal token, then an agent's label. A label works only on the routes that say so, so a new
// route is closed to agents until somebody opens it.
import {
  AGENT_HEADER,
  LABEL_HEADER,
  MAX_AGENT_NAME,
  MAX_CHANGES_PER_HOUR,
} from "../../shared/agents/label.js";
import type { Dependencies } from "../dependencies.ts";
import { crossSite, problem } from "../http.ts";
import { currentAccount } from "../identity/current-account.ts";
import type {
  AgentAction,
  KnownLabel,
  PlannedChange,
} from "../repositories/agents.ts";
import { isPhrase } from "./phrase.ts";

export interface Caller {
  accountId: string;
  /** The prefix of the personal token, when one opened the account. */
  tokenPrefix: string | null;
  /** Set when the call came with a label, and nothing else that opens the account. */
  label: { id: string; agent: string } | null;
}

/** What a labeled call may do on a route. `none` answers it `403`. */
export type LabelAccess = "none" | "read" | "change";

/** A refusal an agent acts on: a stable `code`, and a `detail` that says what to do next. */
export function agentProblem(
  status: number,
  title: string,
  code: string,
  detail: string,
  headers: Record<string, string> = {},
): Response {
  return problem(status, title, detail, { code }, headers);
}

/** The label a request carries: a known one, or why it opens nothing. Null when it carries none. */
export async function presentedLabel(
  request: Request,
  dependencies: Pick<Dependencies, "agents" | "agentApi">,
): Promise<KnownLabel | "unknown" | "off" | null> {
  const phrase = request.headers.get(LABEL_HEADER)?.trim();
  if (!phrase) return null;
  if (dependencies.agentApi === "off") return "off";
  if (!isPhrase(phrase)) return "unknown";
  const label = await dependencies.agents.findLabel(phrase);
  return label && !label.revoked ? label : "unknown";
}

function labelRefused(label: "unknown" | "off"): Response {
  return label === "off"
    ? agentProblem(
        403,
        "Agent access is off",
        "label.off",
        "The site has turned off access with a label for now. Tell your user, and do not try again until they ask.",
      )
    : agentProblem(
        401,
        "Unknown label",
        "label.unknown",
        "This label does not work, or not anymore. Ask your user for the current prompt from Settings. Do not try other labels.",
      );
}

/** The agent's own name, or the refusal of a change without one. */
function agentName(request: Request): string | Response {
  const name = request.headers.get(AGENT_HEADER)?.trim() ?? "";
  if (name && name.length <= MAX_AGENT_NAME) return name;
  return agentProblem(
    400,
    "Unnamed agent",
    "agent.unnamed",
    `A change needs your name, 1 to ${MAX_AGENT_NAME} characters. Send the header ${AGENT_HEADER}, such as "${AGENT_HEADER}: claude-code". Nothing was changed.`,
  );
}

export interface Access {
  /** The scope a personal token must carry. */
  scope: string;
  labels: LabelAccess;
  /** False where a browser session does not count. */
  browser?: boolean;
}

/** The account behind the request, or the problem to send. */
export async function authorize(
  request: Request,
  dependencies: Pick<Dependencies, "auth" | "sessions" | "agents" | "agentApi">,
  { scope, labels, browser = true }: Access,
): Promise<Caller | Response> {
  const account = await currentAccount(request, dependencies, scope, browser);
  if (account && "forbidden" in account) {
    return problem(
      403,
      "Insufficient scope",
      `This token does not have the ${scope} scope.`,
    );
  }
  if (account) {
    const { accountId, tokenPrefix } = account;
    return { accountId, tokenPrefix, label: null };
  }
  const label = await presentedLabel(request, dependencies);
  if (label === null) {
    if (request.headers.has("authorization")) {
      return problem(
        401,
        "Authentication required",
        "Sign in, or use a valid, unexpired, unrevoked bearer token.",
      );
    }
    return agentProblem(
      401,
      "Authentication required",
      "label.missing",
      `Sign in. An agent sends the header ${LABEL_HEADER} with the label from its user's prompt, or asks its user for that prompt.`,
    );
  }
  if (typeof label === "string") return labelRefused(label);
  if (labels === "none") {
    return agentProblem(
      403,
      "Not for agents",
      "label.forbidden",
      "A label cannot do this. Leave it to your user, who does it in the app.",
    );
  }
  const agent = labels === "change" ? agentName(request) : "";
  if (agent instanceof Response) return agent;
  return {
    accountId: label.accountId,
    tokenPrefix: null,
    label: { id: label.id, agent },
  };
}

/**
 * The account of the browser session, for what only the learner does. A token or a label is not
 * enough. `purpose` completes "Sign in to …".
 */
export async function learner(
  request: Request,
  dependencies: Pick<Dependencies, "sessions" | "agents" | "agentApi">,
  purpose: string,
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
      `A label cannot ${purpose}. Your user does it in the app.`,
    );
  }
  return problem(401, "Authentication required", `Sign in to ${purpose}.`);
}

/**
 * Who writes where the learner and their agents both do: the learner in the browser, or an agent with
 * a label, which shows whose it is. A token shows nothing of that, so it does neither.
 */
export async function speaker(
  request: Request,
  dependencies: Pick<Dependencies, "auth" | "sessions" | "agents" | "agentApi">,
  noToken: string,
): Promise<Caller | Response> {
  if (await dependencies.sessions.read(request)) {
    const refused = crossSite(request);
    if (refused) return refused;
  }
  const caller = await authorize(request, dependencies, {
    scope: "lessons:write",
    labels: "change",
  });
  if (caller instanceof Response || !caller.tokenPrefix) return caller;
  return problem(403, "Label required", noToken);
}

/** The address the call came from. Vercel sets this header itself, whatever the caller sent. */
export function callerAddress(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0].trim().slice(0, 64) || null;
}

/**
 * Make one change to lessons, a comment or a note. For a labeled call it is written to the log first, and refused when the
 * account's agents have changed too much this hour. `changed` names the lesson a new one
 * became, or null when the call turned out to change nothing, which then leaves no trace.
 */
export async function change<T>(
  request: Request,
  { agents }: Pick<Dependencies, "agents">,
  caller: Caller,
  action: AgentAction,
  changes: PlannedChange[],
  work: () => Promise<T>,
  changed: (result: T) => string | null = () => "",
): Promise<T | Response> {
  if (!caller.label) return await work();
  const reserved = await agents.reserve({
    accountId: caller.accountId,
    labelId: caller.label.id,
    agent: caller.label.agent,
    action,
    address: callerAddress(request),
    userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
    changes,
  });
  if (!reserved.ok) {
    const seconds = Math.ceil(reserved.retryAfterMs / 1000);
    const many =
      changes.length > MAX_CHANGES_PER_HOUR
        ? ` This call names ${changes.length}: send fewer at a time.`
        : "";
    return agentProblem(
      429,
      "Too many changes",
      "changes.limit",
      `Your user's agents can make ${MAX_CHANGES_PER_HOUR} changes an hour. Nothing was changed. Try again in ${seconds} seconds.${many} You can still read.`,
      { "retry-after": String(seconds) },
    );
  }
  try {
    const result = await work();
    const lessonId = changed(result);
    if (lessonId === null) await agents.release(reserved.ids);
    else if (lessonId) await agents.settle(reserved.ids[0], lessonId);
    return result;
  } catch (error) {
    await agents.release(reserved.ids);
    throw error;
  }
}
