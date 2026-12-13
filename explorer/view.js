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
    txt: 'text', csv: 'text', md: 'text', eml: 'text', log: 'text', json: 'text', xml: 'text', css: 'text', js: 'text' };
  const kind = ext => KINDS[String(ext || '').toLowerCase()] || 'other';
  const ICONS = { pdf: '\u{1F4D5}', png: '\u{1F5BC}\uFE0F', jpg: '\u{1F5BC}\uFE0F', jpeg: '\u{1F5BC}\uFE0F', gif: '\u{1F5BC}\uFE0F', svg: '\u{1F5BC}\uFE0F', webp: '\u{1F5BC}\uFE0F',
    xml: '\u{1F9FE}', json: '\u{1F9E9}', js: '\u{1F4DC}', css: '\u{1F3A8}', html: '\u{1F310}', eml: '\u{2709}\uFE0F', csv: '\u{1F4CA}', xlsx: '\u{1F4CA}', xls: '\u{1F4CA}',
    doc: '\u{1F4D8}', docx: '\u{1F4D8}', txt: '\u{1F4C4}', zip: '\u{1F5DC}\uFE0F' };
  const icon = ext => ICONS[String(ext || '').toLowerCase()] || '\u{1F4C1}';

  const api = { esc, terms, mark, kind, icon };
  if (typeof module !== 'undefined') module.exports = api; else root.View = api;
})(this);
