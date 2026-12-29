import type {} from 'remark-parse';
import type { State, Tokenizer } from 'micromark-util-types';
import type { Processor } from 'unified';
import { localFilePathFromHref } from './file-utils';

export const citationPrefix = ':codex-file-citation{';

declare module 'micromark-util-types' {
  interface TokenTypeMap { codexFileCitation: 'codexFileCitation' }
}

// Read the directive as one inline token. Markdown escapes, emphasis and GFM
// autolinks must not rewrite filenames. Code blocks and code spans stay literal.
const tokenize: Tokenizer = (effects, ok, nok) => {
  let length = 0, quoted = false, escaped = false;
  const read: State = code => {
    if (code === null || code < 0 || length >= 8192) return nok(code);
    if (length < citationPrefix.length && code !== citationPrefix.charCodeAt(length)) return nok(code);
    if (length++ === 0) effects.enter('codexFileCitation');
    effects.consume(code);
    if (!quoted && code === 125) { // closing brace
      effects.exit('codexFileCitation');
      return ok;
    }
    if (!escaped && code === 34) quoted = !quoted;
    escaped = !escaped && code === 92;
    return read;
  };
  return read;
};

export function remarkFileCitations(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push({ text: { 58: { tokenize } } });
  (data.fromMarkdownExtensions ??= []).push({
    enter: {
      codexFileCitation(token) {
        const linked = this.stack.some(node => node.type === 'link' || node.type === 'linkReference');
        this.enter({
          type: 'inlineCode', value: this.sliceSerialize(token),
          data: { hName: 'span', hProperties: linked ? {} : { className: ['codex-file-citation'] } },
        }, token);
      },
    },
    exit: { codexFileCitation(token) { this.exit(token); } },
  });
}

function citationPath(value: string, cwd?: string) {
  if (!value.trim() || /[\u0000-\u001f\u007f]/.test(value) || /[\\/]$/.test(value)) return null;
  if (/^file:\/\//i.test(value)) {
    const path = localFilePathFromHref(value);
    return path && !/^[\\/]{2}|[\u0000-\u001f\u007f]/.test(path) ? path : null;
  }
  // A path attribute is literal, not a URL. Preserve #, % and ? in filenames.
  if (/^\/?[A-Za-z]:[\\/]/.test(value)) return value.replace(/^\//, '').replace(/\//g, '\\');
  if (/^[\\/]{2}|^\\|^[A-Za-z][\w+.-]*:/.test(value)) return null;
  if (value.startsWith('/')) return value;
  if (!cwd) return null;
  const directory = cwd.replace(/^\\\\\?\\(?=[A-Za-z]:[\\/])/, '').replace(/[\\/]?$/, '/');
  if (/^\/(?![\\/])/.test(directory)) return directory + value;
  return /^[A-Za-z]:[\\/]/.test(directory) ? (directory + value).replace(/\//g, '\\') : null;
}

export function parseFileCitation(raw: string, cwd?: string) {
  if (!raw.startsWith(citationPrefix) || !raw.endsWith('}')) return null;
  const attrs = new Map<string, string>();
  const attribute = /([a-zA-Z_][\w-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|(\d+))(?=\s|$)/y;
  const body = raw.slice(citationPrefix.length, -1).trim();
  let cursor = 0;
  while (cursor < body.length) {
    attribute.lastIndex = cursor;
    const match = attribute.exec(body);
    if (!match || attrs.has(match[1])) return null;
    attrs.set(match[1], (match[2] ?? match[3]).replace(/\\(["\\])/g, '$1'));
    cursor = attribute.lastIndex;
    while (/\s/.test(body.charAt(cursor))) cursor++;
  }
  const path = citationPath(attrs.get('path') ?? '', cwd);
  if (!path) return null;
  const source = attrs.get('purpose') === 'source';
  const location = source ? [attrs.get('sheet'), attrs.get('range')].filter(Boolean).join(' · ') : '';
  return { path, source, location };
}
