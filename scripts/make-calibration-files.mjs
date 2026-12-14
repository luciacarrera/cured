// Writes the printable calibration files to public/:
//   calibration-marker-30mm.svg / -30mm-a4.pdf        30 mm marker (ArUco id 23)
//   calibration-marker-1.25in.svg / -1.25in-letter.pdf 1¼ in marker (ArUco id 24)
//   calibration-sheet.pdf  30 mm marker with the finger guide from backend/server.py
// Each marker file carries the print instructions. The SVGs and the sheet are
// cropped to the drawing: a page wider than the printable area gets shrunk by
// browsers (Chrome printed a full-page SVG marker at 27 mm).
import { writeFileSync } from 'node:fs'

// Marker cells (column, row) on a 6 x 6 grid, ArUco DICT_4X4_50.
const MARKER_23 = [
  [0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0],
  [0, 1], [3, 1], [5, 1],
  [0, 2], [3, 2], [5, 2],
  [0, 3], [2, 3], [3, 3], [4, 3], [5, 3],
  [0, 4], [1, 4], [2, 4], [4, 4], [5, 4],
  [0, 5], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5],
]
const MARKER_24 = [
  [0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0],
  [0, 1], [5, 1],
  [0, 2], [4, 2], [5, 2],
  [0, 3], [1, 3], [3, 3], [4, 3], [5, 3],
  [0, 4], [1, 4], [5, 4],
  [0, 5], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5],
]

const pt = mm => (mm * 72 / 25.4).toFixed(3)

/** A one-page PDF of w x h mm; draw(page) adds content with y measured from the top. */
function pdf(w, h, draw) {
  const ops = []
  const Y = mm => pt(h - mm)
  const page = {
    marker(cells, x, y, side) {
      const cell = side / 6
      ops.push('0 g')
      for (const [c, r] of cells) ops.push(`${pt(x + c * cell)} ${Y(y + (r + 1) * cell)} ${pt(cell)} ${pt(cell)} re`)
      ops.push('f')
    },
    line(points, width = 0.3, gray = 0) {
      ops.push(`${gray} G ${pt(width)} w 1 J 1 j`)
      ops.push(points.map(([px, py], i) => `${pt(px)} ${Y(py)} ${i ? 'l' : 'm'}`).join(' ') + ' S')
    },
    text(x, y, size, s, bold = false) {
      const escaped = s.replace(/[\\()]/g, m => '\\' + m)
      ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${pt(x)} ${Y(y)} Td (${escaped}) Tj ET`)
    },
  }
  draw(page)
  const content = ops.join('\n')
  const objects = [
    // Ask viewers to print without "fit to page" scaling.
    '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt(w)} ${pt(h)}] ` +
      '/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(out, 'latin1')
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  // WinAnsi matches Latin-1 for the characters used here, including ¼.
  return Buffer.from(out, 'latin1')
}

const write = (name, data) => writeFileSync(new URL(`../public/${name}`, import.meta.url), data)

const instructions = label => [
  'Print at 100% / Actual size, not "Fit to page".',
  `The black square must measure ${label}.`,
]

/** Marker with its instructions on a full page, drawn from (x, y) mm. */
const markerPdf = (cells, side, label, page) => pdf(page.w, page.h, p => {
  p.marker(cells, 25, 25, side)
  instructions(label).forEach((s, i) => p.text(25, 25 + side + 9 + i * 6, 9, s))
})

/** Marker with its instructions, cropped to a 90 mm wide tile. */
function markerSvg(cells, side, label) {
  const cell = side / 6
  const d = cells.map(([c, r]) => `M${+(10 + c * cell).toFixed(4)} ${+(10 + r * cell).toFixed(4)}h${+cell.toFixed(4)}v${+cell.toFixed(4)}h${-cell.toFixed(4)}z`).join('')
  const h = side + 32
  const text = instructions(label).map((s, i) =>
    `<text x="10" y="${side + 19 + i * 6}">${s.replace(/"/g, '&quot;')}</text>`).join('')
  // One path, so viewers don't leave seams between cells.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="${h}mm" viewBox="0 0 90 ${h}">` +
    `<rect width="90" height="${h}" fill="white"/><path d="${d}"/>` +
    `<g font-family="Helvetica, Arial, sans-serif" font-size="3.175">${text}</g></svg>\n`
}

const A4 = { w: 210, h: 297 }
const LETTER = { w: 215.9, h: 279.4 }
write('calibration-marker-30mm.svg', markerSvg(MARKER_23, 30, '30 mm'))
write('calibration-marker-30mm-a4.pdf', markerPdf(MARKER_23, 30, '30 mm', A4))
write('calibration-marker-1.25in.svg', markerSvg(MARKER_24, 31.75, '1¼ in'))
write('calibration-marker-1.25in-letter.pdf', markerPdf(MARKER_24, 31.75, '1¼ in', LETTER))

// Placement sheet, 160 x 196 mm: fits inside Letter and A4 printer margins.
// Coordinates below are from the sheet's original Letter layout, shifted by OFFSET.
const OFFSET = { x: 20, y: 12 }
const MARKER = { x: 140, y: 60 }
// Same as PLACEMENT_MM in backend/server.py, relative to the marker's upper-left.
const GUIDE = [
  [-46, 72], [-46, 15], [-44, 7], [-39, 2], [-32, 0],
  [-25, 2], [-20, 7], [-18, 15], [-18, 72],
]
write('calibration-sheet.pdf', pdf(160, 196, page => {
  const at = (x, y) => [x - OFFSET.x, y - OFFSET.y]
  const text = (x, y, size, s, bold) => page.text(...at(x, y), size, s, bold)
  page.marker(MARKER_23, ...at(MARKER.x, MARKER.y), 30)
  page.line(GUIDE.map(([x, y]) => at(MARKER.x + x, MARKER.y + y)), 0.4, 0.35)
  // Fingertip ticks level with the top of the guide
  page.line([at(MARKER.x - 54, MARKER.y), at(MARKER.x - 49, MARKER.y)], 0.4, 0.35)
  page.line([at(MARKER.x - 15, MARKER.y), at(MARKER.x - 10, MARKER.y)], 0.4, 0.35)
  // 50 mm check ruler
  const ruler = { x: 94, y: 155 }
  page.line([at(ruler.x, ruler.y), at(ruler.x + 50, ruler.y)])
  for (let mm = 0; mm <= 50; mm++) {
    const len = mm % 10 === 0 ? 5 : mm % 5 === 0 ? 3.5 : 2
    page.line([at(ruler.x + mm, ruler.y), at(ruler.x + mm, ruler.y - len)])
  }
  text(25, 25, 16, 'Cured calibration sheet', true)
  text(25, 33, 10, 'Print at 100% / Actual size. Do not choose "Fit to page".')
  text(25, 39, 10, 'Check that the black square is 30 mm wide and the ruler is 50 mm long.')
  text(MARKER.x - 51, MARKER.y - 4, 8, 'Fingertip')
  text(MARKER.x, MARKER.y + 36, 8, '30 mm')
  text(ruler.x, ruler.y + 5, 8, '0')
  text(ruler.x + 47, ruler.y + 5, 8, '50 mm')
  ;[
    '1. Lay the paper flat in good light.',
    '2. Rest your finger on the outline, nail up, fingertip level with the ticks.',
    '3. Keep the whole marker in view and do not cover it.',
    '4. Take the top photo from straight above.',
  ].forEach((s, i) => text(25, 180 + i * 7, 10, s))
}))
