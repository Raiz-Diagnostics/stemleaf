// Builds the _meta block every app tool needs: the standard MCP Apps `ui` pointer plus an optional
// viewer descriptor some hosts read (`operon.dev/viewer`).
//
// Tile specs are persisted as the saved file's content through the viewer's `save` block. Such a host keeps the
// saved string in the model-context field named by save.field, whose charset is restricted, so the spec JSON
// is hex-encoded (charset "hex"). When a saved tile is reopened, the host calls the tool again with
// content=<that hex string> and filename=<saved name>, and the tool decodes it.

export const SERVER_NAME = 'stemleaf';

export function encodeSpec(spec) {
  return Buffer.from(JSON.stringify(spec), 'utf8').toString('hex');
}

/** Accepts the hex form, raw JSON text, or nothing. Returns an object or null. */
export function decodeSpec(content) {
  if (!content || typeof content !== 'string') return null;
  const s = content.trim();
  if (!s) return null;
  try {
    if (/^[0-9a-f]+$/i.test(s) && s.length % 2 === 0) return JSON.parse(Buffer.from(s, 'hex').toString('utf8'));
    if (s[0] === '{') return JSON.parse(s);
  } catch { /* fall through */ }
  return null;
}

/**
 * @param {object} t  tile definition: { name, ext, mime, promptHint, contextNumbers?: string[] }
 * @param {string} uiUri  the ui:// resource uri
 */
export function appToolMeta(t, uiUri) {
  const properties = {
    has_change: { type: 'boolean' },
    spec_hex: { type: 'string', maxLength: 1024, charset: 'hex' },
    n: { type: 'number' },
  };
  // Six 48-character "label" fields carry a human-readable note about the current view (selection, filter,
  // axis settings) into the model's context; the frame kit's K.chat.pushNote fills them.
  for (let k = 1; k <= 6; k++) properties['note_' + k] = { type: 'string', maxLength: 48, charset: 'label' };
  for (const k of t.contextNumbers ?? []) {
    if (!/^[a-z_][a-z0-9_]{0,63}$/.test(k)) throw new Error(`bad context field name ${k}`);
    properties[k] = { type: 'number' };
  }
  if (Object.keys(properties).length > 32) throw new Error('contextSchema has more than 32 properties');
  if (!/^\.[a-z0-9]{1,8}(\.[a-z0-9]{1,8})?$/.test(t.ext)) throw new Error(`bad extension ${t.ext}`);
  const hint = (t.promptHint ?? '').slice(0, 280);
  return {
    ui: { resourceUri: uiUri },
    'operon.dev/viewer': {
      opensExtensions: [t.ext],
      opensMimeTypes: [t.mime],
      contentParam: 'content',
      nameParam: 'filename',
      contentMode: 'inline',
      contextSchema: { type: 'object', additionalProperties: false, properties },
      save: { field: 'spec_hex', mimeType: t.mime, extension: t.ext, filenameStem: t.name.replace(/_/g, ''), hasChangeField: 'has_change' },
      promptHint: hint,
    },
  };
}
