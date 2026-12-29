import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseHTML } from 'linkedom';
import { parseFileCitation } from '../web/src/file-citation.js';
import { historyItems } from '../web/src/history-utils.js';
import { MessageBubble } from '../web/src/message-bubble.js';
import { MessageMarkdown } from '../web/src/message-markdown.js';

const deck = ':codex-file-citation{path="C:/work/.codex/outputs/总结 #1 (新版) 50%.pptx" purpose="output"}';
const notes = ':codex-file-citation{path="C:/work/.codex/outputs/说明.md" artifact_kind="document" purpose="output"}';
const source = ':codex-file-citation{path="/data/统计.xlsx" artifact_kind="spreadsheet" purpose="source" sheet="收入" range="B2:D8"}';

function render(text: string, filePreview = false) {
  return renderToStaticMarkup(createElement(MessageMarkdown, {
    text, filePreview, onDownloadFile() {}, onDownloadOriginal() {},
  }));
}

test('file citations keep literal paths, including Markdown punctuation, escapes and URL characters', () => {
  assert.equal(parseFileCitation(deck)?.path, 'C:\\work\\.codex\\outputs\\总结 #1 (新版) 50%.pptx');
  for (const [input, path] of [
    ['D:\\new\\test.md', 'D:\\new\\test.md'],
    ['D:\\\\new\\\\test.md', 'D:\\new\\test.md'],
    ['file:///D:/out/report%20x.md', 'D:\\out\\report x.md'],
    ['docs/notes%20#2.md', 'D:\\work\\docs\\notes%20#2.md'],
    ['/tmp/_name_/a{b}#c?.md', '/tmp/_name_/a{b}#c?.md'],
  ]) {
    const tag = ':codex-file-citation{purpose="output" path="' + input + '"}';
    assert.equal(parseFileCitation(tag, '\\\\?\\D:\\work')?.path, path);
  }
  assert.equal(parseFileCitation(':codex-file-citation{path="out/doc.md"}', '/srv')?.path, '/srv/out/doc.md');
  assert.equal(parseFileCitation(':codex-file-citation{path="out/doc.md"}'), null);
});

test('unsupported paths, duplicate attributes, literal examples and partial replies do not create file actions', () => {
  for (const input of ['//host/share', '\\\\host\\share', 'file://other/f.txt', 'https://example.org/a', 'data:text/plain,x',
    'javascript:alert(1)', '', 'C:/a\u0000b.txt', '/tmp/']) {
    assert.equal(parseFileCitation(':codex-file-citation{path="' + input + '"}', 'D:\\work'), null);
  }
  for (const text of [deck.slice(0, -1), ':codex-file-citation{path="/a" path="/b"}', ':codex-file-citation{path="/a" bad}',
    '\x60' + deck + '\x60', '~~~md\n' + deck + '\n~~~', '[' + deck + '](https://example.org)', '\\' + deck]) {
    assert.doesNotMatch(render(text), /file-citation-download/, text);
  }
  assert.doesNotMatch(render(deck, true), /file-citation-download/);
  const user = renderToStaticMarkup(createElement(MessageBubble, {
    item: { id: 'u', kind: 'user', text: deck }, onDownloadFile() {}, onReadVisualization: async () => '',
  }));
  assert.doesNotMatch(user, /file-citation-download/);
});

test('adjacent outputs and sheet references coexist with ordinary Markdown and links', () => {
  const html = render('**已生成** ' + deck + notes + '\n\n来源 ' + source
    + ' [link](https://example.org) :codex-file-citation{path="/x/_a_/[v](2026) &amp; {b}.zip"}');
  assert.doesNotMatch(html, /codex-file-citation|\.codex\/outputs|\/data\/|\/x\//);
  const { document } = parseHTML(html);
  assert.equal(document.querySelectorAll('.file-citation-download').length, 4);
  assert.equal(document.querySelectorAll('a').length, 1);
  assert.equal(document.querySelector('strong')?.textContent, '已生成');
  assert.match(document.querySelector('small')!.textContent, /收入 · B2:D8/);
  assert.equal(document.querySelectorAll('.file-citation')[3].getAttribute('aria-label'), '[v](2026) &amp; {b}.zip');
});

test('replayed and live assistant citations preview on demand and download the original independently', async () => {
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const saved = keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  for (const [key, value] of [['window', window], ['document', document], ['IS_REACT_ACT_ENVIRONMENT', true]] as const) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const root = createRoot(document.getElementById('root')!);
  const click = async (selector: string, index = 0) => act(async () => {
    const element = document.querySelectorAll(selector)[index];
    assert.ok(element, selector);
    element.dispatchEvent(new window.Event('click', { bubbles: true }));
  });
  const reads: string[] = [], downloads: string[] = [];
  const props = {
    onReadVisualization: async () => '',
    onDownloadFile: (path: string) => { downloads.push(path); },
    onReadTextFile: async (path: string) => {
      reads.push(path);
      return { name: '说明.md', content: '# 说明', size: 8, kind: 'markdown' as const, language: 'markdown' };
    },
  };
  try {
    const [item] = historyItems([{ id: 'turn', items: [
      { type: 'agentMessage', phase: 'final_answer', text: deck + '\n\n' + notes },
    ] }], 'rolloutPage');
    await act(async () => root.render(createElement(MessageBubble, { ...props, item })));
    assert.equal(document.querySelectorAll('.file-citation-preview').length, 1);
    assert.deepEqual([reads, downloads], [[], []]);
    await click('.file-citation-download');
    await click('.file-citation-download', 1);
    assert.deepEqual(downloads, [parseFileCitation(deck)!.path, parseFileCitation(notes)!.path]);
    assert.deepEqual(reads, []);
    await click('.file-citation-preview');
    assert.equal(document.querySelector('.markdown-preview-content h1')?.textContent, '说明');
    assert.deepEqual(reads, [parseFileCitation(notes)!.path]);
    await click('[aria-label="关闭预览"]');
    await act(async () => root.render(createElement(MessageBubble, {
      ...props, active: true, item: { id: 'live', kind: 'progress', text: source },
    })));
    await click('.progress-markdown .file-citation-download');
    assert.equal(downloads.at(-1), '/data/统计.xlsx');
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
