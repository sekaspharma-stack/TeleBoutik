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
 * Vérifie si une unité IMEI (ou toute autre fiche partageant le même IMEI1/IMEI2)
 * figure déjà dans une vente non annulée.
 */
export async function findSoldSaleForImei(params: {
  imeiUnitId?: string | null;
  imei1?: string | null;
  imei2?: string | null;
}): Promise<{ ticket_number: string; imei1: string } | null> {
  const unitId = params.imeiUnitId?.trim() || '';
  const imei1 = params.imei1?.trim() || '';
  const imei2 = params.imei2?.trim() || '';
  const d1 = extractImeiDigits(imei1);
  const d2 = extractImeiDigits(imei2);

  return queryOne<{ ticket_number: string; imei1: string }>(
    `SELECT s.ticket_number, iu.imei1
     FROM sale_lines sl
     JOIN sales s ON s.id = sl.sale_id
     JOIN imei_units iu ON iu.id = sl.imei_unit_id
     WHERE s.status <> 'cancelled'
       AND (
         ($1 <> '' AND sl.imei_unit_id = $1)
         OR ($2 <> '' AND (iu.imei1 = $2 OR iu.imei2 = $2))
         OR ($3 <> '' AND (iu.imei1 = $3 OR iu.imei2 = $3))
         OR ($4 <> '' AND (iu.imei1 = $4 OR iu.imei2 = $4))
         OR ($5 <> '' AND (iu.imei1 = $5 OR iu.imei2 = $5))
       )
     ORDER BY s.sale_date DESC
     LIMIT 1`,
    [unitId, imei1, imei2, d1, d2]
  );
}

/**
 * Recherche un IMEI déjà enregistré (en stock, vendu, en SAV, repris ou retiré)
 * afin d'empêcher son réenregistrement comme nouveau téléphone ou sa revente.
 * Les fiches vendues (ou liées à une vente active) sont toujours prioritaires.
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
     ORDER BY
       CASE
         WHEN iu.lifecycle_status = 'sold' THEN 0
         WHEN EXISTS (
           SELECT 1 FROM sale_lines sl
           JOIN sales s ON s.id = sl.sale_id
           WHERE sl.imei_unit_id = iu.id AND s.status <> 'cancelled'
         ) THEN 0
         WHEN iu.lifecycle_status <> 'in_stock' THEN 1
         ELSE 2
       END,
       iu.sold_at DESC NULLS LAST,
       iu.received_at DESC NULLS LAST
     LIMIT 1`,
    [raw, digits]
  );
  if (!match) return null;

  const activeSale = await findSoldSaleForImei({
    imeiUnitId: match.id,
    imei1: match.imei1,
    imei2: match.imei2,
  });

  if (activeSale) {
    return {
      ...match,
      lifecycle_status: 'sold',
      ticket_number: activeSale.ticket_number,
    };
  }

  return { ...match, ticket_number: null };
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
