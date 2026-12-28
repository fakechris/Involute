export interface SlackRichTextStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
}

export interface SlackRichTextInlineElement {
  type: string;
  text?: string;
  url?: string;
  user_id?: string;
  channel_id?: string;
  name?: string;
  range?: string;
  style?: SlackRichTextStyle;
}

export interface SlackRichTextSubElement {
  type: string;
  elements?: SlackRichTextInlineElement[] | SlackRichTextSubElement[];
  style?: 'bullet' | 'ordered';
  indent?: number;
  border?: number;
}

export interface SlackRichTextBlock {
  type: 'rich_text';
  elements?: SlackRichTextSubElement[];
}

function applyInlineStyle(raw: string, style?: SlackRichTextStyle): string {
  if (!style || !raw) return raw;
  // Preserve leading/trailing whitespace outside Markdown delimiters.
  const match = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const lead = match?.[1] ?? '';
  const core = match?.[2] ?? raw;
  const trail = match?.[3] ?? '';
  if (!core) return raw;

  let out = core;
  if (style.code) {
    out = out.includes('`') ? `\`\` ${out} \`\`` : `\`${out}\``;
  } else {
    if (style.bold) out = `**${out}**`;
    if (style.italic) out = `*${out}*`;
    if (style.strike) out = `~~${out}~~`;
  }
  return `${lead}${out}${trail}`;
}

function renderInlineElements(elements: SlackRichTextInlineElement[] | undefined): string {
  if (!Array.isArray(elements)) return '';
  return elements
    .map((el) => {
      if (!el || typeof el !== 'object') return '';
      switch (el.type) {
        case 'text':
          return applyInlineStyle(el.text ?? '', el.style);
        case 'link': {
          const url = el.url ?? '';
          const label = el.text?.trim();
          const rendered = label && label !== url ? `[${label}](${url})` : url;
          return applyInlineStyle(rendered, el.style);
        }
        case 'user':
          return el.user_id ? `<@${el.user_id}>` : '';
        case 'channel':
          return el.channel_id ? `<#${el.channel_id}>` : '';
        case 'emoji':
          return el.name ? `:${el.name}:` : '';
        case 'broadcast':
          return el.range ? `@${el.range}` : '';
        default:
          return el.text ?? '';
      }
    })
    .join('');
}

function renderSubElement(sub: SlackRichTextSubElement): string {
  if (!sub || typeof sub !== 'object') return '';
  switch (sub.type) {
    case 'rich_text_section':
      return renderInlineElements(sub.elements as SlackRichTextInlineElement[] | undefined);
    case 'rich_text_preformatted': {
      const code = renderInlineElements(sub.elements as SlackRichTextInlineElement[] | undefined);
      return `\`\`\`\n${code}\n\`\`\``;
    }
    case 'rich_text_quote': {
      const text = renderInlineElements(sub.elements as SlackRichTextInlineElement[] | undefined);
      return text
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    }
    case 'rich_text_list': {
      const items = Array.isArray(sub.elements) ? (sub.elements as SlackRichTextSubElement[]) : [];
      const indent = '  '.repeat(Math.max(0, sub.indent ?? 0));
      const isOrdered = sub.style === 'ordered';
      return items
        .map((item, idx) => {
          const content = renderSubElement(item).trim();
          const prefix = isOrdered ? `${idx + 1}. ` : '- ';
          return `${indent}${prefix}${content}`;
        })
        .join('\n');
    }
    default:
      return renderInlineElements(sub.elements as SlackRichTextInlineElement[] | undefined);
  }
}

/**
 * Convert a Slack `rich_text` block (from `rich_text_input` or message `blocks`)
 * into clean GitHub-flavored Markdown.
 */
export function slackRichTextToMarkdown(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value
      .filter((b): b is SlackRichTextBlock => Boolean(b && typeof b === 'object' && (b as { type?: string }).type === 'rich_text'))
      .map((b) => slackRichTextToMarkdown(b))
      .filter(Boolean)
      .join('\n\n')
      .trim();
  }
  const block = value as SlackRichTextBlock;
  if (block.type !== 'rich_text' || !Array.isArray(block.elements)) {
    return '';
  }
  return block.elements
    .map((sub) => renderSubElement(sub))
    .filter((part) => part.length > 0)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Build a Slack `rich_text` object suitable for `rich_text_input.initial_value`
 * from plain text or Markdown.
 */
export function textToSlackRichText(text: string): SlackRichTextBlock | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  return {
    type: 'rich_text',
    elements: [
      {
        type: 'rich_text_section',
        elements: [{ type: 'text', text: trimmed.slice(0, 2900) }],
      },
    ],
  };
}

/**
 * Read a Slack modal input state value whether it came from a `rich_text_input`
 * (`rich_text_value`) or a legacy `plain_text_input` (`value`).
 */
export function extractSlackInputMarkdown(
  fieldState: { value?: string | null; rich_text_value?: unknown } | undefined,
): string {
  if (!fieldState) return '';
  if (fieldState.rich_text_value) {
    const md = slackRichTextToMarkdown(fieldState.rich_text_value);
    if (md) return md;
  }
  return (fieldState.value ?? '').trim();
}
