import React from 'react';

/**
 * Safely renders structured plain-text / markdown-style blog content as React elements
 * without ever using dangerouslySetInnerHTML or raw HTML injection.
 *
 * Supported syntax:
 * - `## Heading` (section heading)
 * - `### Subheading` (sub-section heading)
 * - `- Item` or `* Item` (unordered bullet list)
 * - `1. Item` (ordered numbered list)
 * - `> Quote` (callout / blockquote)
 * - `**bold text**` (inline emphasis)
 * - Blank lines separate paragraphs
 */

function renderInlineFormatting(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-[#072B57]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function renderBlogContent(rawContent: string): React.ReactNode {
  const content = String(rawContent || '').replace(/\r\n/g, '\n').trim();
  if (!content) return null;

  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i].trim();

    if (!line) {
      i += 1;
      continue;
    }

    // Heading H2: ## ...
    if (line.startsWith('## ')) {
      blocks.push(
        <h2
          key={`h2-${blockKey++}`}
          className="text-xl sm:text-2xl font-extrabold text-[#072B57] tracking-tight pt-4 pb-1"
        >
          {renderInlineFormatting(line.slice(3).trim())}
        </h2>
      );
      i += 1;
      continue;
    }

    // Heading H3: ### ...
    if (line.startsWith('### ')) {
      blocks.push(
        <h3
          key={`h3-${blockKey++}`}
          className="text-lg font-bold text-[#072B57] pt-3 pb-0.5"
        >
          {renderInlineFormatting(line.slice(4).trim())}
        </h3>
      );
      i += 1;
      continue;
    }

    // Blockquote: > ...
    if (line.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2).trim());
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${blockKey++}`}
          className="border-l-4 border-[#FF6B00] bg-orange-50/50 rounded-r-xl px-4 py-3 text-slate-700 italic text-sm sm:text-base leading-relaxed"
        >
          {renderInlineFormatting(quoteLines.join(' '))}
        </blockquote>
      );
      continue;
    }

    // Bullet list: - ... or * ... or • ...
    if (/^[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, '').trim());
        i += 1;
      }
      blocks.push(
        <ul
          key={`ul-${blockKey++}`}
          className="list-disc pl-5 space-y-2 text-slate-700 text-sm sm:text-base leading-relaxed marker:text-[#FF6B00]"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineFormatting(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list: 1. ...
    if (/^\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, '').trim());
        i += 1;
      }
      blocks.push(
        <ol
          key={`ol-${blockKey++}`}
          className="list-decimal pl-5 space-y-2 text-slate-700 text-sm sm:text-base leading-relaxed marker:font-bold marker:text-[#072B57]"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineFormatting(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Standard paragraph (collect consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('## ') &&
      !lines[i].trim().startsWith('### ') &&
      !lines[i].trim().startsWith('> ') &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }

    blocks.push(
      <p
        key={`p-${blockKey++}`}
        className="text-slate-700 text-sm sm:text-base leading-relaxed"
      >
        {renderInlineFormatting(paraLines.join(' '))}
      </p>
    );
  }

  return <div className="space-y-4">{blocks}</div>;
}

export function estimateReadTime(content: string): string {
  const words = String(content || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const mins = Math.max(1, Math.ceil(words / 200));
  return `${mins} min read`;
}
