import { describe, expect, it } from 'vitest'
import { detectMapping, parseAmount, parseCsv, parseDate, readStatement } from './lib/finance/csv.ts'
import { parseCommsChunks, parseMbox, parseSmsBackup, parseWhatsApp } from './lib/comms/parsers.ts'

describe('bank statement CSVs', () => {
  it('splits quoted cells, doubled quotes, CRLF and semicolons', () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\r\n\r\n')).toEqual([
      ['a', 'b, c', 'say "hi"'],
      ['1', '2', '3'],
    ])
    expect(parseCsv('date;amount\n2026-01-02;-1,50')).toEqual([
      ['date', 'amount'],
      ['2026-01-02', '-1,50'],
    ])
  })

  it('reads amounts and dates the ways banks write them', () => {
    expect([parseAmount('$1,234.56'), parseAmount('(12.00)'), parseAmount('12.00 DR'), parseAmount('-3'), parseAmount('1.234,56'), parseAmount('n/a')]).toEqual([123456, -1200, -1200, -300, 123456, null])
    expect(parseDate('2026-03-04', 'mdy')).toBe('2026-03-04')
    expect(parseDate('03/04/2026', 'mdy')).toBe('2026-03-04')
    expect(parseDate('03/04/26', 'dmy')).toBe('2026-04-03')
    expect(parseDate('13/13/2026', 'mdy')).toBeNull()
  })

  it('finds the columns from the header, or from the cells', () => {
    const split = parseCsv('Transaction Date,Description,Debit,Credit\n10/02/2026,GROCER,45.10,\n10/03/2026,PAYROLL,,1500.00')
    expect(detectMapping(split).mapping).toEqual({ date: 0, description: 1, amount: null, debit: 2, credit: 3 })
    const r = readStatement('Transaction Date,Description,Debit,Credit\n10/02/2026,GROCER,45.10,\n10/03/2026,PAYROLL,,1500.00\n,total,,')
    expect(r.lines).toEqual([
      { date: '2026-10-02', payee: 'GROCER', amount: -4510 },
      { date: '2026-10-03', payee: 'PAYROLL', amount: 150000 },
    ])
    expect(r.skipped).toBe(1)

    // No header: D/M/Y told apart by a day over 12.
    // OFX, both ways it is written.
    const sgml = 'OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>\n<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>20261002120000[-5:EST]\n<TRNAMT>-45.10\n<FITID>1\n<NAME>GROCER &amp; SONS\n<MEMO>POS PURCHASE\n</STMTTRN>\n<STMTTRN>\n<DTPOSTED>20261003\n<TRNAMT>1500.00\n<NAME>PAYROLL\n<MEMO>payroll\n</STMTTRN>\n<STMTTRN><TRNAMT>1\n</STMTTRN>\n</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>'
    expect(readStatement(sgml)).toMatchObject({ ofx: true, skipped: 1, lines: [{ date: '2026-10-02', payee: 'GROCER & SONS POS PURCHASE', amount: -4510 }, { date: '2026-10-03', payee: 'PAYROLL', amount: 150000 }] })
    const xml = '<?xml version="1.0"?><?OFX OFXHEADER="200"?><OFX><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20270115</DTPOSTED><TRNAMT>-12.00</TRNAMT><NAME>CAFE</NAME></STMTTRN></OFX>'
    expect(readStatement(xml).lines).toEqual([{ date: '2027-01-15', payee: 'CAFE', amount: -1200 }])

    const bare = readStatement('25/09/2026,"COFFEE  SHOP",-4.50\n01/10/2026,RENT,-1200.00')
    expect(bare.lines).toEqual([
      { date: '2026-09-25', payee: 'COFFEE SHOP', amount: -450 },
      { date: '2026-10-01', payee: 'RENT', amount: -120000 },
    ])
  })
})

describe('message imports', () => {
  it('reads SMS Backup & Restore texts and calls', () => {
    const xml = `<?xml version='1.0'?><smses count="2">
      <sms protocol="0" address="+15551234" date="1760000000000" type="2" body="On my way &amp; late" contact_name="Sam" />
      <sms address="+15551234" date="1760000100000" type="1" body="ok" contact_name="(Unknown)" />
      <call number="+15559999" duration="125" date="1760000200000" type="2" contact_name="Mum" />
      <call number="+15559999" duration="0" date="1760000300000" type="3" />
    </smses>`
    expect(parseSmsBackup(xml)).toEqual([
      { channel: 'sms', direction: 'out', counterpart: 'Sam (+15551234)', subject: '', snippet: 'On my way & late', at: 1760000000000, durationS: null },
      { channel: 'sms', direction: 'in', counterpart: '+15551234', subject: '', snippet: 'ok', at: 1760000100000, durationS: null },
      { channel: 'call', direction: 'out', counterpart: 'Mum (+15559999)', subject: 'outgoing', snippet: '', at: 1760000200000, durationS: 125 },
      { channel: 'call', direction: 'in', counterpart: '+15559999', subject: 'missed', snippet: '', at: 1760000300000, durationS: 0 },
    ])
  })

  it('reads picture, group and RCS messages (mms) for their text', () => {
    const xml = `<smses>
      <mms date="1760000500000" msg_box="2" address="+15551234~+15557777" contact_name="Sam, Ana" m_type="128">
        <parts>
          <part seq="-1" ct="application/smil" text="&lt;smil&gt;" />
          <part seq="0" ct="text/plain" text="Look at this" />
          <part seq="1" ct="image/jpeg" text="null" data="AAAA" />
        </parts>
        <addrs><addr address="+15551234" type="151" /></addrs>
      </mms>
      <sms address="+15551234" date="1760000400000" type="1" body="earlier" />
    </smses>`
    expect(parseSmsBackup(xml).map((m) => [m.direction, m.counterpart, m.snippet, m.at])).toEqual([
      ['in', '+15551234', 'earlier', 1760000400000],
      ['out', 'Sam, Ana (+15551234, +15557777)', 'Look at this [image]', 1760000500000],
    ])
  })

  it('reads the text of multipart and encoded mail', () => {
    const mbox = [
      'From 1@xxx Thu Oct 22 10:00:00 +0000 2026',
      'From: =?ISO-8859-1?Q?Ren=E9?= <rene@example.org>',
      'Subject: =?UTF-8?B?UXVvdGUg?= =?UTF-8?B?4oCU?=',
      'Date: Thu, 22 Oct 2026 10:00:00 +0000',
      'Content-Type: multipart/mixed; boundary="outer"',
      '',
      'This is a multi-part message.',
      '--outer',
      'Content-Type: multipart/alternative;',
      ' boundary=inner',
      '',
      '--inner',
      'Content-Type: text/plain; charset="iso-8859-1"',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Caf=E9 at eight, the long line goes =',
      'on.',
      '>From here it is quoted.',
      '--inner',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Café</p>',
      '--inner--',
      '--outer',
      'Content-Type: application/pdf',
      'Content-Transfer-Encoding: base64',
      '',
      'JVBERi0xLjQ=',
      '--outer--',
      'From 2@xxx Thu Oct 22 11:00:00 +0000 2026',
      'From: shop@example.org',
      'Subject: Receipt',
      'Date: Thu, 22 Oct 2026 11:00:00 +0000',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('<html><head><style>p{color:red}</style></head><body><p>Thanks &amp; see&nbsp;you — €5</p></body></html>').toString('base64'),
    ].join('\n')
    expect(parseMbox(mbox, ['me@example.com']).map((m) => [m.counterpart, m.subject, m.snippet])).toEqual([
      ['René <rene@example.org>', 'Quote —', 'Café at eight, the long line goes on. From here it is quoted.'],
      ['shop@example.org', 'Receipt', 'Thanks & see you — €5'],
    ])
  })

  it('reads WhatsApp exports from Android and iPhone, with multi-line messages', () => {
    const android = '10/22/26, 9:41 PM - Ilya: see you\nat 8\n10/22/26, 9:45 PM - Sam: 👍\n10/22/26, 9:46 PM - Messages are end-to-end encrypted'
    const m = parseWhatsApp(android, 'WhatsApp Chat with Sam.txt', ['ilya'])
    expect(m.map((x) => [x.direction, x.counterpart, x.snippet])).toEqual([
      ['out', 'Sam', 'see you\nat 8'],
      ['in', 'Sam', '👍'],
    ])
    expect(m[0]!.at).toBe(new Date(2026, 9, 22, 21, 41).getTime())

    const iphone = '[22/10/2026, 21:41:05] Ilya: hello'
    expect(parseWhatsApp(iphone, 'WhatsApp Chat - Sam.txt', ['Ilya'])[0]).toMatchObject({ direction: 'out', counterpart: 'Sam', at: new Date(2026, 9, 22, 21, 41, 5).getTime() })
  })

  it('reads mbox headers, sent when From is one of your addresses', () => {
    const mbox = [
      'From 123@xxx Thu Oct 22 10:00:00 +0000 2026',
      'From: Ilya <ME@example.com>',
      'To: Sam <sam@example.org>',
      'Subject: =?UTF-8?B?UXVvdGUg4oCU?=',
      'Date: Thu, 22 Oct 2026 10:00:00 +0000',
      'Content-Type: text/plain',
      '',
      'Here is the quote.',
      'From 456@xxx Thu Oct 22 11:00:00 +0000 2026',
      'From: Sam <sam@example.org>',
      'Subject: Re: Quote',
      'Date: Thu, 22 Oct 2026 11:00:00 +0000',
      '',
      'Thanks',
    ].join('\n')
    expect(parseMbox(mbox, ['me@example.com'])).toEqual([
      { channel: 'email', direction: 'out', counterpart: 'Sam <sam@example.org>', subject: 'Quote —', snippet: 'Here is the quote.', at: Date.parse('2026-10-22T10:00:00Z'), durationS: null },
      { channel: 'email', direction: 'in', counterpart: 'Sam <sam@example.org>', subject: 'Re: Quote', snippet: 'Thanks', at: Date.parse('2026-10-22T11:00:00Z'), durationS: null },
    ])
  })
})

describe('a backup read piece by piece', () => {
  // Cut anywhere (inside a tag, a "From " line, a two-byte letter), the pieces read as the whole does.
  const pieces = (text: string, size: number) => {
    const data = new TextEncoder().encode(text)
    return Array.from({ length: Math.ceil(data.length / size) }, (_, i) => data.subarray(i * size, (i + 1) * size))
  }
  const me = { names: ['Ilya'], emails: ['me@example.com'] }

  it('reads mail the same in pieces of any size', () => {
    const mbox = Array.from({ length: 12 }, (_, i) => `From x@y Thu Oct 22 0${i % 10}:00:00 2026\nFrom: ${i % 2 ? 'me@example.com' : 'Zoë <zoe@example.com>'}\nTo: sam@example.com\nSubject: Note ${i}\nDate: Thu, 22 Oct 2026 10:${String(i).padStart(2, '0')}:00 +0000\n\nHéllo ${i}\n>From the start of a line\n\n`).join('')
    const whole = parseMbox(mbox, me.emails)
    expect(whole).toHaveLength(12)
    for (const size of [1, 7, 64, 1000, 1 << 20]) expect(parseCommsChunks('mail.mbox', pieces(mbox, size), me)).toEqual({ messages: whole })
  })

  it('reads texts, calls and picture messages the same in pieces of any size', () => {
    const xml =
      '<?xml version="1.0"?><smses count="3">' +
      Array.from({ length: 10 }, (_, i) => `<sms address="+1555000${i}" date="${1790000000000 + i * 1000}" type="${1 + (i % 2)}" body="Tëxt ${i}" contact_name="Sam" />\n`).join('') +
      '<mms date="1790000100000" msg_box="2" address="+15550001~+15550002" contact_name="(Unknown)"><parts><part ct="application/smil" text="null" /><part ct="text/plain" text="Picture this" /><part ct="image/jpeg" data="AAAA" /></parts></mms>' +
      '<call number="+15550009" date="1790000200000" type="3" duration="0" /></smses>'
    const whole = parseSmsBackup(xml)
    expect(whole).toHaveLength(12)
    for (const size of [1, 13, 100, 1 << 20]) expect(parseCommsChunks('sms.xml', pieces(xml, size), me)).toEqual({ messages: whole })
  })
})
