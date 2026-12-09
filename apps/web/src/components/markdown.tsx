import Link from "next/link";
import { Fragment, type ReactNode } from "react";

/**
 * Minimal, safe Markdown renderer for assistant answers. It builds React elements (never raw HTML), so model output
 * cannot inject markup. Supports headings, paragraphs, bullet/numbered lists, tables, fenced code, bold, italic,
 * inline code and links (relative or http/https only).
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return <div className={className ?? "space-y-2 text-sm leading-relaxed"}>{blocks(text)}</div>;
}

function blocks(src: string): ReactNode[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.trim().startsWith("```")) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) body.push(lines[i++]!);
      i++;
      out.push(
        <pre key={key++} className="overflow-x-auto rounded-md bg-gray-50 p-3 font-mono text-xs text-ink ring-1 ring-line">
          {body.join("\n")}
        </pre>,
      );
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1]!.length;
      const cls = level <= 2 ? "pt-1 text-[15px] font-semibold text-ink" : "pt-1 text-sm font-semibold text-ink";
      out.push(
        <p key={key++} className={cls} role="heading" aria-level={level + 1}>
          {inline(h[2]!)}
        </p>,
      );
      i++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!)) rows.push(lines[i++]!);
      out.push(<MdTable key={key++} rows={rows} />);
      continue;
    }
    if (/^\s*([-*•])\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•])\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*•])\s+/, ""));
      out.push(
        <ul key={key++} className="list-disc space-y-1 pl-5 marker:text-muted">
          {items.map((t, n) => (
            <li key={n}>{inline(t)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*\d+[.)]\s+/, ""));
      out.push(
        <ol key={key++} className="list-decimal space-y-1 pl-5 marker:text-muted">
          {items.map((t, n) => (
            <li key={n}>{inline(t)}</li>
          ))}
        </ol>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|```|\s*\||\s*[-*•]\s|\s*\d+[.)]\s)/.test(lines[i]!)) para.push(lines[i++]!);
    if (!para.length) para.push(lines[i++]!);
    out.push(<p key={key++}>{para.map((p, n) => <Fragment key={n}>{n > 0 && <br />}{inline(p)}</Fragment>)}</p>);
  }
  return out;
}

function MdTable({ rows }: { rows: string[] }) {
  // Split on unescaped pipes only, so "BC \| Prospecting" stays one cell (GFM escaping).
  const cells = rows.map((r) =>
    r
      .trim()
      .replace(/^\|/, "")
      .replace(/(?<!\\)\|$/, "")
      .split(/(?<!\\)\|/)
      .map((c) => c.trim().replace(/\\\|/g, "|")),
  );
  const isSep = (r: string[]) => r.every((c) => /^:?-{2,}:?$/.test(c));
  const head = cells.length > 1 && isSep(cells[1]!) ? cells[0]! : null;
  const body = head ? cells.slice(2) : cells.filter((r) => !isSep(r));
  const numeric = (s: string) => /^[-+]?[₹$€£]?[\d,.]+[%×x]?$/.test(s.replace(/\s/g, ""));
  return (
    <div className="overflow-x-auto rounded-md ring-1 ring-line">
      <table className="w-full text-xs">
        {head && (
          <thead className="bg-gray-50 text-muted">
            <tr>
              {head.map((c, n) => (
                <th key={n} className="px-2.5 py-1.5 text-left font-medium">
                  {inline(c)}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody className="divide-y divide-line">
          {body.map((r, n) => (
            <tr key={n}>
              {r.map((c, m) => (
                <td key={m} className={numeric(c) ? "px-2.5 py-1.5 text-right tabular-nums" : "px-2.5 py-1.5"}>
                  {inline(c)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;

function inline(text: string): ReactNode[] {
  const parts = text.split(INLINE).filter((p) => p !== "");
  return parts.map((p, n) => {
    if ((p.startsWith("**") && p.endsWith("**")) || (p.startsWith("__") && p.endsWith("__")))
      return (
        <strong key={n} className="font-semibold text-ink">
          {p.slice(2, -2)}
        </strong>
      );
    if (p.startsWith("`") && p.endsWith("`"))
      return (
        <code key={n} className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[0.85em]">
          {p.slice(1, -1)}
        </code>
      );
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(p);
    if (link) {
      const href = link[2]!;
      if (href.startsWith("/"))
        return (
          <Link key={n} href={href} className="font-medium text-brand-600 hover:underline">
            {link[1]}
          </Link>
        );
      if (/^https?:\/\//.test(href))
        return (
          <a key={n} href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-600 hover:underline">
            {link[1]}
          </a>
        );
      return <Fragment key={n}>{link[1]}</Fragment>;
    }
    if ((p.startsWith("*") && p.endsWith("*") && p.length > 2) || (p.startsWith("_") && p.endsWith("_") && p.length > 2)) return <em key={n}>{p.slice(1, -1)}</em>;
    return <Fragment key={n}>{p}</Fragment>;
  });
}
