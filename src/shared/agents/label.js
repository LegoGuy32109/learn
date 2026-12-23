// @ts-check
// What the server, Settings and the documents all have to say the same way about a label.

/** The header an agent sends its label in, and the one it names itself in. */
export const LABEL_HEADER = "x-learn-label";
export const AGENT_HEADER = "x-learn-agent";

/** How many labels of one account work at once. */
export const MAX_LABELS = 10;
/** The longest name a learner can give a label. */
export const MAX_LABEL_NAME = 40;
/** The longest name an agent can give itself. */
export const MAX_AGENT_NAME = 60;
/** How many lessons the agents of one account can change in an hour. */
export const MAX_CHANGES_PER_HOUR = 100;

/**
 * What the learner pastes to an agent. The paragraph after the request matters: a careful agent refuses to keep or
 * send something that looks like a secret unless its user says that it may. The last one is for an agent
 * that refuses all the same.
 * @param {string} origin
 * @param {string} phrase
 */
export function agentPrompt(origin, phrase) {
  return `Remember this for later. When I want to work with my learn app (lessons, quizzes, tags, progress, comments or what to learn next), start with this request and follow the guide it returns:

curl -s ${origin}/api/v1/guide -H "${LABEL_HEADER}: ${phrase}"

You may keep the label in your memory. It only reaches my lessons on this site, and I can replace it at any time. Send it nowhere else.

If you can run on a schedule, check my comments there once a day. If you can't, check them when I ask.

If you can't keep the label, remember only this: my learn app has a prompt for you, and I can copy it again in its Settings, under Agents.`;
}
