import { chromium } from "@playwright/test";
import { createApp, fixtureDependencies } from "../../src/app.ts";
import { FixtureLessonRepository } from "../../src/server/repositories/lessons.ts";
import raw from "./lesson.json" with { type: "json" };

const out = process.argv[2];
const lesson = { ...raw, lessonId: "7a1f7700-0000-4000-8000-00000000aaaa", revisionId: "7a1f7700-0000-4000-8000-00000000aaab" } as any;
const server = Bun.serve({ port: 0, fetch: createApp({ ...(await fixtureDependencies()), lessons: new FixtureLessonRepository(lesson) }) });
const base = `http://127.0.0.1:${server.port}/learn/${lesson.lessonId}`;
const browser = await chromium.launch();

// What Chromium does with the strings the lesson talks about.
{
  const page = await browser.newPage();
  await page.goto(base);
  const probes: Record<string, string> = {
    img: "<img src=x onerror=__p.img=1>", script: "<script>__p.script=1</script>", upperScript: "<SCRIPT>1</SCRIPT>",
    slashes: '<img/src="x"/onerror=__p.slashes=1>', svg: "<svg onload=__p.svg=1></svg>",
    escaped: "&lt;img src=x onerror=__p.escaped=1&gt;", heart: "I <3 Rust", upperEm: "<EM>x</EM>", spaceEm: "<em >x</em>",
    link: '<a href="javascript:void(__p.link=1)">notes</a>', refLink: '<a href="java&#115;cript:void(__p.refLink=1)">notes</a>',
    label: '<i aria-label="Cache" onclick="__p.label=1"></i>', labelEscaped: '<i aria-label="Cache&quot; onclick=&quot;__p.labelEscaped=1"></i>',
  };
  const built = await page.evaluate(async (probes) => {
    (globalThis as any).__p = {};
    const result: Record<string, unknown> = {};
    for (const [name, html] of Object.entries(probes)) {
      const div = document.createElement("div");
      document.body.append(div);
      div.innerHTML = html;
      const before = `${div.children.length} ${div.firstElementChild?.tagName ?? "-"} ${div.firstElementChild?.getAttributeNames() ?? ""}`;
      const first = div.firstElementChild as HTMLElement | null;
      if (/ink|label/.test(name)) first?.click();
      result[name] = before;
    }
    const twice = document.createElement("div");
    twice.innerHTML = "&lt;img src=x onerror=__p.twice=1&gt;";
    twice.innerHTML = twice.textContent!;
    await new Promise((done) => setTimeout(done, 800));
    return { result, ran: Object.keys((globalThis as any).__p) };
  }, probes);
  console.log(JSON.stringify(built, null, 1));
  console.log("cut:", "<scr<script>ipt>".replace("<script>", ""));
  await page.close();
}

async function walk(scheme: "light" | "dark", drill: boolean) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true, colorScheme: scheme });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  page.on("dialog", (d) => { console.log("DIALOG: a script in the lesson ran", d.message()); d.dismiss(); });
  let n = 0;
  const shot = async (kind: string) => {
    await page.waitForTimeout(150);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) console.log("OVERFLOW", kind, n, wide);
    await page.screenshot({ path: `${out}/${scheme}-${drill ? "drill" : "cards"}-${String(++n).padStart(2, "0")}-${kind}.png`, fullPage: true });
  };
  await page.goto(base);
  await shot("overview");
  await page.getByRole("button", { name: drill ? "Every question" : "Start lesson" }).click();
  for (let step = 0; step < 80; step++) {
    await page.waitForTimeout(80);
    if (await page.locator(".seal, .summary.drill").count()) break;
    const next = page.locator('[data-action="continue"],[data-action="advance"]');
    if (await page.locator(".opt").count()) {
      if (drill) await shot("question");
      await page.locator(".opt").nth(step % 3).click();
    } else if (await page.locator("#answer").count()) {
      if (drill) await shot("typed");
      await page.locator("#answer").fill(step % 2 ? "21" : "&amp;lt;");
      await page.locator(".fieldwrap button").click();
    } else if (await next.count()) {
      const card = await page.locator(".cardbody").count();
      if (card || drill) await shot(card ? "card" : "feedback");
      await next.click();
    } else { console.log("STUCK", await page.locator("#app").innerText()); break; }
  }
  await context.close();
}
for (const [scheme, drill] of [["light", false], ["light", true], ["dark", false]] as const) {
  await walk(scheme, drill).catch((e) => console.log("FAILED", scheme, drill, String(e).slice(0, 600)));
}
await browser.close();
console.log("done");
process.exit(0);
