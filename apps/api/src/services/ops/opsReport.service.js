'use strict';

/** Monthly PDF report. Names, scores and counts only: no student data, no phone numbers. */
const PDFDocument = require('pdfkit');
const scoreService = require('./opsScore.service');

const COLORS = { green: '#15803d', yellow: '#a16207', red: '#b91c1c' };
const fmt = (x) => (x === null || x === undefined ? '-' : String(Math.round(x)));

/** Streams the PDF into `out` (a writable, e.g. the HTTP response). */
const monthlyPdf = async (viewer, monthKey, out, { now = new Date(), companyName = 'Spheronix Technology Pvt. Ltd.' } = {}) => {
  const card = await scoreService.scorecard(viewer, { period: 'month', key: monthKey, now });
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Ops report ${card.key}`, Author: companyName } });
  doc.pipe(out);

  doc.fontSize(16).font('Helvetica-Bold').text(companyName);
  doc.fontSize(12).font('Helvetica').text(`Monthly performance report: ${card.key}`);
  doc.fontSize(8).fillColor('#555').text(`Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by ${viewer.name}. Bands: green ${card.bands.green}+, yellow ${card.bands.yellow}-${card.bands.green - 1}, red below ${card.bands.yellow}.`);
  doc.moveDown(1).fillColor('#000');

  const cols = [
    ['Name', 120],
    ['Role', 62],
    ['Attend.', 44],
    ['Output', 44],
    ['Quality', 44],
    ['Results', 44],
    ['Total', 40],
    ['Days', 40],
    ['Tasks V/R/F', 77],
  ];
  const drawRow = (vals, y, bold = false, color = null) => {
    let x = 40;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    vals.forEach((v, i) => {
      doc.fillColor(i === 6 && color ? color : '#000').text(String(v), x + 2, y, { width: cols[i][1] - 4, ellipsis: true });
      x += cols[i][1];
    });
  };
  let y = doc.y;
  drawRow(cols.map((c) => c[0]), y, true);
  y += 14;
  doc.moveTo(40, y - 3).lineTo(555, y - 3).strokeColor('#999').stroke();
  for (const r of card.rows) {
    if (y > 770) {
      doc.addPage();
      y = 40;
    }
    const d = r.details || {};
    drawRow(
      [r.user.name, r.role, fmt(r.parts.attendance), fmt(r.parts.output), fmt(r.parts.quality), fmt(r.parts.results), fmt(r.total), `${d.presentDays || 0}/${d.workingDays || 0}`, `${d.verified || 0}/${d.review || 0}/${d.flagged || 0}`],
      y,
      false,
      COLORS[r.band],
    );
    y += 14;
  }
  doc.moveDown(2);
  doc.x = 40;
  doc.y = y + 10;
  doc.font('Helvetica').fontSize(8).fillColor('#555').text('Days = days present / working days (approved leave excluded). Tasks = verified / needs review / flagged. A part shown as "-" had no data and is left out of the total.', { width: 515 });
  doc.end();
  return card;
};

module.exports = { monthlyPdf };
