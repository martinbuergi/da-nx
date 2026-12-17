import { expect } from '@esm-bundle/chai';
import {
  fromStructuredHtml,
  getAssetAlt,
  getAssetSourcePath,
  metaDocPath,
  normalizeMeta,
  readAssetMeta,
  resetSchemaCheck,
  toStructuredHtml,
  writeAssetMeta,
} from '../../../nx/blocks/media-library/core/asset-metadata.js';
import { buildImageInsertHtml } from '../../../nx/blocks/media-library/core/export.js';

const ORIGIN = 'https://admin.test';
const SDK_HTML = '<body><header></header><main><div><div class="da-form"><div><div><h3>x-schema-name</h3></div><div><p>asset</p></div></div></div>'
  + '<div class="asset"><div><div><h3>path</h3></div><div><p>/assets/a.png</p></div></div>'
  + '<div><div><h3>title</h3></div><div><p>A &lt;b&gt; &amp; "c"</p></div></div>'
  + '<div><div><h3>description</h3></div><div><p>line1\nline2</p></div></div>'
  + '<div><div><h3>tags</h3></div><div><ul><li>x</li><li>y z</li></ul></div></div></div></div></main><footer></footer></body>';

// In-memory DA source API.
function fakeDa(files = {}) {
  const store = new Map(Object.entries(files));
  const calls = [];
  const fetchFn = async (url, { method = 'GET', body } = {}) => {
    const key = url.replace(`${ORIGIN}/source/org/repo`, '');
    calls.push(`${method} ${key}`);
    if (method === 'POST') {
      store.set(key, await body.get('data').text());
      return new Response(null, { status: 201 });
    }
    if (!store.has(key)) return new Response(null, { status: 404 });
    if (method === 'DELETE') {
      store.delete(key);
      return new Response(null, { status: 204 });
    }
    return new Response(method === 'HEAD' ? null : store.get(key), { status: 200 });
  };
  return { store, calls, opts: { fetchFn, origin: ORIGIN } };
}

describe('asset metadata', () => {
  beforeEach(() => resetSchemaCheck());

  it('writes the same HTML as @adobe/da-sc-sdk and reads it back', () => {
    const data = {
      path: '/assets/a.png', title: 'A <b> & "c"', alt: '', description: 'line1\nline2', tags: ['x', 'y z'],
    };
    expect(toStructuredHtml('asset', data)).to.equal(SDK_HTML);
    const { alt: _, ...rest } = data;
    expect(fromStructuredHtml(SDK_HTML)).to.deep.equal({ schemaName: 'asset', data: rest });
    expect(fromStructuredHtml('<main><div><p>A page</p></div></main>')).to.equal(null);
  });

  it('names the metadata document after the asset', () => {
    expect(metaDocPath('/assets/Beach.PNG')).to.equal('/assets/Beach-png.html');
    expect(metaDocPath('/a/b/report.v2.pdf')).to.equal('/a/b/report.v2-pdf.html');
  });

  it('finds the DA source path of a media item', () => {
    const page = 'https://main--repo--org.aem.page';
    expect(getAssetSourcePath({ url: `${page}/assets/beach.png` }, 'org', 'repo')).to.equal('/assets/beach.png');
    expect(getAssetSourcePath({ url: `${page}/assets/my%20file.jpg` }, 'org', 'repo')).to.equal('/assets/my file.jpg');
    expect(getAssetSourcePath({
      url: `${page}/media_1234abcd.png`,
      originalPath: JSON.stringify(['photo.png', '/images/photo.png']),
    }, 'org', 'repo')).to.equal('/images/photo.png');
    expect(getAssetSourcePath({ url: 'https://example.com/a.png', originalPath: '/docs/page' }, 'org', 'repo')).to.equal('');
    expect(getAssetSourcePath({ url: 'https://www.youtube.com/watch?v=1' }, 'org', 'repo')).to.equal('');
  });

  it('creates the schema once, writes and reads metadata', async () => {
    const da = fakeDa();
    expect(await readAssetMeta('org', 'repo', '/assets/a.png', da.opts)).to.equal(null);

    await writeAssetMeta('org', 'repo', '/assets/a.png', { alt: ' A cat ', tags: 'Pets, cats, pets' }, da.opts);
    await writeAssetMeta('org', 'repo', '/assets/b.png', { title: 'B' }, da.opts);

    expect(da.calls.filter((c) => c.includes('/.da/forms/schemas/asset.html'))).to.deep.equal([
      'HEAD /.da/forms/schemas/asset.html', 'POST /.da/forms/schemas/asset.html',
    ]);
    expect(da.store.get('/.da/forms/schemas/asset.html')).to.contain('"title": "Asset"');
    expect(await readAssetMeta('org', 'repo', '/assets/a.png', da.opts)).to.deep.equal(normalizeMeta({ alt: 'A cat', tags: ['pets', 'cats'] }));
    expect(fromStructuredHtml(da.store.get('/assets/a-png.html')).data.path).to.equal('/assets/a.png');
  });

  it('deletes the document when all fields are cleared', async () => {
    const da = fakeDa({ '/assets/a-png.html': SDK_HTML });
    await writeAssetMeta('org', 'repo', '/assets/a.png', { title: ' ', tags: [] }, da.opts);
    expect(da.store.has('/assets/a-png.html')).to.equal(false);
    expect(da.calls).to.deep.equal(['DELETE /assets/a-png.html']);
  });

  it('looks up alt text for insert without failing', async () => {
    const media = { url: 'https://main--repo--org.aem.page/assets/a.png' };
    const da = fakeDa();
    await writeAssetMeta('org', 'repo', '/assets/a.png', { alt: 'A "cat"' }, da.opts);
    expect(await getAssetAlt(media, 'org', 'repo', da.opts)).to.equal('A "cat"');

    const failing = { fetchFn: async () => { throw new Error('offline'); }, origin: ORIGIN };
    expect(await getAssetAlt(media, 'org', 'repo', failing)).to.equal('');
    const hanging = { fetchFn: () => new Promise(() => {}), origin: ORIGIN, timeoutMs: 10 };
    expect(await getAssetAlt(media, 'org', 'repo', hanging)).to.equal('');

    expect(buildImageInsertHtml('https://x.test/a.png?w=1&h=2', 'A "cat"'))
      .to.equal('<img src="https://x.test/a.png?w=1&amp;h=2" alt="A &quot;cat&quot;">');
    expect(buildImageInsertHtml('https://x.test/a.png')).to.equal('<img src="https://x.test/a.png">');
  });
});
