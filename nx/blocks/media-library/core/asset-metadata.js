// Editable asset metadata (title, alt text, description, tags), stored as DA structured content.
// Each file in DA gets one document next to it: /assets/beach.png -> /assets/beach-png.html,
// schema "asset". The HTML is the structured content wire format of @adobe/da-sc-sdk, so the
// documents also open in the da.live form editor and can be delivered as JSON.

import { MEDIA_UNDERSCORE_PREFIX } from './constants.js';
import { getOriginalPaths } from './files.js';
import { isDeliveryStandaloneUrl } from './urls.js';

export const ASSET_SCHEMA = 'asset';
export const SCHEMA_FOLDER = '/.da/forms/schemas';
export const META_FIELDS = ['title', 'alt', 'description', 'tags'];
const SHARED_METADATA = 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0';

export const ASSET_SCHEMA_JSON = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Asset',
  type: 'object',
  properties: {
    metadata: { title: 'Metadata', $ref: SHARED_METADATA },
    data: {
      type: 'object',
      title: 'Asset metadata',
      required: ['path'],
      properties: {
        path: {
          type: 'string', title: 'Asset', description: 'The asset this metadata describes.', readOnly: true,
        },
        title: { type: 'string', title: 'Title' },
        alt: { type: 'string', title: 'Alt text', description: 'Default alt text when the asset is inserted into a page.' },
        description: { type: 'string', title: 'Description', 'x-semantic-type': 'long-text' },
        tags: { type: 'array', title: 'Tags', items: { type: 'string', title: 'Tag' } },
      },
    },
  },
  required: ['metadata', 'data'],
};

const FILE_PATH = /^\/[^?#]*[^/]\.[a-z0-9]+$/i;

// The DA source path of a media item, or '' when it has none (external media, embeds).
export function getAssetSourcePath(media, org, repo) {
  if (!media?.url) return '';
  if (isDeliveryStandaloneUrl(media.url, org, repo)) {
    try {
      const { pathname } = new URL(media.url, 'https://invalid.local');
      const path = decodeURIComponent(pathname);
      const name = path.split('/').pop();
      if (FILE_PATH.test(path) && !name.startsWith(MEDIA_UNDERSCORE_PREFIX)) return path;
    } catch {
      /* fall back to the original paths */
    }
  }
  let paths = [];
  try {
    paths = getOriginalPaths(media.originalPath);
  } catch {
    return '';
  }
  return paths.find((path) => FILE_PATH.test(path)) || '';
}

export function metaDocPath(assetPath) {
  const slash = assetPath.lastIndexOf('/');
  const name = assetPath.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? `-${name.slice(dot + 1).toLowerCase()}` : '';
  return `${assetPath.slice(0, slash)}/${stem}${ext}.html`;
}

export function parseTags(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(list.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean))];
}

export function normalizeMeta(data = {}) {
  return {
    title: String(data.title || '').trim(),
    alt: String(data.alt || '').trim(),
    description: String(data.description || '').trim(),
    tags: parseTags(data.tags),
  };
}

const isEmpty = (value) => (Array.isArray(value) ? !value.length : !String(value ?? '').trim());

export const hasMeta = (meta) => !!meta && META_FIELDS.some((field) => !isEmpty(meta[field]));

const escapeText = (value) => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const row = (key, cell) => `<div><div><h3>${key}</h3></div><div>${cell}</div></div>`;

// Byte-identical to convertJsonToHtml of @adobe/da-sc-sdk for flat values and string lists.
export function toStructuredHtml(schemaName, data) {
  const rows = Object.entries(data)
    .filter(([, value]) => !isEmpty(value))
    .map(([key, value]) => row(key, Array.isArray(value)
      ? `<ul>${value.map((v) => `<li>${escapeText(v)}</li>`).join('')}</ul>`
      : `<p>${escapeText(value)}</p>`))
    .join('');
  const form = `<div class="da-form">${row('x-schema-name', `<p>${schemaName}</p>`)}</div>`;
  return `<body><header></header><main><div>${form}<div class="${schemaName}">${rows}</div></div></main><footer></footer></body>`;
}

const rowsOf = (block) => [...(block?.children || [])]
  .map((r) => [r.children[0]?.textContent.trim(), r.children[1]])
  .filter(([key, cell]) => key && cell);

export function fromStructuredHtml(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const form = doc.querySelector('.da-form');
  const schemaName = rowsOf(form).find(([key]) => key === 'x-schema-name')?.[1].textContent.trim();
  if (!schemaName) return null;
  const block = [...form.parentElement.children]
    .find((el) => el !== form && el.classList.contains(schemaName));
  const data = {};
  rowsOf(block).forEach(([key, cell]) => {
    const list = cell.querySelector('ul, ol');
    data[key] = list
      ? [...list.querySelectorAll('li')].map((li) => li.textContent.trim()).filter(Boolean)
      : [...cell.querySelectorAll('p')].map((p) => p.textContent).join('\n') || cell.textContent;
  });
  return { schemaName, data };
}

const schemaHtml = () => `<body><header></header><main><div><pre><code>${escapeText(JSON.stringify(ASSET_SCHEMA_JSON, null, 2))}</code></pre></div></main><footer></footer></body>`;

async function defaultFetch() {
  const [{ daFetch }, { DA_ADMIN }] = await Promise.all([
    import('./ims-adapter.js'),
    import('../../../utils/utils.js'),
  ]);
  return { fetchFn: daFetch, origin: DA_ADMIN };
}

async function client(opts) {
  if (opts?.fetchFn) return { fetchFn: opts.fetchFn, origin: opts.origin || 'https://admin.da.live' };
  return defaultFetch();
}

const sourceUrl = (origin, org, repo, path) => `${origin}/source/${org}/${repo}${path}`;

async function save(fetchFn, url, html) {
  const body = new FormData();
  body.append('data', new Blob([html], { type: 'text/html' }));
  const resp = await fetchFn(url, { method: 'POST', body });
  if (!resp.ok) throw new Error(`Could not save metadata (${resp.status})`);
}

// Null when the asset has no metadata document yet.
export async function readAssetMeta(org, repo, assetPath, opts) {
  const { fetchFn, origin } = await client(opts);
  const resp = await fetchFn(sourceUrl(origin, org, repo, metaDocPath(assetPath)), { cache: 'no-store' });
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`Could not read metadata (${resp.status})`);
  const parsed = fromStructuredHtml(await resp.text());
  return parsed?.schemaName === ASSET_SCHEMA ? normalizeMeta(parsed.data) : null;
}

let schemaChecked;

async function ensureSchema(fetchFn, origin, org, repo) {
  const key = `${org}/${repo}`;
  if (schemaChecked === key) return;
  const url = sourceUrl(origin, org, repo, `${SCHEMA_FOLDER}/${ASSET_SCHEMA}.html`);
  const resp = await fetchFn(url, { method: 'HEAD', cache: 'no-store' });
  if (resp.status === 404) await save(fetchFn, url, schemaHtml());
  schemaChecked = key;
}

// Writes the metadata document, or deletes it when every field is empty.
export async function writeAssetMeta(org, repo, assetPath, meta, opts) {
  const { fetchFn, origin } = await client(opts);
  const url = sourceUrl(origin, org, repo, metaDocPath(assetPath));
  const clean = normalizeMeta(meta);
  if (!hasMeta(clean)) {
    const resp = await fetchFn(url, { method: 'DELETE' });
    if (!resp.ok && resp.status !== 404) throw new Error(`Could not delete metadata (${resp.status})`);
    return clean;
  }
  await ensureSchema(fetchFn, origin, org, repo);
  await save(fetchFn, url, toStructuredHtml(ASSET_SCHEMA, { path: assetPath, ...clean }));
  return clean;
}

export function resetSchemaCheck() {
  schemaChecked = undefined;
}

// Best effort: never blocks an insert for longer than timeoutMs, never throws.
export async function getAssetAlt(media, org, repo, { timeoutMs = 1500, ...opts } = {}) {
  const path = getAssetSourcePath(media, org, repo);
  if (!path) return '';
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  try {
    const meta = await Promise.race([readAssetMeta(org, repo, path, opts), timeout]);
    return meta?.alt || '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}
