// @ts-check
// The empty shelf of a signed-in learner: the prompt that lets their own agent write the first lesson.
import { createLabel, listLabels } from "../../src/client/agents/labels.js";
import { escape } from "../../src/client/ui/controls.js";

/** @typedef {import("../../src/client/agents/labels.js").AgentLabel} AgentLabel */

/** @param {AgentLabel} label */
const steps = (
  label,
) => `<ol><li>Copy this prompt and paste it to the AI you use, such as ChatGPT or Claude.</li><li>Ask it for a lesson on something you want to learn.</li><li>Refresh this shelf.</li></ol>
<pre class="prompt-text" tabindex="0" aria-label="Prompt for your agent">${escape(
  label.prompt,
)}</pre><button class="go" type="button" data-first="copy">Copy prompt</button><p class="how">The label in it opens your lessons, so give it only to your own agent. You can turn it off in Settings.</p>`;

/**
 * Fill the box with the first label's prompt. A learner who has no label gets a button that makes one,
 * because a label opens their lessons and must not appear by itself.
 * @param {HTMLElement} box
 */
export async function mountFirstAgent(box) {
  /** @type {AgentLabel | undefined} */
  let label;

  /** @param {import("../../src/client/agents/labels.js").Outcome<AgentLabel | undefined>} outcome @param {string} retry */
  function show(outcome, retry) {
    label = outcome.ok ? outcome.value : undefined;
    if (label) box.innerHTML = steps(label);
    else if (outcome.ok) {
      box.innerHTML =
        '<p>Your own agent writes the lessons. It needs a prompt that tells it how.</p><button class="go" type="button" data-first="make">Make a prompt for my agent</button>';
    } else {
      box.innerHTML = `<p>${escape(outcome.message)}</p><button class="go quiet" type="button" data-first="${retry}">Try again</button>`;
    }
  }

  async function load() {
    const outcome = await listLabels();
    show(
      outcome.ok ? { ok: true, value: outcome.value.labels[0] } : outcome,
      "load",
    );
  }

  box.addEventListener("click", async (event) => {
    const button = /** @type {Element} */ (event.target).closest(
      "[data-first]",
    );
    if (!(button instanceof HTMLButtonElement)) return;
    if (button.dataset.first === "load") return load();
    if (button.dataset.first === "make") {
      button.disabled = true;
      show(await createLabel("My agent"), "make");
      box.querySelector("button")?.focus();
      return;
    }
    if (!label) return;
    try {
      await navigator.clipboard.writeText(label.prompt);
      button.textContent = "Copied";
      setTimeout(() => {
        button.textContent = "Copy prompt";
      }, 2000);
    } catch {
      // Some browsers refuse the clipboard. The prompt is selected for the browser's own copy.
      const text = box.querySelector(".prompt-text");
      if (text) getSelection()?.selectAllChildren(text);
    }
  });
  await load();
}
