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
    const form = new FormData();
    form.append('file', new Blob([content]), sord.name);
    const res = await fetcher(`/samples/upload?${begun.docs[0].url.split('?')[1]}`, { method: 'POST', headers: { 'x-explorer': '1' }, body: form });
    if (!res.ok) throw new Error(`upload of ${sord.name} failed (${res.status})`);
    begun.docs[0].uploadResult = await res.text();
    await call(fetcher, 'checkinDocEnd', { sord, sordZ: ALL, document: begun, unlockZ: { bset: '0' } });
  }

  const api = { FOLDER, SAMPLES, folder, missing, upload };
  if (typeof module !== 'undefined') module.exports = api; else root.Samples = api;
})(this);
