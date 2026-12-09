/**
 * A small syntax highlighter for the Quickstart snippets. They are short,
 * fixed and written by us, so a tokenizer covers them without pulling a
 * full grammar engine into a self-hosted bundle. Token kinds map to the
 * landing page's code theme (apps/web/src/styles/code-theme.mjs); the
 * colours live in index.css as `.tok-*`.
 */
export type CodeLang = "python" | "typescript" | "bash";
export type TokenKind =
  | "comment"
  | "keyword"
  | "string"
  | "number"
  | "function"
  | "type"
  | "param"
  | "punct";
export interface Token {
  text: string;
  kind?: TokenKind;
}

const KEYWORDS: Record<CodeLang, Set<string>> = {
  python: new Set(["from", "import", "as", "for", "in", "if", "else", "def", "return", "with"]),
  typescript: new Set(["import", "from", "const", "let", "new", "await", "async", "return"]),
  bash: new Set(),
};
const CONSTANTS = new Set(["True", "False", "None", "true", "false", "null"]);

// Every alternative ends in a one-character fallback, so the tokens always
// add back up to the input.
const PATTERNS: Record<CodeLang, RegExp> = {
  python:
    /(?<comment>#[^\n]*)|(?<string>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(?<number>\b\d+(?:\.\d+)?\b)|(?<word>[A-Za-z_]\w*)|(?<punct>[^\w\s"'#]+)|(?<space>\s+)|(?<other>[\s\S])/g,
  typescript:
    /(?<comment>\/\/[^\n]*)|(?<string>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(?<number>\b\d+(?:\.\d+)?\b)|(?<word>[A-Za-z_$][\w$]*)|(?<punct>[^\w\s"'`$/]+|\/)|(?<space>\s+)|(?<other>[\s\S])/g,
  bash: /(?<string>"(?:\\.|[^"\\])*"|'[^']*')|(?<url>https?:\/\/[^\s'"\\]+)|(?<flag>(?<=\s)-{1,2}[A-Za-z][\w-]*)|(?<number>\b\d+\b)|(?<word>[A-Za-z_][\w-]*)|(?<punct>[^\w\s"']+)|(?<space>\s+)|(?<other>[\s\S])/g,
};

function classifyWord(
  lang: CodeLang,
  word: string,
  next: string,
  nextTwo: string,
): TokenKind | undefined {
  if (KEYWORDS[lang].has(word)) return "keyword";
  if (CONSTANTS.has(word)) return "number";
  if (lang === "bash") return word === "curl" ? "function" : undefined;
  if (/^[A-Z]/.test(word)) return "type";
  if (next === "(") return "function";
  if (lang === "python" && next === "=" && nextTwo !== "==") return "param";
  if (lang === "typescript" && next === ":") return "param";
  return undefined;
}

export function tokenize(code: string, lang: CodeLang): Token[] {
  const tokens: Token[] = [];
  for (const match of code.matchAll(PATTERNS[lang])) {
    const text = match[0];
    const g = match.groups ?? {};
    const end = (match.index ?? 0) + text.length;
    let kind: TokenKind | undefined;
    if (g.comment) kind = "comment";
    else if (g.string || g.url) kind = "string";
    else if (g.flag) kind = "keyword";
    else if (g.number) kind = "number";
    else if (g.word) kind = classifyWord(lang, text, code[end] ?? "", code.slice(end, end + 2));
    else if (g.punct) kind = "punct";
    tokens.push({ text, kind });
  }
  return tokens;
}

/** Tokens split into lines, so each line can be its own block. */
export function highlightLines(code: string, lang: CodeLang): { n: number; tokens: Token[] }[] {
  const lines: { n: number; tokens: Token[] }[] = [{ n: 1, tokens: [] }];
  for (const token of tokenize(code, lang)) {
    const parts = token.text.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) lines.push({ n: lines.length + 1, tokens: [] });
      if (part) lines[lines.length - 1].tokens.push({ text: part, kind: token.kind });
    });
  }
  return lines;
}
