import type { ServerResponse } from 'node:http';

// Only the empty renderer crosses HTTP. The parent sends the file directly to
// this opaque-origin frame; the relay never receives the decrypted HTML.
export function serveHtmlPreview(response: ServerResponse, headOnly: boolean, extensionOrigins: readonly string[]) {
  const body = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><script>
addEventListener('message', function receive(event) {
  if (event.source !== parent || event.data?.type !== 'anywhere.html-preview'
      || typeof event.data.html !== 'string' || event.data.html.length > 4194304 || !event.ports[0]) return;
  removeEventListener('message', receive);
  const port = event.ports[0];
  document.open();
  document.write(event.data.html);
  document.close();
  document.addEventListener('click', function(event) {
    if (!event.isTrusted) return;
    const link = event.target.closest?.('a[data-anywhere-link]');
    if (!link) return;
    event.preventDefault();
    port.postMessage({ type: 'link', id: Number(link.dataset.anywhereLink) });
  });
  const gallery = new Map(event.data.gallery || []);
  const loaded = new Map();
  port.onmessage = function(event) {
    if (event.data?.type !== 'image' || !Number.isInteger(event.data.id)
        || typeof event.data.url !== 'string' || !/^data:image\\/(png|jpeg|webp);base64,/.test(event.data.url)) return;
    loaded.set(event.data.id, event.data.url);
    document.querySelectorAll('img[data-anywhere-image="' + event.data.id + '"]').forEach(img => { img.src = event.data.url; });
  };
  function reveal(img) {
    const id = Number(img.dataset.anywhereImage);
    if (!Number.isInteger(id)) return;
    if (loaded.has(id)) img.src = loaded.get(id);
    else port.postMessage({ type: 'image', id });
  }
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(function(entries) {
    entries.forEach(function(entry) {
      if (!entry.isIntersecting) return;
      observer.unobserve(entry.target);
      reveal(entry.target);
    });
  }, { rootMargin: '400px' });
  function watch(img) {
    if (img.hasAttribute('src')) {
      const id = gallery.get(img.getAttribute('src'));
      if (id === undefined) {
        delete img.dataset.anywhereImage;
        return;
      }
      img.dataset.anywhereImage = String(id);
    }
    if (!img.hasAttribute('data-anywhere-image')) return;
    if (observer) observer.observe(img);
    else reveal(img);
  }
  document.querySelectorAll('img').forEach(watch);
  if (gallery.size) {
    new MutationObserver(function(records) {
      for (const record of records) {
        if (record.type === 'attributes' && record.target.matches('img')) watch(record.target);
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches('img')) watch(node);
          node.querySelectorAll('img').forEach(watch);
        }
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
  }
});
</script></body></html>`;
  response.removeHeader('x-frame-options');
  response.setHeader('content-security-policy', [
    "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
    'img-src data: blob:', 'font-src data:', "connect-src 'none'",
    "object-src 'none'", "base-uri 'none'", "form-action 'none'", 'sandbox allow-scripts',
    `frame-ancestors 'self'${extensionOrigins.length ? ` ${extensionOrigins.join(' ')}` : ''}`,
  ].join('; '));
  response.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  response.end(headOnly ? '' : body);
}
