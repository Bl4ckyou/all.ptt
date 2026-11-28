import { segmentText } from '@ptt/core';
import { el } from './dom.js';

const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

function trimUrl(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';

  while (/[.,;:!?]$/.test(url)) {
    trailing = `${url.slice(-1)}${trailing}`;
    url = url.slice(0, -1);
  }

  while (url.length > 0 && PAIRS[url.slice(-1)] !== undefined) {
    const close = url.slice(-1);
    const open = PAIRS[close];
    const opens = (url.match(new RegExp(`\\${open}`, 'g')) ?? []).length;
    const closes = (url.match(new RegExp(`\\${close}`, 'g')) ?? []).length;
    if (closes <= opens) break;
    trailing = `${close}${trailing}`;
    url = url.slice(0, -1);
  }

  return { url, trailing };
}

/** Render a description with clickable links and visible technical tokens. */
export function descriptionNodes(text: string): Node[] {
  const nodes: Node[] = [];

  for (const segment of segmentText(text)) {
    if (segment.kind === 'text') {
      nodes.push(document.createTextNode(segment.text));
      continue;
    }

    if (segment.kind === 'url') {
      const { url, trailing } = trimUrl(segment.text);
      if (!url) {
        nodes.push(document.createTextNode(segment.text));
        continue;
      }
      nodes.push(
        el('a', {
          class: 'setting-link',
          text: url,
          attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' },
        }),
      );
      if (trailing) nodes.push(document.createTextNode(trailing));
      continue;
    }

    const code =
      segment.kind === 'code'
        ? segment.text.replace(/^`|`$/g, '')
        : segment.kind === 'value'
          ? segment.text.replace(/^["']|["']$/g, '')
          : segment.text;
    nodes.push(el('code', { class: 'setting-code', text: code }));
  }

  return nodes;
}
