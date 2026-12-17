import { html, LitElement, nothing } from 'da-lit';
import { loadStyle } from '../../../../../../nx2/utils/utils.js';
import {
  getAssetSourcePath, metaDocPath, normalizeMeta, readAssetMeta, writeAssetMeta,
} from '../../../core/asset-metadata.js';
import { getMediaType } from '../../../core/media.js';

const [formStyle, style] = await Promise.all([
  loadStyle(new URL('../../../../../../nx2/styles/form.css', import.meta.url).href),
  loadStyle(import.meta.url),
]);

const EMPTY = normalizeMeta();

class NxAssetMeta extends LitElement {
  static properties = {
    media: { attribute: false },
    org: { attribute: false },
    repo: { attribute: false },
    _path: { state: true },
    _meta: { state: true },
    _status: { state: true },
    _error: { state: true },
  };

  constructor() {
    super();
    this._path = '';
    this._meta = EMPTY;
    this._status = 'idle';
    this._error = '';
    this._loadId = 0;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [formStyle, style];
  }

  willUpdate(changed) {
    if (changed.has('media') || changed.has('org') || changed.has('repo')) {
      this._path = getAssetSourcePath(this.media, this.org, this.repo);
      this._load();
    }
  }

  async _load() {
    this._loadId += 1;
    const id = this._loadId;
    this._meta = EMPTY;
    this._error = '';
    if (!this._path) {
      this._status = 'none';
      return;
    }
    this._status = 'loading';
    try {
      const meta = await readAssetMeta(this.org, this.repo, this._path);
      if (id !== this._loadId) return;
      this._meta = meta || EMPTY;
      this._status = 'idle';
    } catch (e) {
      if (id !== this._loadId) return;
      this._status = 'error';
      this._error = e.message;
    }
  }

  async _save(e) {
    e.preventDefault();
    const id = this._loadId;
    const path = this._path;
    // Keep fields the form does not show (alt for non-images).
    const meta = normalizeMeta({ ...this._meta, ...Object.fromEntries(new FormData(e.target)) });
    this._status = 'saving';
    this._error = '';
    try {
      const saved = await writeAssetMeta(this.org, this.repo, path, meta);
      if (id !== this._loadId) return;
      this._meta = saved;
      this._status = 'saved';
      this.dispatchEvent(new CustomEvent('asset-meta-saved', {
        detail: { media: this.media, path, meta: saved },
        bubbles: true,
        composed: true,
      }));
    } catch (err) {
      if (id !== this._loadId) return;
      this._status = 'error';
      this._error = err.message;
    }
  }

  _formUrl() {
    const doc = metaDocPath(this._path).replace(/\.html$/, '');
    return `https://da.live/form#/${this.org}/${this.repo}${doc}`;
  }

  _renderStatus() {
    if (this._status === 'saved') return html`<span class="status" role="status">Saved</span>`;
    if (this._status === 'error') return html`<span class="status error" role="alert">${this._error}</span>`;
    return nothing;
  }

  render() {
    if (this._status === 'none') {
      return html`<p class="hint">This media is not a file in DA, so it has no editable metadata.</p>`;
    }
    const busy = this._status === 'loading' || this._status === 'saving';
    const isImage = ['image', 'icon'].includes(getMediaType(this.media));
    const meta = this._meta;
    return html`
      <form class="asset-meta" @submit=${this._save} aria-busy=${busy ? 'true' : 'false'}>
        <div class="heading">
          <h3>Asset metadata</h3>
          <a href=${this._formUrl()} target="_blank" rel="noopener" title="Open in the form editor">${metaDocPath(this._path).replace(/\.html$/, '')}</a>
        </div>
        <label class="nx-form-field">Title
          <input class="nx-input" name="title" .value=${meta.title} ?disabled=${busy}>
        </label>
        ${isImage ? html`
          <label class="nx-form-field">Alt text
            <input class="nx-input" name="alt" .value=${meta.alt} ?disabled=${busy}
              placeholder="Describe the image for screen readers">
          </label>` : nothing}
        <label class="nx-form-field">Description
          <textarea class="nx-input" name="description" rows="3" .value=${meta.description} ?disabled=${busy}></textarea>
        </label>
        <label class="nx-form-field">Tags
          <input class="nx-input" name="tags" .value=${meta.tags.join(', ')} ?disabled=${busy}
            placeholder="Comma separated">
        </label>
        <div class="actions">
          <button type="submit" class="nx-form-btn-primary" ?disabled=${busy}>
            ${this._status === 'saving' ? 'Saving…' : 'Save metadata'}
          </button>
          ${this._renderStatus()}
        </div>
      </form>
    `;
  }
}

customElements.define('nx-asset-meta', NxAssetMeta);
