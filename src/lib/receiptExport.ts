import { jsPDF } from 'jspdf';
import type { ReceiptData } from './receiptPrinter';

const A4_WIDTH = 1240;  // 210 mm @ ~150 DPI
const A4_HEIGHT = 1754; // 297 mm @ ~150 DPI

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src || !src.startsWith('data:image/')) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const safe = String(text ?? '');
  if (!safe) return [];
  const paragraphs = safe.split(/\r?\n/);
  const result: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      result.push('');
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${line} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        result.push(line);
        // If a single word/IMEI is wider than maxWidth, break it safely.
        if (ctx.measureText(words[i]).width > maxWidth) {
          let chunk = '';
          for (const ch of words[i]) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
              result.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          line = chunk;
        } else {
          line = words[i];
        }
      }
    }
    if (line) result.push(line);
  }
  return result;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: 'image/png' | 'image/jpeg', quality = 0.94): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Impossible de générer le fichier image du reçu.'));
      },
      mime,
      quality
    );
  });
}

function safeFilename(ticket: string, prefix: string, ext: string): string {
  const clean = (ticket || 'ticket').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return `${prefix}-${clean || 'document'}.${ext}`;
}

/**
 * Rend une facture complète au format A4 (1240 × 1754 px) sur un Canvas haute netteté.
 * L'image générée est non modifiable et occupe toute la page A4 de manière équilibrée.
 */
export async function renderFullA4Canvas(
  data: ReceiptData,
  logoDataUrl?: string,
  options?: { cancelled?: boolean }
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = A4_WIDTH;
  canvas.height = A4_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Le navigateur ne permet pas de créer le document image.');

  const logo = logoDataUrl ? await loadImage(logoDataUrl) : null;
  const margin = 68;
  const contentW = A4_WIDTH - margin * 2;
  const fontStack = 'Manrope, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
  const monoStack = '"Courier New", Courier, monospace';

  // Fond blanc intégral + fin cadre document
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, A4_WIDTH, A4_HEIGHT);

  // Bande supérieure décorative discrète
  ctx.fillStyle = '#0b6b68';
  ctx.fillRect(0, 0, A4_WIDTH, 16);

  let y = margin;

  // === EN-TÊTE ===
  const headerTop = y;
  let brandTextX = margin;
  if (logo) {
    const maxLogoH = 104;
    const maxLogoW = 240;
    const ratio = Math.min(maxLogoW / logo.width, maxLogoH / logo.height, 1);
    const lw = logo.width * ratio;
    const lh = logo.height * ratio;
    ctx.drawImage(logo, margin, y, lw, lh);
    brandTextX = margin + lw + 26;
  }

  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 38px ${fontStack}`;
  ctx.fillText(data.storeName || 'Boutique', brandTextX, y + 2);

  let subY = y + 50;
  ctx.font = `600 20px ${fontStack}`;
  ctx.fillStyle = '#334155';
  if (data.rccm) {
    ctx.fillText(`RCCM : ${data.rccm}`, brandTextX, subY);
    subY += 28;
  }
  if (data.phone) {
    ctx.font = `500 20px ${fontStack}`;
    ctx.fillStyle = '#475569';
    ctx.fillText(`Tél : ${data.phone}`, brandTextX, subY);
    subY += 28;
  }

  // Bloc titre à droite
  const docTitle = (data.title || 'FACTURE').toUpperCase();
  ctx.textAlign = 'right';
  ctx.fillStyle = '#0b6b68';
  ctx.font = `800 42px ${fontStack}`;
  ctx.fillText(docTitle, A4_WIDTH - margin, headerTop);

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 22px ${monoStack}`;
  ctx.fillText(`N° ${data.ticket}`, A4_WIDTH - margin, headerTop + 54);

  ctx.fillStyle = '#475569';
  ctx.font = `500 19px ${fontStack}`;
  ctx.fillText(data.date, A4_WIDTH - margin, headerTop + 84);

  y = Math.max(subY, headerTop + 114) + 22;

  // Ligne de séparation épaisse
  ctx.fillStyle = '#0b6b68';
  ctx.fillRect(margin, y, contentW, 4);
  y += 28;

  // Bannière d'annulation si nécessaire
  if (options?.cancelled) {
    ctx.fillStyle = '#fef2f2';
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2;
    roundRect(ctx, margin, y, contentW, 58, 10);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#b91c1c';
    ctx.font = `800 24px ${fontStack}`;
    ctx.fillText('DOCUMENT ANNULÉ — SANS VALEUR COMPTABLE', A4_WIDTH / 2, y + 16);
    y += 80;
  }

  // === MÉTADONNÉES (2 COLONNES) ===
  const leftMeta: Array<[string, string]> = [
    ['Ticket', data.ticket],
    ...(data.ref ? [['Référence', data.ref] as [string, string]] : []),
    ['Date', data.date],
    ['Vendeur', data.seller || '—'],
    ...(data.details ?? []).map((d) => [d.label, d.value] as [string, string]),
  ];
  const metaRowH = 30;
  const metaBoxH = Math.max(126, leftMeta.length * metaRowH + 34);
  const gap = 28;
  const leftColW = Math.round(contentW * 0.58);
  const rightColW = contentW - leftColW - gap;

  // Carte gauche : détails document
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  roundRect(ctx, margin, y, leftColW, metaBoxH, 12);
  ctx.fill();
  ctx.stroke();

  let my = y + 18;
  for (const [k, v] of leftMeta) {
    ctx.textAlign = 'left';
    ctx.font = `600 18px ${fontStack}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText(`${k} :`, margin + 20, my);
    ctx.font = `700 18px ${k === 'Référence' || k === 'Ticket' ? monoStack : fontStack}`;
    ctx.fillStyle = '#0f172a';
    const valLines = wrapText(ctx, v, leftColW - 185);
    ctx.fillText(valLines[0] || '', margin + 165, my);
    my += metaRowH;
  }

  // Carte droite : client
  const rightX = margin + leftColW + gap;
  ctx.fillStyle = '#f0fdfa';
  ctx.strokeStyle = '#99f6e4';
  ctx.lineWidth = 1.5;
  roundRect(ctx, rightX, y, rightColW, metaBoxH, 12);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = `700 16px ${fontStack}`;
  ctx.fillStyle = '#0f766e';
  ctx.fillText('CLIENT', rightX + 22, y + 20);

  ctx.font = `800 24px ${fontStack}`;
  ctx.fillStyle = '#0f172a';
  const clientLines = wrapText(ctx, data.customer || 'Client comptoir', rightColW - 44);
  let cy = y + 50;
  for (const line of clientLines.slice(0, 3)) {
    ctx.fillText(line, rightX + 22, cy);
    cy += 30;
  }

  y += metaBoxH + 34;

  // === TABLEAU DES ARTICLES ===
  const colNameW = contentW - 110 - 185 - 205;
  const colQtyX = margin + colNameW;
  const colUnitX = colQtyX + 110;
  const colTotalX = colUnitX + 185;

  // En-tête du tableau
  ctx.fillStyle = '#0f172a';
  roundRect(ctx, margin, y, contentW, 50, 8);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 18px ${fontStack}`;
  ctx.textAlign = 'left';
  ctx.fillText('DÉSIGNATION / LIBELLÉ', margin + 20, y + 16);
  ctx.textAlign = 'center';
  ctx.fillText('QTÉ', colQtyX + 55, y + 16);
  ctx.textAlign = 'right';
  ctx.fillText('P.U.', colUnitX + 165, y + 16);
  ctx.fillText('TOTAL', colTotalX + 185, y + 16);
  y += 50;

  // Calcul des lignes et rendu avec limite de sécurité avant le pied de page
  const footerReserve = 470;
  const maxTableBottom = A4_HEIGHT - footerReserve;

  // Ajuste dynamiquement la taille de police si beaucoup d'articles
  const lineCount = data.lines.length;
  const bodyFontPx = lineCount > 14 ? 17 : lineCount > 9 ? 19 : 21;
  const rowPadY = lineCount > 14 ? 10 : lineCount > 9 ? 14 : 18;
  const subFontPx = Math.max(14, bodyFontPx - 4);

  data.lines.forEach((line, idx) => {
    ctx.font = `700 ${bodyFontPx}px ${fontStack}`;
    const nameLines = wrapText(ctx, line.name, colNameW - 32);
    ctx.font = `500 ${subFontPx}px ${monoStack}`;
    const imeiLines = line.imei ? wrapText(ctx, `IMEI : ${line.imei}`, colNameW - 32) : [];

    const rowH = Math.max(
      bodyFontPx + rowPadY * 2,
      nameLines.length * (bodyFontPx + 6) + imeiLines.length * (subFontPx + 5) + rowPadY * 2 - 4
    );

    if (y + rowH > maxTableBottom && idx > 0) {
      // Ne déborde jamais sur le bloc des totaux
      return;
    }

    if (idx % 2 === 1) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(margin, y, contentW, rowH);
    }

    // Ligne horizontale basse
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(margin, y + rowH);
    ctx.lineTo(margin + contentW, y + rowH);
    ctx.stroke();

    // Désignation
    let ly = y + rowPadY;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 ${bodyFontPx}px ${fontStack}`;
    for (const nl of nameLines) {
      ctx.fillText(nl, margin + 20, ly);
      ly += bodyFontPx + 6;
    }
    if (imeiLines.length > 0) {
      ctx.fillStyle = '#475569';
      ctx.font = `500 ${subFontPx}px ${monoStack}`;
      for (const il of imeiLines) {
        ctx.fillText(il, margin + 20, ly);
        ly += subFontPx + 5;
      }
    }

    // Colonnes chiffrées
    const numY = y + rowPadY;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0f172a';
    ctx.font = `600 ${bodyFontPx}px ${fontStack}`;
    ctx.fillText(line.qty, colQtyX + 55, numY);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#334155';
    ctx.font = `500 ${bodyFontPx}px ${fontStack}`;
    ctx.fillText(line.unit, colUnitX + 165, numY);

    ctx.fillStyle = '#0f172a';
    ctx.font = `800 ${bodyFontPx}px ${fontStack}`;
    ctx.fillText(line.total, colTotalX + 185, numY);

    y += rowH;
  });

  // Encadré subtil jusqu'au bas du tableau pour un vrai rendu pleine page A4
  const tableEndTarget = Math.max(y, A4_HEIGHT - footerReserve - 24);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(margin, y);
  ctx.lineTo(margin, tableEndTarget);
  ctx.moveTo(margin + contentW, y);
  ctx.lineTo(margin + contentW, tableEndTarget);
  ctx.moveTo(margin, tableEndTarget);
  ctx.lineTo(margin + contentW, tableEndTarget);
  ctx.stroke();

  // === ZONE BASSE : TOTAUX, PAIEMENTS, AVERTISSEMENT & SIGNATURES ===
  let by = tableEndTarget + 28;
  const bottomLeftW = Math.round(contentW * 0.50);
  const bottomRightW = contentW - bottomLeftW - 34;
  const bottomRightX = margin + bottomLeftW + 34;

  // Bloc droit : récapitulatif financier
  let ry = by;
  const drawSummaryRow = (label: string, value: string, bold = false, color = '#0f172a') => {
    ctx.textAlign = 'left';
    ctx.font = `${bold ? 700 : 500} 20px ${fontStack}`;
    ctx.fillStyle = bold ? color : '#475569';
    ctx.fillText(label, bottomRightX + 6, ry);
    ctx.textAlign = 'right';
    ctx.font = `${bold ? 800 : 700} 20px ${fontStack}`;
    ctx.fillStyle = color;
    ctx.fillText(value, bottomRightX + bottomRightW - 6, ry);
    ry += 32;
  };

  drawSummaryRow('Sous-total :', data.subtotal, false, '#0f172a');
  if (data.discount) drawSummaryRow('Remise :', `-${data.discount}`, false, '#b91c1c');
  if (data.tax) drawSummaryRow(data.taxLabel || 'TVA :', data.tax, false, '#0f172a');

  ry += 6;
  ctx.fillStyle = '#0f172a';
  roundRect(ctx, bottomRightX, ry, bottomRightW, 64, 10);
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 26px ${fontStack}`;
  ctx.fillText('TOTAL', bottomRightX + 20, ry + 18);
  ctx.textAlign = 'right';
  ctx.font = `800 30px ${fontStack}`;
  ctx.fillText(data.total, bottomRightX + bottomRightW - 20, ry + 16);
  ry += 82;

  for (const p of data.payments) {
    drawSummaryRow(`${p.label} :`, p.amount, false, '#334155');
  }
  if (data.change) {
    drawSummaryRow('Monnaie rendue :', `= ${data.change}`, true, '#0b6b68');
  }

  // Bloc gauche : avertissement officiel
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  roundRect(ctx, margin, by, bottomLeftW, 118, 10);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 17px ${fontStack}`;
  const warnLines = wrapText(ctx, data.warning.toUpperCase(), bottomLeftW - 36);
  let wy = by + Math.max(18, (118 - warnLines.length * 26) / 2);
  for (const wl of warnLines) {
    ctx.fillText(wl, margin + bottomLeftW / 2, wy);
    wy += 26;
  }

  // Zone signatures sous l'avertissement et les totaux
  const sigY = Math.max(by + 166, ry + 26);
  const sigW = Math.round((contentW - 64) / 2);

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(margin, sigY + 62);
  ctx.lineTo(margin + sigW, sigY + 62);
  ctx.moveTo(margin + sigW + 64, sigY + 62);
  ctx.lineTo(margin + contentW, sigY + 62);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748b';
  ctx.font = `600 16px ${fontStack}`;
  ctx.fillText('Signature & cachet du magasin', margin + sigW / 2, sigY + 72);
  ctx.fillText('Signature du client', margin + sigW + 64 + sigW / 2, sigY + 72);

  // Pied de page tout en bas de la feuille A4
  const footY = A4_HEIGHT - 102;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(margin, footY);
  ctx.lineTo(A4_WIDTH - margin, footY);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0b6b68';
  ctx.font = `800 22px ${fontStack}`;
  ctx.fillText(data.footer || `${data.storeName} vous remercie !`, A4_WIDTH / 2, footY + 18);

  ctx.fillStyle = '#94a3b8';
  ctx.font = `500 14px ${monoStack}`;
  const refLine = data.ref ? `Document non modifiable · Réf. ${data.ref}` : `Document non modifiable · Ticket ${data.ticket}`;
  ctx.fillText(refLine, A4_WIDTH / 2, footY + 52);

  return canvas;
}

/**
 * Génère une image PNG non modifiable de la facture / du reçu (format pleine page A4).
 */
export async function buildReceiptImageBlob(
  data: ReceiptData,
  logoDataUrl?: string,
  options?: { cancelled?: boolean }
): Promise<{ blob: Blob; filename: string }> {
  const canvas = await renderFullA4Canvas(data, logoDataUrl, options);
  const blob = await canvasToBlob(canvas, 'image/png');
  return { blob, filename: safeFilename(data.ticket, 'recu', 'png') };
}

/**
 * Génère un fichier PDF pleine page A4 (210 × 297 mm) non modifiable (image vectorisée dans la page PDF).
 */
export async function buildFullA4PdfBlob(
  data: ReceiptData,
  logoDataUrl?: string,
  options?: { cancelled?: boolean }
): Promise<{ blob: Blob; filename: string }> {
  const canvas = await renderFullA4Canvas(data, logoDataUrl, options);
  const imgData = canvas.toDataURL('image/jpeg', 0.94);

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  const blob = pdf.output('blob');
  return { blob, filename: safeFilename(data.ticket, 'facture-A4', 'pdf') };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    anchor.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

/**
 * Partage un fichier réel (PNG photo ou PDF non modifiable) via la feuille de partage native
 * (compatible WhatsApp mobile). Sur ordinateur ou si le navigateur ne prend pas en charge le partage
 * de fichiers, le fichier est téléchargé automatiquement pour envoi direct en pièce jointe WhatsApp.
 */
export async function shareReceiptFile(
  blob: Blob,
  filename: string,
  title: string
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        title,
        files: [file],
      });
      return 'shared';
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
      // Repli propre vers le téléchargement si la feuille native échoue
    }
  }

  downloadBlob(blob, filename);
  return 'downloaded';
}
