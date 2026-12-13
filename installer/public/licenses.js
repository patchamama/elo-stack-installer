'use strict';
// Licenses uploaded before, kept in this browser (localStorage) per ELO major version, to suggest them again.
const LIC_STORE = 'elo-licenses';
const majorOf = tag => +(/^v?(\d+)/.exec(tag || '') || [])[1] || 0;
const readLicenses = storage => { try { return JSON.parse(storage.getItem(LIC_STORE)) || []; } catch { return []; } };
// entry: { name, content (base64) }; tag: the ELO version it is used with.
function rememberLicense(storage, { name, content }, tag) {
  const all = readLicenses(storage), major = majorOf(tag);
  if (!content || !major) return;
  const old = all.find(l => l.content === content);
  const versions = [major, ...(old?.versions || []).filter(v => v !== major)];
  storage.setItem(LIC_STORE, JSON.stringify([{ name, content, versions }, ...all.filter(l => l !== old)].slice(0, 12)));
}
const licensesFor = (storage, tag) => readLicenses(storage).filter(l => l.versions?.includes(majorOf(tag)));
if (typeof module !== 'undefined') module.exports = { rememberLicense, licensesFor, majorOf };
