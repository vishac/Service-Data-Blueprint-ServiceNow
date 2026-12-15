import React from 'react';
import { ExternalLink } from 'lucide-react';

/**
 * Minimal, dependency-free Markdown renderer for the Training Center.
 * Supports what the research document uses: ## / ### headings, paragraphs,
 * bullet and numbered lists, pipe tables, **bold**, [links](url) and the
 * [Certain] / [Likely] / [Guessing] confidence tags (rendered as badges).
 */

export interface MdSection {
  id: string;
  title: string;
  body: string; // raw markdown without the "## " heading line
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Undo the escapes the source export adds (\_ \[ \] &#91;). */
function unescapeMd(text: string): string {
  return text
    .replace(/\\([_[\]*|#])/g, '$1')
    .replace(/&#91;/g, '[')
    .replace(/&#93;/g, ']');
}

export function splitSections(markdown: string): { title: string; meta: string; sections: MdSection[] } {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let title = '';
  const metaLines: string[] = [];
  const sections: MdSection[] = [];
  let current: MdSection | null = null;

  for (const line of lines) {
    if (line.startsWith('# ') && !title) {
      title = unescapeMd(line.slice(2).trim());
      continue;
    }
    if (line.startsWith('## ')) {
      const t = unescapeMd(line.slice(3).trim());
      current = { id: slugify(t), title: t, body: '' };
      sections.push(current);
      continue;
    }
    if (current) current.body += line + '\n';
    else if (line.trim()) metaLines.push(line.trim());
  }
  return { title, meta: metaLines.join(' '), sections };
}

const CONFIDENCE_STYLES: Record<string, string> = {
  Certain: 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-border-strong)]',
  Likely: 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[var(--color-border-default)]',
  Guessing: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border-[var(--color-border-default)]',
};

export const ConfidenceBadge: React.FC<{ level: string }> = ({ level }) => (
  <span
    className={`inline-flex items-center px-1.5 py-px mx-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide align-middle ${
      CONFIDENCE_STYLES[level] || ''
    }`}
  >
    {level}
  </span>
);

/** Render inline markdown: links, bold, confidence tags. */
export function renderInline(raw: string, keyPrefix = 'i'): React.ReactNode[] {
  const text = unescapeMd(raw);
  const out: React.ReactNode[] = [];
  const pattern = /\[(Certain|Likely|Guessing)\]|\[([^\]]+)\]\(((?:https?:\/\/|#|\/)[^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = pattern.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyPrefix}-${n++}`;
    if (m[1]) {
      out.push(<ConfidenceBadge key={key} level={m[1]} />);
    } else if (m[2] && m[3]) {
      const href = m[3];
      const isInternal = href.startsWith('#');
      out.push(
        <a
          key={key}
          href={href}
          target={isInternal ? undefined : '_blank'}
          rel={isInternal ? undefined : 'noopener noreferrer'}
          onClick={
            isInternal
              ? (e) => {
                  e.preventDefault();
                  const targetId = href.replace(/^#/, '');
                  const el = document.getElementById(targetId) || document.getElementById(`training-${targetId}`);
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              : undefined
          }
          className="text-[var(--color-link)] underline underline-offset-2 hover:opacity-80 inline-flex items-center gap-0.5 font-medium"
        >
          <span>{m[2]}</span>
          {!isInternal && <ExternalLink className="w-3 h-3 inline shrink-0" />}
        </a>,
      );
    } else if (m[4]) {
      out.push(
        <strong key={key} className="font-semibold text-[var(--color-text-primary)]">
          {m[4]}
        </strong>,
      );
    }
    last = pattern.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function splitRow(line: string): string[] {
  // Split on unescaped pipes only.
  const cells: string[] = [];
  let cur = '';
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

/** Render a block of markdown (one section body). */
export const MarkdownBlock: React.FC<{ markdown: string }> = ({ markdown }) => {
  const lines = markdown.split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let k = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // H3
    if (trimmed.startsWith('### ')) {
      nodes.push(
        <h4 key={k++} className="text-sm font-bold text-[var(--color-text-primary)] mt-6 mb-2">
          {renderInline(trimmed.slice(4), `h${k}`)}
        </h4>,
      );
      i++;
      continue;
    }

    // Table
    if (trimmed.startsWith('|') && lines[i + 1]?.trim().match(/^\|?\s*:?-{3,}/)) {
      const header = splitRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      nodes.push(
        <div key={k++} className="my-4 overflow-x-auto rounded-xl border border-[var(--color-border-default)]">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-[var(--color-bg-subtle)]">
              <tr>
                {header.map((h, hi) => (
                  <th
                    key={hi}
                    className="text-left font-semibold text-[var(--color-text-primary)] px-3 py-2 border-b border-[var(--color-border-default)] whitespace-nowrap"
                  >
                    {renderInline(h, `th${k}-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="even:bg-[var(--color-bg-subtle)]/40 align-top">
                  {r.map((c, ci) => (
                    <td
                      key={ci}
                      className={`px-3 py-2 border-b border-[var(--color-border-default)] text-[var(--color-text-secondary)] leading-relaxed ${
                        ci === 0
                          ? c.length <= 4
                            ? 'font-mono text-[11px] text-[var(--color-text-primary)] whitespace-nowrap'
                            : 'font-semibold text-[var(--color-text-primary)] min-w-[9rem]'
                          : 'min-w-[8rem]'
                      }`}
                    >
                      {renderInline(c, `td${k}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Lists (bullets or numbered)
    const isBullet = /^[-*] /.test(trimmed);
    const isNumbered = /^\d+\. /.test(trimmed);
    if (isBullet || isNumbered) {
      const items: string[] = [];
      while (i < lines.length) {
        const t = lines[i].trim();
        if (isBullet && /^[-*] /.test(t)) items.push(t.replace(/^[-*] /, ''));
        else if (isNumbered && /^\d+\. /.test(t)) items.push(t.replace(/^\d+\. /, ''));
        else break;
        i++;
      }
      const ListTag = isNumbered ? 'ol' : 'ul';
      nodes.push(
        <ListTag
          key={k++}
          className={`my-3 space-y-2 pl-5 text-sm text-[var(--color-text-secondary)] leading-relaxed ${
            isNumbered ? 'list-decimal' : 'list-disc'
          } marker:text-[var(--color-action-primary)]`}
        >
          {items.map((it, ii) => (
            <li key={ii}>{renderInline(it, `li${k}-${ii}`)}</li>
          ))}
        </ListTag>,
      );
      continue;
    }

    // Paragraph: gather consecutive plain lines
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('|') &&
      !lines[i].trim().startsWith('### ') &&
      !/^([-*]|\d+\.) /.test(lines[i].trim())
    ) {
      para.push(lines[i].trim());
      i++;
    }
    nodes.push(
      <p key={k++} className="my-3 text-sm text-[var(--color-text-secondary)] leading-relaxed">
        {renderInline(para.join(' '), `p${k}`)}
      </p>,
    );
  }

  return <>{nodes}</>;
};
