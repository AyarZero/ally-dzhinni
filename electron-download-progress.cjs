const { subscribe } = require('node:diagnostics_channel');
const { performance } = require('node:perf_hooks');

const downloads = new WeakMap();
const electronArchive = /\belectron-v[^\s/?";]+\.zip\b/i;

function header(headers, name) {
  if (!Array.isArray(headers)) return headers?.[name];
  for (let i = 0; i + 1 < headers.length; i += 2) {
    if (String(headers[i]).toLowerCase() === name) return String(headers[i + 1]);
  }
}

subscribe('undici:request:headers', ({ request, response }) => {
  if (response.statusCode !== 200 || request.method !== 'GET') return;
  const headers = response.headers;
  const file = header(headers, 'content-disposition') || String(request.path).split('?')[0];
  const total = Number(header(headers, 'content-length'));
  if (!electronArchive.test(file) || !Number.isSafeInteger(total) || total <= 0) return;
  downloads.set(request, { total, received: 0, percent: 0, reportedAt: -Infinity });
});

subscribe('undici:request:bodyChunkReceived', ({ request, chunk }) => {
  const progress = downloads.get(request);
  if (!progress) return;
  progress.received += chunk.length;
  const percent = Math.min(100, Math.floor(100 * progress.received / progress.total));
  const now = performance.now();
  if (percent <= progress.percent || (percent < 100 && now - progress.reportedAt < 500)) return;
  progress.percent = percent;
  progress.reportedAt = now;
  process.stdout.write(`@@ELECTRON ${percent}\n`);
});
