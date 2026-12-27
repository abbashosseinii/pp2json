import React, { useMemo } from 'react';

interface JsonViewerProps {
  text: string;
  highlight?: boolean;
}

type TokenKind = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct' | 'text';

interface Token {
  kind: TokenKind;
  value: string;
}

const JSON_TOKEN_RE =
  /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(\btrue\b|\bfalse\b)|(\bnull\b)|([{}\[\],:])/g;

function tokenizeJsonLine(line: string): Token[] {
  const tokens: Token[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  JSON_TOKEN_RE.lastIndex = 0;
  while ((match = JSON_TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'text', value: line.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      if (match[2] !== undefined) {
        tokens.push({ kind: 'key', value: match[1] });
        tokens.push({ kind: 'punct', value: match[2] });
      } else {
        tokens.push({ kind: 'string', value: match[1] });
      }
    } else if (match[3] !== undefined) {
      tokens.push({ kind: 'number', value: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ kind: 'boolean', value: match[4] });
    } else if (match[5] !== undefined) {
      tokens.push({ kind: 'null', value: match[5] });
    } else if (match[6] !== undefined) {
      tokens.push({ kind: 'punct', value: match[6] });
    }
    lastIndex = JSON_TOKEN_RE.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ kind: 'text', value: line.slice(lastIndex) });
  }
  return tokens;
}

const TOKEN_CLASSES: Record<TokenKind, string> = {
  key: 'text-teal-700 dark:text-teal-300',
  string: 'text-emerald-700 dark:text-emerald-300',
  number: 'text-amber-700 dark:text-amber-300',
  boolean: 'text-sky-700 dark:text-sky-300 font-medium',
  null: 'text-slate-500 dark:text-slate-400 italic',
  punct: 'text-slate-500 dark:text-slate-400',
  text: 'text-slate-800 dark:text-slate-200',
};

export const JsonViewer: React.FC<JsonViewerProps> = ({ text, highlight = true }) => {
  const lines = useMemo(() => text.split('\n'), [text]);

  return (
    <div
      dir="ltr"
      className="overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-6 text-slate-800 dark:border-slate-800 dark:bg-[#090d16] dark:text-slate-200"
    >
      <pre className="m-0 min-w-max">
        {lines.map((line, i) => (
          <div key={i} className="flex">
            <span
              aria-hidden="true"
              className="mr-4 inline-block w-9 shrink-0 select-none text-right text-slate-400 dark:text-slate-600"
            >
              {i + 1}
            </span>
            <span className="whitespace-pre">
              {highlight
                ? tokenizeJsonLine(line).map((tok, j) => (
                    <span key={j} className={TOKEN_CLASSES[tok.kind]}>
                      {tok.value}
                    </span>
                  ))
                : line}
            </span>
          </div>
        ))}
      </pre>
    </div>
  );
};
