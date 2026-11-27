import { writeFileSync } from 'node:fs'

const [out, ...lines] = process.argv.slice(2)
if (out === undefined || lines.length === 0) {
  console.error('usage: make-pdf.ts OUT LINE [LINE...]   (one page, one text line per argument, no parentheses or backslashes)')
  process.exit(2)
}

const content = `BT /F1 18 Tf 72 720 Td ${lines.map((line) => `(${line}) Tj 0 -30 Td`).join(' ')} ET`
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
]

let body = '%PDF-1.4\n'
const offsets = objects.map((object, index) => {
  const offset = body.length
  body += `${String(index + 1)} 0 obj\n${object}\nendobj\n`
  return offset
})
const xref = body.length
body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`
writeFileSync(out, body, 'latin1')
