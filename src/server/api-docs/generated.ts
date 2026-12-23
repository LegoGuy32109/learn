// Every file that `bun run tools:generate` writes, as repo-relative path to content. The
// script writes them; a test regenerates them in memory and fails when the commit differs.
import { DIAGNOSTIC_CODES } from "../../shared/authoring/diagnostics.js";
import { diagnosticsMarkdown } from "./diagnostics-reference.ts";

const repo = new URL("../../../", import.meta.url);

const banner =
  "// Generated from src/shared/authoring/resolver.js, src/shared/lessons/drawing.js and src/shared/lessons/markup.js by bun run tools:generate.\n// Inspectable, dependency-free lesson/v1 resolver for agents and local scripts.\n";

function declarations(): string {
  const union = DIAGNOSTIC_CODES.map((code) => `  | "${code}"`).join("\n");
  return `// Generated from src/shared/authoring/diagnostics.js by bun run tools:generate.
/** Every diagnostic code the resolver can emit. Documented at /api/v1/diagnostics and /docs/diagnostics.md. */
export type DiagnosticCode =
${union};
export interface Diagnostic { severity: "error" | "warning"; code: DiagnosticCode; path: string; message: string; }
export interface Resolution { valid: boolean; schemaVersion: 1; fingerprint: string | null; diagnostics: Diagnostic[]; normalizedLesson: Record<string, unknown> | null; }
export declare function resolveLesson(input: unknown): Promise<Resolution>;
export declare const lessonSchema: Record<string, unknown>;
export declare const MAX_DOCUMENT_BYTES: number;
export declare const MAX_DOCUMENT_DEPTH: number;
export declare const OPTION_COUNT: number;
export declare const CARD_WORDS_MIN: number;
export declare const CARD_WORDS_MAX: number;
export declare const OPTION_RATIO_MAX: number;
export declare const KEY_LONGEST_MAX: number;
export declare const DRAWABLE_MIN: number;
export declare const CARD_MEDIA_MAX: number;
export declare const QUESTION_MEDIA_MAX: number;
export declare const SAY_MAX: number;
`;
}

/** The modules the resolver imports, which import nothing themselves. */
export const RESOLVER_MODULES = [
  "src/shared/lessons/drawing.js",
  "src/shared/lessons/markup.js",
];

/** The resolver with the modules it imports written above it, so the download is a single file. */
export function standalone(resolver: string, modules: string[]): string {
  const alone = resolver.replaceAll(
    /^import \{[^}]*\} from "\.\.\/lessons\/(?:drawing|markup)\.js";\n/gm,
    "",
  );
  if (/^import /m.test([alone, ...modules].join("\n"))) {
    throw new Error("The resolver imports a module the download leaves out");
  }
  return [
    ...modules.map((source) =>
      source.replace("// @ts-check\n", "").replaceAll(/^export /gm, ""),
    ),
    alone,
  ].join("\n");
}

export async function generatedFiles(): Promise<Record<string, string>> {
  const read = (path: string) => Bun.file(new URL(path, repo)).text();
  const source = standalone(
    await read("src/shared/authoring/resolver.js"),
    await Promise.all(RESOLVER_MODULES.map(read)),
  );
  const humanDocs = await read("docs/api-v1.md");
  const diagnostics = diagnosticsMarkdown();
  return {
    "public/tools/lesson-validator.js": banner + source,
    "public/tools/lesson-validator.d.ts": declarations(),
    "docs/diagnostics.md": diagnostics,
    "public/docs/diagnostics.md": diagnostics,
    "public/docs/api-v1.md": humanDocs,
  };
}
