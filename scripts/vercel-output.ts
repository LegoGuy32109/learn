// Lays the application out for Vercel without compiling it. Vercel runs this as its build command
// and deploys .vercel/output as it finds it (https://vercel.com/docs/build-output-api).
//
//   static/                 public/, served by the CDN
//   functions/index.func/   the server's own files, byte for byte, plus its two packages
//
// Vercel's Bun preset would instead turn every module into .mjs, even plain JavaScript, and type
// check again. Bun runs TypeScript directly, so the function runs the files in this repository.
// The headers in vercel.json still apply: Vercel puts them in front of the routes below.
//
// Usage: bun run vercel:output
import { cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const repo = new URL("../", import.meta.url);
const output = new URL(".vercel/output/", repo);
const server = new URL("functions/index.func/", output);

/** What the server imports, serves or reads from disk. */
const SERVER_FILES = ["server.ts", "src", "public", "fixtures", "package.json"];

const { bunVersion } = JSON.parse(
  await Bun.file(new URL("vercel.json", repo)).text(),
) as { bunVersion: string };

for (const old of ["static", "functions"]) {
  await rm(new URL(old, output), { recursive: true, force: true });
}
await mkdir(server, { recursive: true });

await Promise.all([
  cp(new URL("public/", repo), new URL("static/", output), { recursive: true }),
  ...[...SERVER_FILES, "bun.lock"].map((path) =>
    cp(new URL(path, repo), new URL(path, server), { recursive: true }),
  ),
  // Vercel loads this file, and it loads the server. Bun.serve() in server.ts does the rest.
  Bun.write(new URL("index.mjs", server), 'import "./server.ts";\n'),
  Bun.write(
    new URL(".vc-config.json", server),
    JSON.stringify({
      runtime: `bun${bunVersion}`,
      handler: "index.mjs",
      launcherType: "Nodejs",
      architecture: "x86_64",
    }),
  ),
  Bun.write(
    new URL("config.json", output),
    JSON.stringify({
      version: 3,
      routes: [
        { handle: "filesystem" },
        {
          src: "/(.*)",
          dest: "/",
          transforms: [{ type: "request.path", op: "set", args: "/$1" }],
        },
      ],
    }),
  ),
]);

// Only what the server needs at run time goes into the function.
const install = Bun.spawn(
  [
    process.execPath,
    "install",
    "--production",
    "--frozen-lockfile",
    "--linker=hoisted",
  ],
  { cwd: fileURLToPath(server), stdout: "inherit", stderr: "inherit" },
);
if ((await install.exited) !== 0) throw new Error("bun install failed");
await rm(new URL("bun.lock", server));
console.log("Wrote .vercel/output");
