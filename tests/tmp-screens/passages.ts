import { chromium, webkit } from "@playwright/test";
import { createApp, fixtureDependencies } from "../../src/app.ts";
import { FixtureLessonRepository } from "../../src/server/repositories/lessons.ts";
import type { Lesson, Quote } from "../../src/shared/lessons/types.d.ts";
import { DEMO_LESSON } from "../support/demo-lesson.ts";
import { DOT } from "../support/slides.ts";
const out = process.argv[2];
const lesson = structuredClone(DEMO_LESSON) as Lesson;
lesson.title = "Shelves, and how species change";
lesson.concepts[0].title = "Reading a source";
lesson.sources = [
  {
    type: "book",
    title: "On the Origin of Species",
    locator: "First edition, John Murray, London, 1859",
    capturedText: null,
  },
  {
    type: "paper",
    title: "A Small Theory of Shelves (made up)",
    locator: "https://example.org/papers/shelves.pdf",
    capturedText: null,
  },
];
lesson.concepts[0].cards.push({
  ...structuredClone(lesson.concepts[0].cards[0]),
  id: crypto.randomUUID(),
});
const [a, b, c] = lesson.concepts[0].cards;
const darwin = (where: string, text: Quote["text"]): Quote => ({
  source: 0,
  by: "Charles Darwin",
  where,
  text,
});
const shelf = (where: string, text: Quote["text"]): Quote => ({
  source: 1,
  by: "Ada Shelf and Ben Stack",
  where,
  text,
});
a.heading = "Variation adds up";
a.body = [
  "Darwin does not start with fossils. He starts with what he saw on a voyage, and he calls it <em>light</em> on a question others had left alone.",
  "Notice how careful he is: the facts only <strong>seemed</strong> to throw light. The slides show the kind of change he has in mind, one small step at a time.",
  "Keep that in mind for his last sentence, on the next card.",
];
b.heading = "The shelf and its history";
b.body = [
  "A shelf remembers how to empty itself. The definition pairs the books on it with a way back.",
  "Read the lemma next. The way back undoes the step you just took, and the proof only unfolds the definition twice.",
  "In code it is a list of functions to call.",
];
lesson.media = [
  {
    at: { card: a.id, after: 1 },
    quote: darwin("Introduction, page 1", [
      "When on board H.M.S. ‘Beagle,’ as naturalist, I was much struck with certain facts in the distribution of the inhabitants of South America, and in the geological relations of the present to the past inhabitants of that continent. These facts seemed to me to throw some light on the origin of species—that mystery of mysteries, as it has been called by one of our greatest philosophers.",
    ]),
  },
  { at: { card: a.id, after: 2 }, slides: DOT },
  {
    at: { card: b.id, after: 1 },
    quote: shelf("Section 2.1, page 4", [
      "<strong>Definition 3.</strong> Given a shelf Σ, define its <em>shelf with history</em> as:",
      { formula: [["ℌΣ ≔ Σ × (Σ → Σ)", "(4)"]] },
      "It can be read as a pair (𝜎, 𝜓), where:\n• 𝜎 : Σ is what stands on the shelf now;\n• 𝜓 : Σ → Σ is the <em>way back</em>, which empties it again.",
      "A new shelf is (𝜎<sub>0</sub>, id<sub>Σ</sub>), and ℌ<sup>2</sup>Σ is a history of histories.",
    ]),
  },
  {
    at: { card: b.id, after: 2 },
    quote: shelf("Section 2.2, page 5", [
      "<strong>Lemma 5.</strong> For every (𝑝, 𝑞) ∈ 𝔖<sub>Σ</sub>, putting a book with 𝑝 and then looking gives what 𝑝 gives:",
      {
        formula: [
          [
            "look<sub>1</sub> ∘ put<sub>Σ</sub>(𝑝, 𝑞)",
            "= 𝑝 ∘ look<sub>1</sub>",
          ],
        ],
      },
      "<em>Proof.</em> For all (𝜎, 𝜓) ∈ ℌΣ:",
      {
        formula: [
          [
            "(look<sub>1</sub> ∘ put<sub>Σ</sub>(𝑝, 𝑞))(𝜎, 𝜓)",
            "= look<sub>1</sub>(𝑝(𝜎), 𝜓 ∘ 𝑞)",
          ],
          ["", "= 𝑝(𝜎)"],
          ["", "= (𝑝 ∘ look<sub>1</sub>)(𝜎, 𝜓)  □"],
        ],
      },
    ]),
  },
  {
    at: { card: b.id, after: 3 },
    quote: shelf("Algorithm 1, page 6", [
      {
        lines:
          "1  function put(shelf, book)\n2    shelf.books.add(book)\n3    shelf.back.push(() =>\n4      shelf.books.delete(book)) ▷ 𝜓 ∘ 𝑞\n5    return shelf",
      },
    ]),
  },
];
if (c) {
  c.heading = "The tangled bank";
  c.body = [
    "This is how the book ends. Read it slowly: the first sentence lists what you can see, and the second one names the laws behind it.",
    "The laws are the whole book in one line.",
  ];
  lesson.media.push({
    at: { card: c.id, after: 1 },
    quote: darwin("Chapter XIV, pages 489 to 490", [
      "It is interesting to contemplate an entangled bank, clothed with many plants of many kinds, with birds singing on the bushes, with various insects flitting about, and with worms crawling through the damp earth, and to reflect that these elaborately constructed forms, so different from each other, and dependent on each other in so complex a manner, have all been produced by laws acting around us.",
      "These laws, taken in the largest sense, being Growth with Reproduction; Inheritance which is almost implied by reproduction; Variability from the indirect and direct action of the external conditions of life, and from use and disuse; a Ratio of Increase so high as to lead to a Struggle for Life, and as a consequence to Natural Selection, entailing Divergence of Character and the Extinction of less-improved forms.",
      "Thus, from the war of nature, from famine and death, the most exalted object which we are capable of conceiving, namely, the production of the higher animals, directly follows.",
      "There is grandeur in this view of life, with its several powers, having been originally breathed into a few forms or into one; and that, whilst this planet has gone cycling on according to the fixed law of gravity, from so simple a beginning endless forms most beautiful and most wonderful have been, and are being, evolved.",
    ]),
  });
}
// The other look: a line at the side, and the letters of the application.
const LINE = `.quoted{margin:24px 0;border:0;border-left:4px solid var(--a-acc);border-radius:0;background:none;overflow:visible}
.quoted figcaption{background:none;border:0;padding:0 0 10px 14px}.quoted blockquote{padding:0 0 0 14px;font-family:inherit}
.quoted .found{border:0;padding:10px 0 0 14px}.quoted .formula{margin:14px 0;padding:0}`;
const FONTS = `@font-face{font-family:"STIX Two Math";src:local("STIXMath-Regular"),local("STIXGeneral-Regular"),local("STIXGeneral"),local("STIX-Regular")}@font-face{font-family:Charter;src:local("Charis SIL"),local("CharisSIL")}@font-face{font-family:Charter;font-style:italic;src:local("Charis SIL Italic"),local("CharisSIL-Italic")}@font-face{font-family:Charter;font-weight:700;src:local("Charis SIL Bold"),local("CharisSIL-Bold")}
.morebelow{display:none}:root{--a-body:Inter,"Inter Variable",sans-serif!important}`;
const server = Bun.serve({
  port: 0,
  fetch: createApp({
    ...(await fixtureDependencies()),
    lessons: new FixtureLessonRepository(lesson),
  }),
});
const sizes = {
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
  desktop: { viewport: { width: 1100, height: 800 } },
};
async function walk(
  engine: typeof chromium,
  name: string,
  size: keyof typeof sizes,
  colorScheme: "light" | "dark",
  look: string,
) {
  const browser = await engine.launch();
  try {
    const page = await (
      await browser.newContext({ ...sizes[size], colorScheme, bypassCSP: true })
    ).newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
    await page.goto(`http://127.0.0.1:${server.port}/learn/${lesson.lessonId}`);
    await page.addStyleTag({ content: FONTS + (look === "line" ? LINE : "") });
    await page.getByRole("button", { name: "Start lesson" }).click();
    for (let n = 1; n <= lesson.concepts[0].cards.length; n++) {
      await page.locator(".cardbody").waitFor();
      await page.waitForTimeout(300);
      await page.screenshot({
        path: `${out}/${name}-${size}-${colorScheme}-${look}-${n}.png`,
        fullPage: true,
      });
      console.log(
        name,
        size,
        look,
        n,
        JSON.stringify(
          await page.evaluate(() => ({
            page: document.documentElement.scrollWidth,
            wide: innerWidth,
            formulas: [...document.querySelectorAll(".formula,pre")].map(
              (e) => [e.scrollWidth, e.clientWidth],
            ),
          })),
        ),
      );
      await page.getByRole("button", { name: "Continue", exact: true }).click();
    }
    const idk = page.getByRole("button", { name: "I don't know" });
    await idk.click();
    await page.locator(".corrects summary").click();
    await page.screenshot({
      path: `${out}/${name}-${size}-${colorScheme}-${look}-after.png`,
      fullPage: true,
    });
  } catch (e) {
    console.log(
      "FAILED",
      name,
      size,
      colorScheme,
      look,
      String(e).slice(0, 700),
    );
  }
  await browser.close();
}
await Promise.all([
  walk(chromium, "chromium", "phone", "light", "page"),
  walk(chromium, "chromium", "phone", "dark", "page"),
  walk(chromium, "chromium", "phone", "light", "line"),
  walk(chromium, "chromium", "phone", "dark", "line"),
  walk(chromium, "chromium", "desktop", "light", "page"),
  walk(webkit as typeof chromium, "webkit", "phone", "light", "page"),
]);
console.log("done");
process.exit(0);
