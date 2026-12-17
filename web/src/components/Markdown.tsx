// A small Markdown renderer for the report: headings, paragraphs, lists, bold and inline code. Text is rendered as
// React text nodes, never as HTML, so nothing in a recording can inject markup.
import type { ReactNode } from "react";

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    return part;
  });
}

export function MarkdownBlock({ source }: { source: string }) {
  const lines = source.split("\n");
  const out: ReactNode[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(<p key={out.length}>{inline(para.join(" "))}</p>);
    if (list.length) out.push(<ul key={out.length}>{list.map((item, i) => <li key={i}>{inline(item)}</li>)}</ul>);
    para = [];
    list = [];
  };
  for (const line of lines) {
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1]!.length;
      const Tag = (["h1", "h2", "h3", "h4"] as const)[level - 1]!;
      out.push(<Tag key={out.length}>{inline(heading[2]!)}</Tag>);
    } else if (item) {
      if (para.length) flush();
      list.push(item[1]!);
    } else if (line.trim() === "") {
      flush();
    } else {
      if (list.length) flush();
      para.push(line.trim());
    }
  }
  flush();
  return <>{out}</>;
}
