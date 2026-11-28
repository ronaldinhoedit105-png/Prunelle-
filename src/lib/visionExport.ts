import { jsPDF } from 'jspdf';
import type { PrunelleVisionReport } from '../types/prunelle';

function slugifyFilename(input: string): string {
  return (
    (input || 'analyse')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'rapport'
  );
}

/**
 * Normalizes punctuation and strips non-Latin1 characters (e.g. emojis, œ)
 * so jsPDF's WinAnsi Helvetica font renders crisp French text with accents.
 */
function sanitizeForPdf(text: string): string {
  return (text || '')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u0153/g, 'oe')
    .replace(/\u0152/g, 'OE')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '')
    .trim();
}

export function buildVisionPlainText(report: PrunelleVisionReport): string {
  const dateStr = new Date().toLocaleString('fr-FR', {
    dateStyle: 'long',
    timeStyle: 'short',
  });

  const lines: string[] = [
    '====================================================================',
    'PRUNELLE VISION — COMPTE-RENDU D’ANALYSE VIDÉO IA',
    '====================================================================',
    `Titre       : ${report.title || 'Analyse vidéo'}`,
    `Source      : ${report.sourceLabel || 'Vidéo'}`,
    `Date export : ${dateStr}`,
    `Score global: ${report.overallScore}/100`,
    '',
  ];

  if (report.limitationsNote) {
    lines.push(`NOTE : ${report.limitationsNote}`, '');
  }

  lines.push(
    '1. RÉSUMÉ & COMPRÉHENSION DU CONTENU',
    '--------------------------------------------------------------------',
    report.summary || '—',
    '',
    '2. POINTS FORTS',
    '--------------------------------------------------------------------',
    ...(report.strengths?.length ? report.strengths.map((s) => `  + ${s}`) : ['  —']),
    '',
    '3. POINTS FAIBLES À CORRIGER',
    '--------------------------------------------------------------------',
    ...(report.weaknesses?.length ? report.weaknesses.map((w) => `  - ${w}`) : ['  —']),
    ''
  );

  if (report.scenes?.length) {
    lines.push(
      '4. DÉCOUPAGE DES SCÈNES & MOMENTS CLÉS',
      '--------------------------------------------------------------------'
    );
    report.scenes.forEach((sc, idx) => {
      lines.push(
        `  [${sc.timestamp}] Scène ${idx + 1} : ${sc.title}`,
        `     Visuel     : ${sc.visualNotes}`,
        `     Transition : ${sc.transitionNotes}`,
        ''
      );
    });
  }

  lines.push(
    '5. ÉVALUATION TECHNIQUE & ÉDITORIALE',
    '--------------------------------------------------------------------',
    `  • Montage & rythme  : ${report.pacingAndEditing || '—'}`,
    `  • Qualité visuelle  : ${report.visualQuality || '—'}`,
    `  • Accroche (Hook)   : ${report.hookAnalysis || '—'}`,
    '',
    '6. AMÉLIORATIONS RECOMMANDÉES',
    '--------------------------------------------------------------------',
    ...(report.improvements?.length
      ? report.improvements.map((imp, idx) => `  ${idx + 1}. ${imp}`)
      : ['  —']),
    ''
  );

  if (report.suggestedHashtags?.length) {
    lines.push(
      '7. HASHTAGS SUGGÉRÉS',
      '--------------------------------------------------------------------',
      '  ' + report.suggestedHashtags.map((t) => `#${t.replace(/^#/, '')}`).join(' '),
      ''
    );
  }

  lines.push(
    '8. CONCLUSION GÉNÉRALE',
    '--------------------------------------------------------------------',
    report.conclusion || '—',
    ''
  );

  return lines.join('\n');
}

export function exportVisionReportAsText(report: PrunelleVisionReport): string {
  const content = buildVisionPlainText(report);
  const filename = `prunelle-vision-${slugifyFilename(report.title)}.txt`;
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export function exportVisionReportAsPdf(report: PrunelleVisionReport): string {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const maxWidth = pageWidth - margin * 2;
  let y = 0;

  // Header band
  doc.setFillColor(15, 36, 33); // #0F2421
  doc.rect(0, 0, pageWidth, 38, 'F');

  doc.setTextColor(110, 231, 183); // emerald-300
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('PRUNELLE VISION  |  RAPPORT D\'ANALYSE VIDEO IA', margin, 12);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  const titleLines = doc.splitTextToSize(sanitizeForPdf(report.title || 'Analyse video'), maxWidth - 36);
  doc.text(titleLines.slice(0, 2), margin, 20);

  doc.setTextColor(180, 215, 205);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const sourceLine = sanitizeForPdf(
    `Source : ${report.sourceLabel || 'Video'}  |  Exporte le ${new Date().toLocaleDateString('fr-FR')}`
  );
  doc.text(doc.splitTextToSize(sourceLine, maxWidth - 36).slice(0, 1), margin, 32);

  // Score badge on header right
  doc.setFillColor(16, 185, 129);
  doc.roundedRect(pageWidth - margin - 28, 10, 28, 18, 3, 3, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('SCORE', pageWidth - margin - 14, 15.5, { align: 'center' });
  doc.setFontSize(13);
  doc.text(`${report.overallScore}/100`, pageWidth - margin - 14, 24, { align: 'center' });

  y = 47;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 16) {
      doc.addPage();
      y = 18;
    }
  };

  const addSectionHeading = (title: string) => {
    ensureSpace(14);
    doc.setFillColor(238, 246, 244);
    doc.roundedRect(margin, y - 4, maxWidth, 7.5, 1.5, 1.5, 'F');
    doc.setTextColor(15, 92, 77);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(sanitizeForPdf(title), margin + 2.5, y + 1);
    y += 8;
  };

  const addParagraph = (text: string, indent = 0, fontSize = 9.5) => {
    const clean = sanitizeForPdf(text);
    if (!clean) return;
    doc.setTextColor(30, 41, 39);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    const wrapped = doc.splitTextToSize(clean, maxWidth - indent) as string[];
    wrapped.forEach((line) => {
      ensureSpace(5.5);
      doc.text(line, margin + indent, y);
      y += 4.8;
    });
    y += 1.5;
  };

  const addBulletList = (items: string[], bullet = '-') => {
    if (!items || items.length === 0) {
      addParagraph('Aucun element signale.', 2);
      return;
    }
    items.forEach((item) => {
      addParagraph(`${bullet} ${item}`, 2, 9.2);
    });
  };

  if (report.limitationsNote) {
    addSectionHeading('Note sur la source');
    addParagraph(report.limitationsNote);
  }

  addSectionHeading('1. Resume & comprehension du contenu');
  addParagraph(report.summary);

  addSectionHeading('2. Points forts');
  addBulletList(report.strengths || [], '+');

  addSectionHeading('3. Points faibles a corriger');
  addBulletList(report.weaknesses || [], '-');

  if (report.scenes && report.scenes.length > 0) {
    addSectionHeading('4. Decoupage des scenes & moments cles');
    report.scenes.forEach((sc, idx) => {
      ensureSpace(16);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 36, 33);
      doc.text(
        sanitizeForPdf(`[${sc.timestamp}] Scene ${idx + 1} : ${sc.title}`),
        margin + 2,
        y
      );
      y += 4.8;
      addParagraph(sc.visualNotes, 4, 9);
      if (sc.transitionNotes) {
        addParagraph(`Transition / Mouvement : ${sc.transitionNotes}`, 4, 8.8);
      }
    });
  }

  addSectionHeading('5. Evaluation technique & editoriale');
  addParagraph(`Montage & rythme : ${report.pacingAndEditing}`, 2);
  addParagraph(`Qualite visuelle : ${report.visualQuality}`, 2);
  addParagraph(`Accroche (Hook) : ${report.hookAnalysis}`, 2);

  addSectionHeading('6. Ameliorations recommandees');
  (report.improvements || []).forEach((imp, idx) => {
    addParagraph(`${idx + 1}. ${imp}`, 2, 9.2);
  });

  if (report.suggestedHashtags && report.suggestedHashtags.length > 0) {
    addSectionHeading('7. Hashtags suggeres');
    addParagraph(
      report.suggestedHashtags.map((t) => `#${t.replace(/^#/, '')}`).join(' '),
      2
    );
  }

  addSectionHeading('8. Conclusion generale');
  addParagraph(report.conclusion);

  // Page footer numbering
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120, 130, 128);
    doc.text(
      `PRUNELLE VISION — Page ${p} / ${totalPages}`,
      pageWidth / 2,
      pageHeight - 8,
      { align: 'center' }
    );
  }

  const filename = `prunelle-vision-${slugifyFilename(report.title)}.pdf`;
  doc.save(filename);
  return filename;
}
