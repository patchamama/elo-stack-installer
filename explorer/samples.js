// Sample documents for the search page and their filing through the IX API (loaded by search.html and by the tests).
(function (root) {
  'use strict';
  const FOLDER = 'ELO Explorer samples';
  const ALL = { bset: '-1' };

  const invoice = ({ number, date, vendor, vat, iban, lines, currency = 'EUR', note }) => {
    const net = lines.reduce((sum, [, qty, price]) => sum + qty * price, 0);
    return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice>
  <InvoiceNumber>${number}</InvoiceNumber>
  <IssueDate>${date}</IssueDate>
  <Seller><Name>${vendor}</Name><VatId>${vat}</VatId><IBAN>${iban}</IBAN></Seller>
  <Buyer><Name>Contelo Demo GmbH</Name><VatId>DE123456789</VatId></Buyer>
  <Lines>
${lines.map(([item, qty, price]) => `    <Line><Item>${item}</Item><Quantity>${qty}</Quantity><UnitPrice>${price.toFixed(2)}</UnitPrice></Line>`).join('\n')}
  </Lines>
  <Totals currency="${currency}"><Net>${net.toFixed(2)}</Net><Vat rate="19">${(net * 0.19).toFixed(2)}</Vat><Gross>${(net * 1.19).toFixed(2)}</Gross></Totals>
  <PaymentTerms>${note}</PaymentTerms>
</Invoice>
`;
  };

  // The same invoice as text: ELO indexes the content of a text file, of an XML file only its name.
  const readable = xml => {
    const value = tag => new RegExp(`<${tag}>([^<]+)<`).exec(xml)?.[1] || '';
    const rows = [...xml.matchAll(/<Item>(.*?)<\/Item><Quantity>(.*?)<\/Quantity><UnitPrice>(.*?)<\/UnitPrice>/g)].map(([, item, qty, price]) => `${qty} x ${item} at ${price}`);
    return `INVOICE ${value('InvoiceNumber')} of ${value('IssueDate')}
Seller: ${value('Name')}, VAT ${value('VatId')}, IBAN ${value('IBAN')}
Buyer: Contelo Demo GmbH, VAT DE123456789
${rows.join('\n')}
Net ${value('Net')}  Gross ${value('Gross')}
${value('PaymentTerms')}
`;
  };

  const SAMPLES = [
    { name: 'invoice-2026-0001-hardware.xml', content: invoice({ number: 'CB-2026-0001', date: '2026-10-02', vendor: 'Computerblitz AG', vat: 'DE654987321', iban: 'DE02120300000000202051',
      lines: [['Monitor 27 inch', 4, 219], ['Tastatur mechanisch', 4, 79.5]], note: 'Zahlbar bis 2026-11-01 ohne Abzug' }) },
    { name: 'invoice-2026-0002-cloud.xml', content: invoice({ number: 'NS-2026-0417', date: '2026-10-15', vendor: 'Nimbus Services SL', vat: 'ESB12345678', iban: 'ES9121000418450200051332',
      lines: [['Cloud storage 5 TB, October', 1, 95], ['Managed backup', 1, 140]], note: 'Payment due within 14 days, direct debit' }) },
    { name: 'invoice-2026-0003-furniture.xml', content: invoice({ number: 'HK-88123', date: '2026-11-07', vendor: 'Holzkontor Weber KG', vat: 'DE811223344', iban: 'DE89370400440532013000',
      lines: [['Height adjustable desk', 3, 489], ['Office chair ergonomic', 3, 329]], note: '2 percent discount if paid within 10 days' }) },
    { name: 'credit-note-2026-0004.xml', content: invoice({ number: 'CB-CN-2026-0004', date: '2026-11-20', vendor: 'Computerblitz AG', vat: 'DE654987321', iban: 'DE02120300000000202051',
      lines: [['Return: defective monitor', -1, 219]], note: 'Credit note for invoice CB-2026-0001' }) },
    { name: 'contract-service-agreement.txt', content: `SERVICE AGREEMENT No. SA-2026-014
Between Contelo Demo GmbH (Client) and Nimbus Services SL (Provider).

1. Services: operation of the document archive, monitoring and nightly backup.
2. Service level: 99.5 percent monthly availability; response within four hours.
3. Fees: 235.00 EUR per month, invoiced monthly in advance.
4. Term and termination: twelve months, renewed automatically unless terminated
   with three months notice before the end of the term.
5. Data protection: the Provider processes personal data only on instruction.
Signed in Kassel on 2026-09-28.
` },
    { name: 'contract-office-lease.txt', content: `COMMERCIAL LEASE AGREEMENT
Landlord: Fulda Immobilien GmbH. Tenant: Contelo Demo GmbH.
Premises: office floor of 180 square metres, Wilhelmsstrasse 12, Kassel.
Rent: 2,150.00 EUR per month plus utilities. Deposit: three months rent.
Start: 2026-12-01. Fixed term of five years with an option to extend.
Termination for good cause remains unaffected. Subletting requires written consent.
` },
    { name: 'contract-nda.txt', content: `NON-DISCLOSURE AGREEMENT
The parties Contelo Demo GmbH and Holzkontor Weber KG agree to keep confidential
all technical and commercial information exchanged about the project "Quetzal".
The obligation lasts three years after the end of the cooperation. A breach is
subject to a contractual penalty of 10,000 EUR per case.
` },
    { name: 'purchase-order-PO-7731.xml', content: `<?xml version="1.0" encoding="UTF-8"?>
<PurchaseOrder>
  <OrderNumber>PO-7731</OrderNumber><OrderDate>2026-09-25</OrderDate>
  <Supplier>Computerblitz AG</Supplier><CostCenter>IT-200</CostCenter>
  <Lines><Line><Item>Monitor 27 inch</Item><Quantity>4</Quantity></Line><Line><Item>Tastatur mechanisch</Item><Quantity>4</Quantity></Line></Lines>
  <ApprovedBy>M. Keller</ApprovedBy>
</PurchaseOrder>
` },
    { name: 'delivery-note-LS-5520.txt', content: `DELIVERY NOTE LS-5520
Computerblitz AG - delivered on 2026-10-01 to Contelo Demo GmbH, goods receipt dock 2.
Order PO-7731. 4 x Monitor 27 inch, 4 x Tastatur mechanisch.
One monitor box damaged, noted by the warehouse. Signature: J. Braun.
` },
    { name: 'email-contract-question.eml', content: `From: anna.keller@example.com
To: purchasing@example.com
Subject: Question about the notice period of SA-2026-014
Date: Tue, 10 Nov 2026 09:12:00 +0100
Content-Type: text/plain; charset=utf-8

Hello, can you confirm that the service agreement with Nimbus must be terminated
three months before the end of the term? The reminder should go into the archive.
Thanks, Anna
` },
    { name: 'expenses-2026-11.csv', content: `date;employee;category;amount;currency;description
2026-11-03;J. Braun;travel;84.20;EUR;Train Kassel - Frankfurt
2026-11-09;A. Keller;hospitality;61.90;EUR;Business lunch with Holzkontor
2026-11-18;M. Ortiz;software;29.00;EUR;Diagram tool licence
` },
    { name: 'minutes-project-quetzal.txt', content: `MEETING MINUTES - Project Quetzal - 2026-11-24
Present: Keller, Braun, Ortiz.
Decisions: the invoice workflow goes live in January; scanned invoices are read
with OCR and checked against purchase orders. Open risk: duplicate invoices.
Next meeting: 2026-12-15.
` },
  ];

  // A one-page PDF with text, written by hand (offsets of the cross-reference table computed here).
  const pdf = lines => {
    const stream = `BT /F1 13 Tf 60 770 Td 18 TL ${lines.map(l => `(${l.replace(/[\\()]/g, '\\$&')}) '`).join(' ')} ET`;
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
    let out = '%PDF-1.4\n';
    const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
    const xref = out.length;
    return `${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  };
  SAMPLES.push(
    { name: 'offer-computerblitz.pdf', content: pdf(['OFFER A-2026-118 - Computerblitz AG', '4 x Monitor 27 inch at 219.00 EUR', '4 x Tastatur mechanisch at 79.50 EUR', 'Valid until 2026-10-15. Delivery within ten days.']) },
    { name: 'settings-archive.json', content: JSON.stringify({ archive: 'Contelo Demo', retentionYears: 10, ocr: { languages: ['de', 'en', 'es'], engine: 'ABBYY' }, workflow: { invoiceApproval: ['Keller', 'Braun'], limitEur: 1000 } }, null, 2) },
    { name: 'vat-calculator.js', content: `// Gross amount and VAT of an invoice line.
function gross(net, rate = 19) {
  const vat = Math.round(net * rate) / 100;
  return { net, vat, gross: Math.round((net + vat) * 100) / 100 };
}
console.log(gross(219), gross(79.5));
` },
    { name: 'report-open-invoices.html', content: `<!doctype html><html><head><meta charset="utf-8"><title>Open invoices</title>
<style>body{font-family:sans-serif} table{border-collapse:collapse} td,th{border:1px solid #ccc;padding:4px 10px}</style></head>
<body><h1>Open invoices, November 2026</h1><table><tr><th>Number</th><th>Vendor</th><th>Due</th></tr>
<tr><td>CB-2026-0001</td><td>Computerblitz AG</td><td>2026-11-01</td></tr><tr><td>HK-88123</td><td>Holzkontor Weber KG</td><td>2026-12-07</td></tr></table></body></html>
` },
    { name: 'style-report.css', content: `/* Look of the printed invoice report */
body { font-family: "Source Sans Pro", sans-serif; color: #222; }
table.invoices { border-collapse: collapse; width: 100%; }
table.invoices th { background: #ee7203; color: #fff; }
` },
    { name: 'logo-contelo.svg', content: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120"><rect width="320" height="120" rx="24" fill="#ee7203"/><circle cx="62" cy="60" r="30" fill="#fff"/><text x="110" y="74" font-family="sans-serif" font-size="40" font-weight="700" fill="#fff">Contelo</text></svg>` });

  // Office documents are ZIP archives of XML parts. Written uncompressed here, which Office and ELO read as usual.
  const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const zip = parts => {
    const utf = new TextEncoder(), out = [], central = [];
    const u16 = v => [v & 255, (v >> 8) & 255], u32 = v => [...u16(v & 0xffff), ...u16(v >>> 16)];
    for (const [path, xml] of Object.entries(parts)) {
      const name = utf.encode(path), data = utf.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${xml}`);
      const crc = (data.reduce((c, b) => CRC[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
      const common = [20, 0, 0, 0, 0, 0, 0, 0, 33, 0, ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), 0, 0];
      central.push(0x50, 0x4b, 1, 2, 20, 0, ...common, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...u32(out.length), ...name);
      out.push(0x50, 0x4b, 3, 4, ...common, ...name, ...data);
    }
    const count = Object.keys(parts).length;
    return new Uint8Array([...out, ...central, 0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(count), ...u16(count), ...u32(central.length), ...u32(out.length), 0, 0]);
  };
  const xml = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const PKG = 'http://schemas.openxmlformats.org/', OFFICE = 'application/vnd.openxmlformats-officedocument.';
  const types = overrides => `<Types xmlns="${PKG}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(overrides).map(([part, type]) => `<Override PartName="/${part}" ContentType="${OFFICE}${type}+xml"/>`).join('')}</Types>`;
  const rels = list => `<Relationships xmlns="${PKG}package/2006/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${PKG}officeDocument/2006/relationships/${type}" Target="${target}"/>`).join('')}</Relationships>`;

  const docx = paragraphs => zip({
    '[Content_Types].xml': types({ 'word/document.xml': 'wordprocessingml.document.main' }),
    '_rels/.rels': rels([['officeDocument', 'word/document.xml']]),
    'word/document.xml': `<w:document xmlns:w="${PKG}wordprocessingml/2006/main"><w:body>${paragraphs.map(p => `<w:p><w:r><w:t xml:space="preserve">${xml(p)}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`,
  });
  const xlsx = rows => zip({
    '[Content_Types].xml': types({ 'xl/workbook.xml': 'spreadsheetml.sheet.main', 'xl/worksheets/sheet1.xml': 'spreadsheetml.worksheet' }),
    '_rels/.rels': rels([['officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `<workbook xmlns="${PKG}spreadsheetml/2006/main" xmlns:r="${PKG}officeDocument/2006/relationships"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels([['worksheet', 'worksheets/sheet1.xml']]),
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${PKG}spreadsheetml/2006/main"><sheetData>${rows.map(row => `<row>${row.map(v => (typeof v === 'number' ? `<c><v>${v}</v></c>` : `<c t="inlineStr"><is><t>${xml(v)}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`,
  });
  // A presentation also needs a slide master, a layout and a theme to be opened.
  const pptx = slides => {
    const NS = `xmlns:a="${PKG}drawingml/2006/main" xmlns:r="${PKG}officeDocument/2006/relationships" xmlns:p="${PKG}presentationml/2006/main"`;
    const tree = shapes => `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld>`;
    const box = (lines) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="600000" y="600000"/><a:ext cx="7900000" cy="4800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${lines.map((l, i) => `<a:p><a:r><a:rPr lang="en-US" sz="${i ? 2000 : 3600}"/><a:t>${xml(l)}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;
    const color = (name, value) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
    const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', font = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/>';
    const theme = `<a:theme xmlns:a="${PKG}drawingml/2006/main" name="Plain"><a:themeElements><a:clrScheme name="Plain">${color('dk1', '000000')}${color('lt1', 'FFFFFF')}${color('dk2', '1F2430')}${color('lt2', 'F3F4F8')}${['EE7203', '3566E0', '1F9D6B', 'D9467A', '6A4FD8', 'B7791F'].map((c, i) => color(`accent${i + 1}`, c)).join('')}${color('hlink', '3566E0')}${color('folHlink', '6A4FD8')}</a:clrScheme><a:fontScheme name="Plain"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Plain"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln>${fill}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
    const n = slides.map((_, i) => i + 1);
    return zip({
      '[Content_Types].xml': types({ 'ppt/presentation.xml': 'presentationml.presentation.main', 'ppt/slideMasters/slideMaster1.xml': 'presentationml.slideMaster', 'ppt/slideLayouts/slideLayout1.xml': 'presentationml.slideLayout', 'ppt/theme/theme1.xml': 'theme', ...Object.fromEntries(n.map(i => [`ppt/slides/slide${i}.xml`, 'presentationml.slide'])) }),
      '_rels/.rels': rels([['officeDocument', 'ppt/presentation.xml']]),
      'ppt/presentation.xml': `<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${n.map(i => `<p:sldId id="${255 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
      'ppt/_rels/presentation.xml.rels': rels([['slideMaster', 'slideMasters/slideMaster1.xml'], ...n.map(i => ['slide', `slides/slide${i}.xml`]), ['theme', 'theme/theme1.xml']]),
      'ppt/slideMasters/slideMaster1.xml': `<p:sldMaster ${NS}>${tree('')}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
      'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']]),
      'ppt/slideLayouts/slideLayout1.xml': `<p:sldLayout ${NS} type="blank">${tree('')}</p:sldLayout>`,
      'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['slideMaster', '../slideMasters/slideMaster1.xml']]),
      'ppt/theme/theme1.xml': theme,
      ...Object.fromEntries(slides.flatMap((lines, i) => [[`ppt/slides/slide${i + 1}.xml`, `<p:sld ${NS}>${tree(box(lines))}</p:sld>`], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([['slideLayout', '../slideLayouts/slideLayout1.xml']])]])),
    });
  };
  SAMPLES.push(
    { name: 'minutes-workshop.docx', content: docx(['Workshop minutes - digital invoice processing', 'Participants: Anna Keller, Jonas Braun', 'Decision: Computerblitz invoices are approved above 1000 EUR by two persons.', 'Next workshop: 2026-12-18.']) },
    { name: 'budget-2027.xlsx', content: xlsx([['Position', 'Quantity', 'Price EUR'], ['Monitor 27 inch', 4, 219], ['Tastatur mechanisch', 4, 79.5], ['Archive licence', 1, 2400]]) },
    { name: 'project-kickoff.pptx', content: pptx([['Project Kickoff: ELO archive', 'Contelo Demo GmbH', 'Goals: invoice capture and contract management'], ['Milestones', 'January: pilot with Holzkontor Weber', 'March: go-live']]) });

  SAMPLES.push(...SAMPLES.filter(s => /^(invoice|credit-note).*\.xml$/.test(s.name)).map(s => ({ name: s.name.replace(/xml$/, 'txt'), content: readable(s.content) })));

  async function call(fetcher, method, body) {
    // The custom header makes a browser refuse this call from any other page (no CORS answer is given).
    const res = await fetcher(`/samples/ix/${method}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-explorer': '1' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.exception) throw new Error(data.exception || `the Index Server answered ${res.status}`);
    return data.result;
  }

  const clean = name => String(name).replace(/[¶\\/]/g, '-');
  const pathOf = name => `ARCPATH:¶${FOLDER}${name ? `¶${clean(name)}` : ''}`;
  async function idOf(fetcher, name) {
    try { return (await call(fetcher, 'checkoutSord', { objId: pathOf(name), lockZ: { bset: '0' }, editInfoZ: { bset: '0', sordZ: ALL } })).sord.id; }
    catch (error) { if (/5023|invalid filing path|not exist/i.test(error.message)) return null; throw error; }
  }

  async function folder(fetcher) {
    const found = await idOf(fetcher);
    if (found) return found;
    // Metadata form 1 is the folder form of a standard repository; parent 1 is the repository itself.
    const { sord } = await call(fetcher, 'createSord', { parentId: '1', maskId: '1', editInfoZ: { bset: '-1', sordZ: ALL } });
    sord.name = FOLDER;
    return call(fetcher, 'checkinSord', { sord, sordZ: ALL, unlockZ: { bset: '0' } });
  }

  async function missing(fetcher) {
    if (!(await idOf(fetcher))) return SAMPLES.map(s => s.name);
    const ids = await Promise.all(SAMPLES.map(s => idOf(fetcher, s.name)));
    return SAMPLES.filter((_, i) => !ids[i]).map(s => s.name);
  }

  // content: text or a File/Blob
  async function upload(fetcher, parentId, name, content) {
    const info = await call(fetcher, 'createDoc', { parentId: String(parentId), maskId: '0', docTemplate: '', editInfoZ: { bset: '-1', sordZ: ALL } });
    const sord = info.sord, document = info.document || {};
    sord.name = clean(name);
    const ext = /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1] || 'txt';
    document.docs = [{ ext, pathId: sord.path, encryptionSet: sord.details?.encryptionSet || 0 }];
    const begun = await call(fetcher, 'checkinDocBegin', { document });
    const res = await fetcher(`/samples/upload?${begun.docs[0].url.split('?')[1]}`, { method: 'POST', headers: { 'x-explorer': '1', 'content-type': 'application/octet-stream' }, body: new Blob([content]) });
    if (!res.ok) throw new Error(`upload of ${sord.name} failed (${res.status})`);
    begun.docs[0].uploadResult = await res.text();
    await call(fetcher, 'checkinDocEnd', { sord, sordZ: ALL, document: begun, unlockZ: { bset: '0' } });
  }

  const api = { FOLDER, SAMPLES, folder, missing, upload };
  if (typeof module !== 'undefined') module.exports = api; else root.Samples = api;
})(this);
