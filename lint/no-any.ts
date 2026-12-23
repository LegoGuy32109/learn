// Project lint rule, run by `bun run lint`: no `any`.
//
// In TypeScript the rule reports the `any` keyword. Browser code is JavaScript typed with JSDoc, so
// it also reads the type expression of every type-bearing JSDoc tag and reports `any`, or the JSDoc
// wildcard `*`, wherever it appears inside that type.
import ts from "typescript";

/** JSDoc tags whose `{...}` holds a type expression. */
const TYPE_TAGS = new Set([
  "param",
  "arg",
  "argument",
  "returns",
  "return",
  "type",
  "typedef",
  "property",
  "prop",
  "template",
  "callback",
  "this",
  "throws",
  "exception",
  "satisfies",
  "enum",
  "yields",
]);

export interface Finding {
  /** Offset of the offending token from the start of the comment text. */
  start: number;
  end: number;
  token: "any" | "*";
}

/**
 * The end of the `{...}` type that opens at `open`, balancing nested braces and skipping string
 * literals, or -1 when the braces never close.
 */
function typeEnd(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    const char = text[index];
    if (char === '"' || char === "'" || char === "`") {
      const close = text.indexOf(char, index + 1);
      if (close === -1) return -1;
      index = close;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** `any` and bare `*` tokens in one type expression, outside string literals. */
function tokensIn(type: string, offset: number): Finding[] {
  const findings: Finding[] = [];
  // Blank out string literals, and the leading `*` of each continuation line of a multi-line type,
  // keeping every offset where it was.
  const masked = type
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, (literal) =>
      " ".repeat(literal.length),
    )
    .replace(/\n[ \t]*\*/g, (prefix) => "\n" + " ".repeat(prefix.length - 1));
  for (const match of masked.matchAll(/(?<![\w$.])any(?![\w$])/g)) {
    findings.push({
      start: offset + match.index,
      end: offset + match.index + 3,
      token: "any",
    });
  }
  // `*` is the JSDoc wildcard only when it stands for a whole type: `{*}`, `Array<*>`, `*[]`.
  for (const match of masked.matchAll(/(?<=^|[\s<(,|:])\*(?=$|[\s>),|[])/g)) {
    findings.push({
      start: offset + match.index,
      end: offset + match.index + 1,
      token: "*",
    });
  }
  return findings;
}

/** Every `any` or wildcard inside the type of a type-bearing tag in one JSDoc comment's text. */
export function findJsdocAny(text: string): Finding[] {
  const findings: Finding[] = [];
  for (const tag of text.matchAll(/@(\w+)\s*(?=\{)/g)) {
    if (!TYPE_TAGS.has(tag[1])) continue;
    const open = tag.index + tag[0].length;
    const close = typeEnd(text, open);
    if (close === -1) continue;
    findings.push(...tokensIn(text.slice(open + 1, close), open + 1));
  }
  return findings.sort((a, b) => a.start - b.start);
}

/** Every JSDoc comment in a source file: a block comment whose text starts with a second `*`. */
function jsdocComments(path: string, source: string): ts.CommentRange[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const found = new Map<number, ts.CommentRange>();
  const visit = (node: ts.Node) => {
    // TypeScript calls a comment that follows a token on the same line trailing, and any other leading.
    const start = node.getFullStart();
    const ranges = [
      ...(ts.getTrailingCommentRanges(source, start) ?? []),
      ...(ts.getLeadingCommentRanges(source, start) ?? []),
    ];
    for (const range of ranges) {
      if (source.startsWith("/**", range.pos)) found.set(range.pos, range);
    }
    // getChildren, unlike forEachChild, also visits the tokens a comment can be attached to.
    for (const child of node.getChildren(file)) {
      if (!ts.isJSDoc(child)) visit(child);
    }
  };
  visit(file);
  return [...found.values()].sort((a, b) => a.pos - b.pos);
}

/** Every `any` keyword written as a type in TypeScript syntax. */
function anyKeywords(path: string, source: string): Finding[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const findings: Finding[] = [];
  const visit = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      findings.push({
        start: node.getStart(file),
        end: node.getEnd(),
        token: "any",
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return findings;
}

/** Every finding in one source file, with offsets from the start of the file. */
export function lintSource(path: string, source: string): Finding[] {
  const inJsdoc = jsdocComments(path, source).flatMap(({ pos, end }) => {
    // The comment starts at `/*`; its text starts two characters later and stops before `*/`.
    const base = pos + 2;
    return findJsdocAny(source.slice(base, end - 2)).map((finding) => ({
      ...finding,
      start: base + finding.start,
      end: base + finding.end,
    }));
  });
  return [...inJsdoc, ...anyKeywords(path, source)].sort(
    (a, b) => a.start - b.start,
  );
}

/** The 1-based line and column of an offset. */
export function position(source: string, offset: number): string {
  const before = source.slice(0, offset).split("\n");
  return `${before.length}:${(before.at(-1) ?? "").length + 1}`;
}

if (import.meta.main) {
  const repo = new URL("../", import.meta.url).pathname;
  const files = new Bun.Glob(
    "{server.ts,{src,scripts,tests,lint,types,public/js}/**/*.{ts,js}}",
  );
  let count = 0;
  for await (const path of files.scan(repo)) {
    const source = await Bun.file(`${repo}${path}`).text();
    for (const finding of lintSource(path, source)) {
      count += 1;
      console.error(
        `${path}:${position(
          source,
          finding.start,
        )} \`${finding.token}\` as a type. Name the type, or use \`unknown\` and narrow it where the value is read.`,
      );
    }
  }
  if (count) process.exit(1);
}
