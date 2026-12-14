import { queryOne } from './localDb';
import { lifecycleLabel } from '../lib/utils';

export interface ExistingImeiMatch {
  id: string;
  imei1: string;
  imei2: string | null;
  lifecycle_status: string;
  sold_at: string | null;
  variant_id: string;
  product_id: string | null;
  brand: string | null;
  model: string | null;
  sku: string | null;
  ticket_number: string | null;
}

/** Extrait les 15 chiffres d'un IMEI si le code scanné correspond à un format IMEI. */
export function extractImeiDigits(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length === 15 ? digits : '';
}

/**
 * Recherche un IMEI déjà enregistré (en stock, vendu, en SAV, repris ou retiré)
 * afin d'empêcher son réenregistrement comme nouveau téléphone.
 */
export async function findExistingImei(code: string): Promise<ExistingImeiMatch | null> {
  const raw = code.trim();
  if (!raw) return null;
  const digits = extractImeiDigits(raw);

  const match = await queryOne<Omit<ExistingImeiMatch, 'ticket_number'>>(
    `SELECT iu.id, iu.imei1, iu.imei2, iu.lifecycle_status, iu.sold_at, iu.variant_id,
            p.id AS product_id, p.brand, p.model, pv.sku
     FROM imei_units iu
     LEFT JOIN product_variants pv ON pv.id = iu.variant_id
     LEFT JOIN products p ON p.id = pv.product_id
     WHERE iu.imei1 = $1 OR iu.imei2 = $1
        OR ($2 <> '' AND (iu.imei1 = $2 OR iu.imei2 = $2))
     LIMIT 1`,
    [raw, digits]
  );
  if (!match) return null;

  let ticket_number: string | null = null;
  if (match.lifecycle_status !== 'in_stock') {
    const sale = await queryOne<{ ticket_number: string }>(
      `SELECT s.ticket_number
       FROM sale_lines sl
       JOIN sales s ON s.id = sl.sale_id
       WHERE sl.imei_unit_id = $1 AND s.status <> 'cancelled'
       ORDER BY s.sale_date DESC
       LIMIT 1`,
      [match.id]
    );
    ticket_number = sale?.ticket_number ?? null;
  }

  return { ...match, ticket_number };
}

export function formatExistingImeiError(existing: ExistingImeiMatch): string {
  const productLabel = [existing.brand, existing.model].filter(Boolean).join(' ').trim() || 'Appareil enregistré';
  const ticketPart = existing.ticket_number ? ` · ticket ${existing.ticket_number}` : '';
  if (existing.lifecycle_status === 'sold') {
    return `Enregistrement refusé : l’IMEI ${existing.imei1} (${productLabel}${ticketPart}) a déjà été vendu. Il ne peut plus être enregistré comme un nouveau téléphone.`;
  }
  if (existing.lifecycle_status === 'in_stock') {
    return `Enregistrement refusé : l’IMEI ${existing.imei1} (${productLabel}) est déjà en stock.`;
  }
  return `Enregistrement refusé : l’IMEI ${existing.imei1} (${productLabel}${ticketPart}) existe déjà dans l’historique (statut : ${lifecycleLabel(existing.lifecycle_status)}).`;
}
