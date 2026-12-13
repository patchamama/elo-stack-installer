// Presentation helpers of the search page (also loaded by the tests).
(function (root) {
  'use strict';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // Words and phrases of a query string worth highlighting.
  function terms(query) {
    const found = [];
    const rest = String(query || '').replace(/-?elo_ext:(\([^)]*\)|\S+)|\S+:\[[^\]]*\]|\/[^/\s]+\/|_exists_:\S+/g, ' ')
      .replace(/"([^"]+)"(~\d+)?/g, (_, phrase) => { found.push(phrase); return ' '; });
    for (const raw of rest.split(/[\s()]+/)) {
      const word = raw.replace(/^[+\-]?(\w+:)?/, '').replace(/(~\d*|\^\d+)$/, '').replace(/[*?]+$/, '');
      if (word.length > 1 && !/^(AND|OR|NOT|TO)$/.test(word) && !/[*?]/.test(word)) found.push(word);
    }
    return found;
  }

  // Escaped text with the words marked.
  function mark(text, words) {
    if (!words.length) return esc(text);
    const pattern = new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
    return String(text).split(pattern).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
  }

  const KINDS = { pdf: 'pdf', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', svg: 'image', webp: 'image', html: 'html', htm: 'html',
    txt: 'text', csv: 'text', md: 'text', eml: 'text', log: 'text', json: 'text', xml: 'text', css: 'text', js: 'text', docx: 'office', xlsx: 'office', pptx: 'office' };
  const kind = ext => KINDS[String(ext || '').toLowerCase()] || 'other';
  const ICONS = { pdf: '\u{1F4D5}', png: '\u{1F5BC}\uFE0F', jpg: '\u{1F5BC}\uFE0F', jpeg: '\u{1F5BC}\uFE0F', gif: '\u{1F5BC}\uFE0F', svg: '\u{1F5BC}\uFE0F', webp: '\u{1F5BC}\uFE0F',
    xml: '\u{1F9FE}', json: '\u{1F9E9}', js: '\u{1F4DC}', css: '\u{1F3A8}', html: '\u{1F310}', eml: '\u{2709}\uFE0F', csv: '\u{1F4CA}', xlsx: '\u{1F4CA}', xls: '\u{1F4CA}',
    doc: '\u{1F4D8}', docx: '\u{1F4D8}', txt: '\u{1F4C4}', zip: '\u{1F5DC}\uFE0F' };
  const icon = ext => ICONS[String(ext || '').toLowerCase()] || '\u{1F4C1}';

  // Source code with colours: each language is a list of [token class, pattern]; what matches nothing stays plain.
  const STRING = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/.source;
  const LANGUAGES = {
    js: [['com', /\/\/[^\n]*|\/\*[\s\S]*?\*\//.source], ['str', STRING], ['key', /\b(?:async|await|break|case|catch|class|const|continue|default|else|export|false|finally|for|from|function|if|import|in|let|new|null|of|return|switch|this|throw|true|try|typeof|undefined|var|while)\b/.source], ['num', /\b\d+(?:\.\d+)?\b/.source]],
    json: [['attr', /"(?:\\.|[^"\\\n])*"(?=\s*:)/.source], ['str', STRING], ['key', /\b(?:true|false|null)\b/.source], ['num', /-?\b\d+(?:\.\d+)?\b/.source]],
    css: [['com', /\/\*[\s\S]*?\*\//.source], ['str', STRING], ['num', /#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|s|ms|vh|vw)?/.source], ['attr', /[\w-]+(?=\s*:[^{}]*[;}])/.source], ['tag', /[^\s{}][^{};\n]*?(?=\s*\{)/.source]],
    xml: [['com', /<!--[\s\S]*?-->/.source], ['tag', /<[\/?!]?[\w:.-]+|\/?>|\?>/.source], ['attr', /[\w:.-]+(?==["'])/.source], ['str', STRING]],
  };
  LANGUAGES.html = LANGUAGES.htm = LANGUAGES.svg = LANGUAGES.xml;
  function code(text, ext, words) {
    const rules = LANGUAGES[String(ext).toLowerCase()];
    if (!rules) return mark(text, words);
    const pattern = new RegExp(rules.map(([, source]) => `(${source})`).join('|'), 'g');
    let out = '', end = 0;
    for (const m of String(text).matchAll(pattern)) {
      const name = rules[m.slice(1).findIndex((g) => g !== undefined)][0];
      out += `${mark(text.slice(end, m.index), words)}<i class="t-${name}">${mark(m[0], words)}</i>`;
      end = m.index + m[0].length;
    }
    return out + mark(text.slice(end), words);
  }

  // The text inside a .docx, .xlsx or .pptx (a ZIP of XML parts).
  async function officeText(bytes) {
    const data = new Uint8Array(bytes), view = new DataView(data.buffer, data.byteOffset, data.byteLength), utf = new TextDecoder();
    let end = data.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('not an office document');
    const parts = new Map();
    for (let i = 0, at = view.getUint32(end + 16, true); i < view.getUint16(end + 10, true); i++) {
      const size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), local = view.getUint32(at + 42, true);
      const name = utf.decode(data.subarray(at + 46, at + 46 + nameLength));
      if (/^(word\/document|xl\/sharedStrings|xl\/worksheets\/sheet\d+|ppt\/slides\/slide\d+)\.xml$/.test(name)) {
        const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
        let part = data.subarray(from, from + size);
        if (view.getUint16(at + 10, true) === 8) part = new Uint8Array(await new Response(new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
        parts.set(name, utf.decode(part));
      }
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    const plain = (xml) => xml.replace(/<\/(w:p|a:p|row)>/g, '\n').replace(/<\/(c|w:tc)>/g, '\t').replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    // Spreadsheet cells hold either their value or a number into the shared strings.
    const shared = [...(parts.get('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => plain(m[1]));
    parts.delete('xl/sharedStrings.xml');
    return [...parts].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
      .map(([name, xml]) => plain(name.startsWith('xl/') ? xml.replace(/(<c [^>]*t="s"[^>]*>)<v>(\d+)<\/v>/g, (_, c, n) => `${c}<v>${(shared[n] || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</v>`) : xml))
      .join('\n').replace(/[\t ]+\n/g, '\n').trim();
  }

  const api = { esc, terms, mark, kind, icon, code, officeText };
  if (typeof module !== 'undefined') module.exports = api; else root.View = api;
})(this);
