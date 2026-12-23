// An agent corrects a lesson the learner is in the middle of. The learner keeps their place and what
// they did, sees which Cards were corrected, and redoes a Concept whose answered Question changed.
import { test } from "bun:test";
import {
  type BrowserContext,
  chromium,
  expect,
  type Page,
} from "@playwright/test";
import {
  createApp,
  FIXTURE_ACCOUNT,
  fixtureDependencies,
} from "../../src/app.ts";
import { newPhrase } from "../../src/server/agents/phrase.ts";
import type { RevisedReply } from "../../src/shared/api/v1.d.ts";
import {
  type AuthoredLesson,
  authoredLesson,
  DEMO_LESSON,
} from "../support/demo-lesson.ts";
import { readJson } from "../support/json.ts";
import { answerCorrectly, readCards, stem } from "./support/demo.ts";

const PHONE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};
const TITLE = "Corrected on the way";
const [one, two, three] = DEMO_LESSON.concepts;

interface World {
  origin: string;
  /** A phone where the learner is signed in, on the lesson's overview. */
  phone(): Promise<{ page: Page; context: BrowserContext }>;
  /** Until the server has this many answers: an agent's correction counts only what is there. */
  answered(answers: number): Promise<void>;
  /** The agent changes the newest revision and sends it. */
  correct(change: (lesson: AuthoredLesson) => void): Promise<RevisedReply>;
}

async function world(work: (world: World) => Promise<void>) {
  const dependencies = await fixtureDependencies();
  const server = Bun.serve({ port: 0, fetch: createApp(dependencies) });
  const origin = `http://localhost:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  const phrase = newPhrase();
  await dependencies.agents.createLabel(FIXTURE_ACCOUNT.id, "Agent", phrase);
  const headers = {
    "x-learn-label": phrase,
    "x-learn-agent": "<b>claude-code</b>",
    "content-type": "application/json",
  };
  const document = authoredLesson(TITLE);
  const send = async (path: string) => {
    const sent = await fetch(`${origin}/api/v1/lessons${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(document),
    });
    if (sent.status !== 201) throw new Error(await sent.text());
    return await readJson<RevisedReply>(sent);
  };
  const errors: string[] = [];
  try {
    let newest = await send("");
    await work({
      origin,
      async phone() {
        const context = await browser.newContext(PHONE);
        const issued = await dependencies.sessions.issue(new Request(origin), {
          accountId: FIXTURE_ACCOUNT.id,
          displayName: FIXTURE_ACCOUNT.displayName,
        });
        const [name, ...value] = issued.split(";")[0].split("=");
        await context.addCookies([
          { name, value: value.join("="), url: origin },
        ]);
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        page.on("pageerror", (error: Error) => errors.push(error.message));
        await page.goto(`${origin}/learn/${newest.lessonId}`);
        await expect(page.locator(".overview h1")).toBeVisible();
        return { page, context };
      },
      async answered(answers) {
        await expect
          .poll(async () => {
            const pulled = await fetch(
              `${origin}/api/v1/progress/learning-events?lesson=${newest.lessonId}&epoch=0`,
              { headers },
            );
            const { events } = await readJson<{
              events: Array<{ type: string }>;
            }>(pulled);
            return events.filter(({ type }) => type === "question_answered")
              .length;
          })
          .toBe(answers);
      },
      async correct(change) {
        change(document);
        const { lessonId, revisionId } = newest;
        newest = await send(`/${lessonId}/revisions?base=${revisionId}`);
        return newest;
      },
    });
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.stop(true);
  }
}

const press = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();
const heading = (page: Page) => page.locator(".cardbody h2");
const mark = (page: Page) => page.locator(".cardtop .corrected");
const notice = (page: Page) => page.locator("#corrected-notice");

/** Read a Concept's Cards and answer its Check. Returns the Question's text. */
async function learn(page: Page, cards: number): Promise<string> {
  await readCards(page, cards);
  await expect(page.locator(".qhead")).toBeVisible();
  const asked = await answerCorrectly(page);
  await press(page, "Continue");
  return asked;
}

/** Ask the server now, as a phone does when it comes back to the page. */
const wake = (page: Page) =>
  page.evaluate(() => dispatchEvent(new Event("online")));

/** Until the newest revision's content is on the device. */
const arrived = (page: Page, count: number) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const request = indexedDB.open("learn-local-v1");
            request.onsuccess = () => {
              const all = request.result
                .transaction("lessons")
                .objectStore("lessons")
                .getAll();
              all.onsuccess = () => {
                request.result.close();
                resolve(
                  all.result.filter(
                    ({ lesson }: { lesson: { lessonId: string } }) =>
                      location.pathname.includes(lesson.lessonId),
                  ).length,
                );
              };
            };
          }),
      ),
    )
    .toBe(count);

test("a correction waits for Continue, keeps the place, and brings a Concept back before the Wrap-up", async () => {
  await world(async ({ phone, answered, correct }) => {
    const { page } = await phone();
    await press(page, "Start lesson");
    const asked = await learn(page, one.cards.length);
    await expect(heading(page)).toHaveText(two.cards[0].heading);
    await answered(1);

    const { effect } = await correct((lesson) => {
      lesson.title = "The corrected title";
      lesson.questions.find((it) => asked.includes(it.stem))!.stem +=
        " Exactly?";
      lesson.concepts[0].cards[0].body[0] += " Fixed.";
      lesson.concepts[1].cards[0].body[0] += " Fixed too.";
      lesson.concepts[1].cards[1].heading += ", corrected";
    });
    expect(effect).toEqual({ applies: true, corrected: 1, redo: [one.title] });
    await wake(page);
    await arrived(page, 2);
    // Nothing changes under the learner.
    await expect(page.locator(".shellhead h1")).toHaveText(TITLE);
    await expect(heading(page)).toHaveText(two.cards[0].heading);

    // Continue takes it: the next Card is the corrected lesson's.
    await press(page, "Continue");
    await expect(page.locator(".shellhead h1")).toHaveText(
      "The corrected title",
    );
    await expect(heading(page)).toHaveText(
      `${two.cards[1].heading}, corrected`,
    );
    await expect(mark(page)).toHaveCount(0);

    // Back to the Card that was read just now: it is marked, and shows what it said.
    await page.locator(".footer .back").click();
    await expect(page.locator(".cardbody")).toContainText("Fixed too.");
    await mark(page).click();
    const sheet = page.locator(".correctedsheet");
    await expect(sheet.locator("h3")).toHaveText(two.cards[0].heading);
    await expect(sheet).not.toContainText("Fixed too.");
    await expect(sheet).toContainText("<b>claude-code</b>");
    await expect(sheet.locator("b")).toHaveCount(0);
    await sheet.getByRole("button", { name: "Close" }).click();
    await press(page, "Continue");
    await page.locator(".footer .back").click();
    await expect(heading(page)).toHaveText(two.cards[0].heading);
    await expect(mark(page)).toHaveCount(0);

    // A reload comes back to the same place, in the corrected lesson.
    await page.reload();
    await expect(page.locator(".cardbody, .overview").first()).toBeVisible();
    if (await page.locator(".overview").isVisible())
      await press(page, "Resume");
    await expect(heading(page)).toHaveText(
      `${two.cards[1].heading}, corrected`,
    );

    await learn(page, two.cards.length - 1);
    await expect(heading(page)).toHaveText(three.cards[0].heading);
    await learn(page, three.cards.length);

    // The first Concept is redone before the Wrap-up.
    await expect(page.locator(".prompt .from")).toHaveText(
      `Concept check · ${one.title}`,
    );
    await answerCorrectly(page);
    await press(page, "Continue");
    for (let left = 3; left > 0; left -= 1) {
      await expect(page.locator(".prompt .from")).toContainText("Wrap-up");
      await answerCorrectly(page);
      await press(page, "Continue");
    }
    await expect(page.locator(".lessonhero h1")).toHaveText("Learned");
  });
});

test("a finished lesson says what came back, on every device, and is learned again after that Concept", async () => {
  await world(async ({ origin, phone, correct }) => {
    const { page, context } = await phone();
    await press(page, "Start lesson");
    let asked = "";
    for (const { cards } of [one, two, three]) {
      asked = await learn(page, cards.length);
    }
    for (let left = 3; left > 0; left -= 1) {
      await answerCorrectly(page);
      await press(page, "Continue");
    }
    await expect(page.locator(".lessonhero h1")).toHaveText("Learned");
    await press(page, "Back to shelf");
    await expect(page.locator(".lesson").first()).toContainText("Learned");

    await correct((lesson) => {
      lesson.questions.find((it) => asked.includes(it.stem))!.stem +=
        " Exactly?";
    });
    await page.goto(`${origin}/`);
    const row = page.locator(".lesson").first();
    await expect(row).not.toContainText("Outdated");
    await expect(row).not.toContainText("Learned");
    await row.click();
    await expect(notice(page)).toHaveText(
      "This lesson was corrected by <b>claude-code</b>. The questions of 1 concept come back.",
    );
    await expect(page.locator(".concepts li").nth(2)).toContainText("Redo");
    await expect(page.locator(".concepts li").first()).toContainText("Learned");

    // A phone that never opened the lesson says the same.
    const other = await phone();
    await expect(notice(other.page)).toContainText("1 concept come back");
    await expect(other.page.locator(".concepts li").first()).toContainText(
      "Learned",
    );

    // This one loses its connection and redoes the Concept.
    await context.setOffline(true);
    await press(page, "Redo 1 concept");
    await expect(page.locator(".prompt .from")).toHaveText(
      `Concept check · ${three.title}`,
    );
    await answerCorrectly(page);
    await press(page, "Continue");
    await expect(page.locator(".prompt .from")).toHaveText(
      `Wrap-up · ${three.title}`,
    );
    await answerCorrectly(page);
    await press(page, "Continue");
    await expect(page.locator(".lessonhero h1")).toHaveText("Learned");
    await context.setOffline(false);
    await press(page, "Back to shelf");
    await expect(row).toContainText("Learned");

    await expect
      .poll(async () => {
        await wake(other.page);
        return await notice(other.page).count();
      })
      .toBe(0);
    await expect(
      other.page.getByRole("button", { name: "Resume" }),
    ).toBeVisible();
  });
});

test("offline the learner goes on with the lesson they have, and the correction counts it later", async () => {
  await world(async ({ phone, correct }) => {
    const { page, context } = await phone();
    await press(page, "Start lesson");
    const asked = await learn(page, one.cards.length);
    await context.setOffline(true);
    await correct((lesson) => {
      lesson.title = "The corrected title";
      lesson.questions.find((it) => asked.includes(it.stem))!.stem +=
        " Exactly?";
    });
    await learn(page, two.cards.length);
    await expect(page.locator(".shellhead h1")).toHaveText(TITLE);
    await readCards(page, three.cards.length);
    const waiting = await stem(page);
    await context.setOffline(false);
    await wake(page);
    await arrived(page, 2);
    // Never in the middle of a Question, nor of its feedback.
    await expect(page.locator(".qhead")).toHaveText(waiting);
    await answerCorrectly(page);
    await expect(page.locator(".shellhead h1")).toHaveText(TITLE);
    await press(page, "Continue");
    await expect(page.locator(".shellhead h1")).toHaveText(
      "The corrected title",
    );
    await expect(page.locator(".prompt .from")).toHaveText(
      `Concept check · ${one.title}`,
    );

    // While the overview is on screen it takes a correction at once.
    await page.locator(".shellhead .close").click();
    await page.locator(".lesson").first().click();
    await expect(notice(page)).toBeVisible();
    await correct((lesson) => {
      lesson.title = "Corrected twice";
    });
    await wake(page);
    await expect(page.locator(".overview h1")).toHaveText("Corrected twice");
    await press(page, "Resume");
    await expect(page.locator(".prompt .from")).toHaveText(
      `Concept check · ${one.title}`,
    );
  });
});
