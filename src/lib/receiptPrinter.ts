/** Impression thermique best-effort. Le Web Bluetooth ne prend en charge que les imprimantes BLE exposant un service UART connu; les imprimantes Bluetooth classiques (SPP) nécessitent le pont natif Android/iOS ou RawBT sur Android. */
export type PrinterResult = { method: 'native' | 'ble' | 'rawbt'; deviceName?: string };
export type ThermalPrintOptions = { compatMode?: boolean };

type NativePrinterBridge = {
  printRawBytes?: (args: { base64: string; widthMm: number; encoding: 'escpos' }) => Promise<unknown> | unknown;
  printText?: (args: { text: string; widthMm: number }) => Promise<unknown> | unknown;
};
type BluetoothCharacteristicLike = {
  uuid?: string;
  properties?: { write?: boolean; writeWithoutResponse?: boolean };
  writeValue(value: BufferSource): Promise<void>;
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
};
type BluetoothServiceLike = { uuid?: string; getCharacteristic(uuid: string): Promise<BluetoothCharacteristicLike>; getCharacteristics?: () => Promise<BluetoothCharacteristicLike[]> };
type BluetoothServerLike = { getPrimaryService(uuid: string): Promise<BluetoothServiceLike>; getPrimaryServices?: () => Promise<BluetoothServiceLike[]> };
type BluetoothDeviceLike = { name?: string; gatt?: { connect(): Promise<BluetoothServerLike>; connected?: boolean; disconnect(): void } };
type BluetoothApiLike = { requestDevice(options: { acceptAllDevices?: boolean; filters?: Array<{ services?: string[]; namePrefix?: string }>; optionalServices?: string[] }): Promise<BluetoothDeviceLike> };

declare global { interface Window { teleboutikPrinter?: NativePrinterBridge } }

// Services BLE connus des imprimantes thermiques portables (Nordic UART, ISSC/Microchip, POS BLE, HM-10, Jieli, Feasycom...).
const CANDIDATE_SERVICES = [
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART (NUS)
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC / Microchip Transparent UART (Xprinter, P5_300A, etc.)
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Service POS BLE standard (MTP, RPP, Gprinter...)
  '000018f0-0000-1000-8000-00805f9b34fb', // Profil imprimante BLE
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 / UART générique
  '0000fff0-0000-1000-8000-00805f9b34fb', // PT-210 / MTP-II / RPP02N BLE
  '0000ff00-0000-1000-8000-00805f9b34fb', // UART générique FF00
  '0000ae30-0000-1000-8000-00805f9b34fb', // Jieli BLE printer
  '0000ae00-0000-1000-8000-00805f9b34fb', // Jieli UART alt
  '0000fee7-0000-1000-8000-00805f9b34fb', // Feasycom / POS BLE
];
const CANDIDATE_CHARACTERISTICS = [
  '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
  '49535343-8841-43f4-a8d4-ecbe34729bb3',
  '49535343-1e4d-4bd9-ba61-23c647249616',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  '00002af1-0000-1000-8000-00805f9b34fb',
  '0000ffe1-0000-1000-8000-00805f9b34fb',
  '0000ffe2-0000-1000-8000-00805f9b34fb',
  '0000fff2-0000-1000-8000-00805f9b34fb',
  '0000fff1-0000-1000-8000-00805f9b34fb',
  '0000ff02-0000-1000-8000-00805f9b34fb',
  '0000ff01-0000-1000-8000-00805f9b34fb',
  '0000ae01-0000-1000-8000-00805f9b34fb',
  '0000ae02-0000-1000-8000-00805f9b34fb',
  '0000fec7-0000-1000-8000-00805f9b34fb',
];

/**
 * Convertit le texte du re\u00e7u en ASCII imprimable par l'imprimante thermique.
 *
 * Cause des \u00ab ? \u00bb sur le ticket : Intl/toLocaleString('fr-FR') ins\u00e8re une espace fine
 * ins\u00e9cable (U+202F) comme s\u00e9parateur de milliers (\u00ab 2 250 \u00bb, \u00ab 427 500 \u00bb). Elle \u00e9tait
 * remplac\u00e9e par \u00ab ? \u00bb car hors ASCII. On convertit donc d'abord TOUTES les espaces Unicode
 * en espace normale, puis les symboles courants en \u00e9quivalents ASCII, et seulement ensuite
 * on retire les accents. Le \u00ab ? \u00bb ne subsiste que pour un caract\u00e8re r\u00e9ellement inconnu.
 */
function asciiSafe(value: string): string {
  return value
    // espaces Unicode : NBSP, espace fine, espace demi-cadratin, etc. + caract\u00e8res invisibles
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '')
    // symboles typographiques courants \u2192 ASCII
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u00ab\u00bb\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u2192\u21d2\u27a1]/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2248/g, '~')
    .replace(/\u00d7/g, 'x')
    .replace(/\u20ac/g, 'EUR')
    .replace(/[\u2022\u00b7]/g, '*')
    .replace(/\u0153/g, 'oe').replace(/\u0152/g, 'OE')
    .replace(/\u00e6/g, 'ae').replace(/\u00c6/g, 'AE')
    // accents : \u00e9 \u2192 e, \u00e7 \u2192 c, etc.
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E\n\r\t]/g, '?');
}
function wrapLine(line: string, width: number): string[] {
  const s = line.replace(/\s+/g, ' ').trim();
  if (!s) return [''];
  const result: string[] = [];
  for (let i = 0; i < s.length; i += width) result.push(s.slice(i, i + width));
  return result;
}
/** Hauteur maximale du logo imprimé (points). 100 px ≈ 4 Ko au lieu de 7 Ko : impression nettement plus rapide. */
const LOGO_MAX_HEIGHT = 100;

/**
 * Fin de ticket : UNE seule avance papier calibrée (ESC J n, n points ≈ n/8 mm) puis arrêt net.
 * Plus de lignes vides en rafale ni de GS V (coupe/avance) : le rouleau s'arrête de lui-même
 * juste après la dernière ligne, à la hauteur de la barre de déchirure.
 */
const FEED_END_DOTS = 56;
const END_OF_TICKET = [0x1b, 0x4a, FEED_END_DOTS];

async function buildLogoRaster(dataUrl: string, widthMm: number): Promise<Uint8Array> {
  const image = new Image();
  image.src = dataUrl;
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('Le logo de la boutique ne peut pas être chargé pour l’impression.'));
  });
  // Largeurs d’impression courantes : 384 points en 58 mm, 576 en 80 mm.
  const maxWidth = widthMm >= 80 ? 576 : 384;
  const scale = Math.min(maxWidth / image.naturalWidth, LOGO_MAX_HEIGHT / image.naturalHeight, 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Conversion du logo pour l’imprimante impossible.');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const rowBytes = Math.ceil(canvas.width / 8);
  const raster = new Uint8Array(8 + rowBytes * canvas.height);
  // GS v 0 : image raster ESC/POS, mode normal.
  raster.set([0x1d, 0x76, 0x30, 0x00, rowBytes & 0xff, (rowBytes >> 8) & 0xff, canvas.height & 0xff, (canvas.height >> 8) & 0xff]);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      const luminance = (pixels[i] * 299 + pixels[i + 1] * 587 + pixels[i + 2] * 114) / 1000;
      if (pixels[i + 3] > 20 && luminance < 160) {
        const offset = 8 + y * rowBytes + (x >> 3);
        raster[offset] |= 0x80 >> (x & 7);
      }
    }
  }
  return raster;
}
async function tryBuildLogoRaster(logoDataUrl: string | undefined, widthMm: number): Promise<Uint8Array> {
  if (!logoDataUrl) return new Uint8Array();
  try {
    return await buildLogoRaster(logoDataUrl, widthMm);
  } catch {
    // Repli sans logo : un problème d'image ne doit jamais bloquer le ticket texte.
    return new Uint8Array();
  }
}
async function buildEscPos(text: string, widthMm: number, logoDataUrl?: string): Promise<{ bytes: Uint8Array; hasLogo: boolean }> {
  const columns = widthMm >= 80 ? 48 : 32;
  const body = asciiSafe(text)
    .replace(/\u00a0/g, ' ')
    .replace(/\t+/g, '  |  ')
    .replace(/[ ]+\n/g, '\n')
    .split(/\r?\n/)
    .flatMap((line) => wrapLine(line, columns))
    .join('\n');
  const encoder = new TextEncoder();
  const content = encoder.encode(body + '\n');
  const logo = await tryBuildLogoRaster(logoDataUrl, widthMm);
  const bytes = new Uint8Array(2 + (logo.length ? logo.length + 6 : 0) + content.length + END_OF_TICKET.length);
  bytes.set([0x1b, 0x40], 0);
  let offset = 2;
  if (logo.length) {
    bytes.set([0x1b, 0x61, 0x01], offset); offset += 3; // centrer le logo
    bytes.set(logo, offset); offset += logo.length;
    bytes.set([0x1b, 0x61, 0x00], offset); offset += 3;
  }
  bytes.set(content, offset);
  bytes.set(END_OF_TICKET, offset + content.length);
  return { bytes, hasLogo: logo.length > 0 };
}
/** Données déjà formatées du reçu : une seule source pour l'écran, l'impression système et le thermique. */
export type ReceiptData = {
  storeName: string;
  rccm: string;
  phone: string;
  ticket: string;
  ref: string;
  date: string;
  seller: string;
  customer: string;
  lines: Array<{ name: string; imei?: string; qty: string; unit: string; total: string }>;
  subtotal: string;
  discount?: string;
  taxLabel?: string;
  tax?: string;
  total: string;
  payments: Array<{ label: string; amount: string }>;
  change: string;
  warning: string;
  footer: string;
  /** Titre du document (ex. « REÇU UNITÉS AIRTEL »). Absent pour le ticket de caisse classique. */
  title?: string;
  /** Lignes d'information supplémentaires affichées après le client (ex. téléphone, opérateur). */
  details?: Array<{ label: string; value: string }>;
};

type Seg = { text: string; center?: boolean; bold?: boolean; reverse?: boolean };

function wrapWords(value: string, width: number): string[] {
  const words = value.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const out: string[] = [];
  let current = '';
  for (let word of words) {
    while (word.length > width) {
      if (current) { out.push(current); current = ''; }
      out.push(word.slice(0, width)); word = word.slice(width);
    }
    if (!current) current = word;
    else if (current.length + 1 + word.length <= width) current += ' ' + word;
    else { out.push(current); current = word; }
  }
  if (current) out.push(current);
  return out.length ? out : [''];
}

/** Met en page le reçu en colonnes fixes (32 colonnes en 58 mm, 48 en 80 mm), comme le reçu de référence. */
function layoutReceipt(d: ReceiptData, columns: number, hasLogo: boolean): Seg[] {
  const a = asciiSafe;
  const segs: Seg[] = [];
  const rule = (ch: string) => segs.push({ text: ch.repeat(columns) });
  const centered = (text: string, bold = false) => wrapWords(a(text), columns).forEach((t) => segs.push({ text: t, center: true, bold }));
  const pair = (left: string, right: string, bold = false) => {
    const l = a(left), r = a(right);
    if (l.length + r.length + 1 <= columns) segs.push({ text: l + ' '.repeat(columns - l.length - r.length) + r, bold });
    else { wrapWords(l, columns).forEach((t) => segs.push({ text: t, bold })); segs.push({ text: r.padStart(columns), bold }); }
  };

  if (!hasLogo && d.storeName) centered(d.storeName, true);
  if (d.rccm) centered(`RCCM : ${d.rccm}`, true);
  if (d.phone) centered(`Tel: ${d.phone}`);
  if (d.title) centered(d.title, true);
  rule('=');
  pair('Ticket :', d.ticket, true);
  if (d.ref) wrapWords(a(`Ref. : ${d.ref}`), columns).forEach((t) => segs.push({ text: t }));
  pair('Date :', d.date);
  pair('Vendeur :', d.seller || '-');
  pair('Client :', d.customer, true);
  (d.details ?? []).forEach((x) => pair(`${x.label} :`, x.value));
  rule('-');

  const qtyW = 3;
  const puW = columns >= 48 ? 10 : 7;
  const totW = columns >= 48 ? 11 : 8;
  const nameW = columns - qtyW - puW - totW - 3;
  const inline = d.lines.every((l) => a(l.unit).length <= puW && a(l.total).length <= totW && a(l.qty).length <= qtyW);
  if (inline) {
    segs.push({ text: 'LIBELLE'.padEnd(nameW) + ' ' + 'QTE'.slice(0, qtyW).padStart(qtyW) + ' ' + 'P.U.'.padStart(puW) + ' ' + 'TOTAL'.padStart(totW) });
  } else {
    pair('LIBELLE', 'TOTAL');
  }
  rule('-');
  for (const line of d.lines) {
    if (inline) {
      const parts = wrapWords(a(line.name), nameW);
      segs.push({ text: parts[0].padEnd(nameW) + ' ' + a(line.qty).padStart(qtyW) + ' ' + a(line.unit).padStart(puW) + ' ' + a(line.total).padStart(totW), bold: true });
      parts.slice(1).forEach((t) => segs.push({ text: t, bold: true }));
    } else {
      wrapWords(a(line.name), columns).forEach((t) => segs.push({ text: t, bold: true }));
      pair(`${a(line.qty)} x ${a(line.unit)}`, line.total);
    }
    if (line.imei) { segs.push({ text: 'IMEI:' }); wrapWords(a(line.imei), columns).forEach((t) => segs.push({ text: t })); }
  }
  rule('-');
  pair('Sous-total :', d.subtotal);
  if (d.discount) pair('Remise :', `-${d.discount}`);
  if (d.tax) pair(d.taxLabel || 'TVA :', d.tax);
  const totalLabel = ' TOTAL :', totalValue = a(d.total) + ' ';
  segs.push({ text: totalLabel + ' '.repeat(Math.max(1, columns - totalLabel.length - totalValue.length)) + totalValue, bold: true, reverse: true });
  rule('-');
  d.payments.forEach((p) => pair(`${p.label} :`, p.amount));
  if (d.change) pair('Rendu :', `= ${d.change}`, true);

  // Encadré d'avertissement
  const inner = columns - 4;
  segs.push({ text: '+' + '-'.repeat(columns - 2) + '+' });
  wrapWords(a(d.warning).toUpperCase(), inner).forEach((t) => {
    const left = Math.floor((inner - t.length) / 2);
    segs.push({ text: '| ' + ' '.repeat(left) + t + ' '.repeat(inner - t.length - left) + ' |' });
  });
  segs.push({ text: '+' + '-'.repeat(columns - 2) + '+' });
  segs.push({ text: '' });
  centered(d.footer, true);
  return segs;
}

/** Texte brut (partage, pont natif « texte ») avec la même mise en page que le thermique. */
export function receiptToText(d: ReceiptData, widthMm = 58, hasLogo = false): string {
  const columns = widthMm >= 80 ? 48 : 32;
  return layoutReceipt(d, columns, hasLogo)
    .map((s) => (s.center ? ' '.repeat(Math.max(0, Math.floor((columns - s.text.length) / 2))) + s.text : s.text))
    .join('\n');
}

async function buildEscPosFromData(d: ReceiptData, widthMm: number, logoDataUrl?: string): Promise<{ bytes: Uint8Array; hasLogo: boolean }> {
  const columns = widthMm >= 80 ? 48 : 32;
  const encoder = new TextEncoder();
  const chunks: number[][] = [[0x1b, 0x40]];
  const logo = await tryBuildLogoRaster(logoDataUrl, widthMm);
  const hasLogo = logo.length > 0;
  if (hasLogo) {
    chunks.push([0x1b, 0x61, 0x01], Array.from(logo), [0x1b, 0x61, 0x00, 0x0a]);
  }
  for (const seg of layoutReceipt(d, columns, hasLogo)) {
    chunks.push([0x1b, 0x61, seg.center ? 1 : 0, 0x1b, 0x45, seg.bold ? 1 : 0, 0x1d, 0x42, seg.reverse ? 1 : 0]);
    chunks.push(Array.from(encoder.encode(seg.text + '\n')));
  }
  chunks.push([0x1b, 0x45, 0x00, 0x1d, 0x42, 0x00, 0x1b, 0x61, 0x00], END_OF_TICKET);
  return { bytes: Uint8Array.from(chunks.flat()), hasLogo };
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  return btoa(binary);
}

export function isAndroidBrowser(): boolean {
  return typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '');
}

export function isIosDevice(): boolean {
  return typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent || '');
}

export function isDirectThermalAvailable(): boolean {
  if (window.teleboutikPrinter?.printRawBytes || window.teleboutikPrinter?.printText) return true;
  return !!(navigator as Navigator & { bluetooth?: BluetoothApiLike }).bluetooth && window.isSecureContext;
}

async function resolveBleWritableCharacteristic(server: BluetoothServerLike, deviceName?: string): Promise<BluetoothCharacteristicLike> {
  const discoveredServices: BluetoothServiceLike[] = [];
  for (const serviceUuid of CANDIDATE_SERVICES) {
    try { discoveredServices.push(await server.getPrimaryService(serviceUuid)); }
    catch { /* service absent */ }
  }
  if (discoveredServices.length === 0 && server.getPrimaryServices) {
    try { discoveredServices.push(...(await server.getPrimaryServices())); }
    catch { /* découverte globale non autorisée */ }
  }
  if (discoveredServices.length === 0) {
    throw new Error(
      `L’imprimante « ${deviceName || 'sélectionnée'} » n’expose aucun service BLE d’impression compatible. ` +
      'Si c’est une imprimante Bluetooth classique (SPP), utilise le bouton « Via RawBT (Android) » ou « Impression système / PDF ». ' +
      'Vérifie aussi qu’elle n’est pas déjà connectée à un autre téléphone.'
    );
  }
  for (const service of discoveredServices) {
    for (const charUuid of CANDIDATE_CHARACTERISTICS) {
      try {
        const candidate = await service.getCharacteristic(charUuid);
        if (candidate.properties?.write || candidate.properties?.writeWithoutResponse || !candidate.properties) return candidate;
      } catch { /* caractéristique absente */ }
    }
    if (service.getCharacteristics) {
      try {
        const all = await service.getCharacteristics();
        const writable = all.find((item) => item.properties?.write) || all.find((item) => item.properties?.writeWithoutResponse);
        if (writable) return writable;
      } catch { /* lecture des caractéristiques refusée */ }
    }
  }
  throw new Error('Service Bluetooth détecté, mais aucun canal d’écriture compatible n’a été trouvé sur cette imprimante.');
}

async function prepareEscPosPayload(receiptElement: HTMLElement, widthMm: number, data?: ReceiptData, options?: ThermalPrintOptions) {
  const logo = options?.compatMode ? null : (receiptElement.querySelector('img') as HTMLImageElement | null);
  const logoDataUrl = logo?.src?.startsWith('data:image/') ? logo.src : undefined;
  const text = data ? receiptToText(data, widthMm, false) : (receiptElement.innerText || receiptElement.textContent || '');
  if (!text.trim()) throw new Error('Le contenu du reçu est vide.');
  const built = data
    ? await buildEscPosFromData(data, widthMm, logoDataUrl)
    : await buildEscPos(text, widthMm, logoDataUrl);
  return { ...built, text };
}

/** Imprime via l'application Android RawBT (idéal pour les imprimantes Bluetooth Classiques SPP non BLE). */
export async function printViaRawBt(receiptElement: HTMLElement, widthMm: number, data?: ReceiptData, options?: ThermalPrintOptions): Promise<PrinterResult> {
  const { bytes } = await prepareEscPosPayload(receiptElement, widthMm, data, options);
  const link = document.createElement('a');
  link.href = `rawbt:base64,${toBase64(bytes)}`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => link.remove(), 1000);
  return { method: 'rawbt' };
}

/** Imprime les données extraites du même contenu de reçu affiché par TicketModal. */
export async function printThermalReceipt(
  receiptElement: HTMLElement,
  widthMm: number,
  data?: ReceiptData,
  options?: ThermalPrintOptions,
): Promise<PrinterResult> {
  const { bytes, hasLogo, text } = await prepareEscPosPayload(receiptElement, widthMm, data, options);
  const bridge = window.teleboutikPrinter;
  if (bridge?.printRawBytes) {
    const response = await bridge.printRawBytes({ base64: toBase64(bytes), widthMm, encoding: 'escpos' });
    assertBridgeSuccess(response);
    return { method: 'native' };
  }
  if (bridge?.printText) {
    const response = await bridge.printText({ text, widthMm });
    assertBridgeSuccess(response);
    return { method: 'native' };
  }

  const bluetooth = (navigator as Navigator & { bluetooth?: BluetoothApiLike }).bluetooth;
  if (!window.isSecureContext) {
    throw new Error('Le Bluetooth Web exige une connexion sécurisée (HTTPS). Utilise « Impression système / PDF » ou « Via RawBT (Android) ».');
  }
  if (!bluetooth) {
    if (isIosDevice()) {
      throw new Error('Safari et Chrome sur iPhone/iPad ne prennent pas en charge le Bluetooth Web. Utilise « Facture ½ A4 », « Impression système / PDF » ou « Partager le reçu ».');
    }
    throw new Error('Bluetooth Web indisponible sur ce navigateur. Ouvre TeleBoutik dans Google Chrome sur Android (avec Localisation / Appareils à proximité activés), ou utilise « Via RawBT (Android) » / « Impression système / PDF ».');
  }
  let device: BluetoothDeviceLike | undefined;
  try {
    device = await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: CANDIDATE_SERVICES });
    if (!device.gatt) {
      throw new Error('Ce périphérique n’expose pas de profil BLE GATT. Sur Android, utilise « Via RawBT (Android) » pour les imprimantes Bluetooth classiques.');
    }
    const server = await device.gatt.connect();
    const characteristic = await resolveBleWritableCharacteristic(server, device.name);

    // Sur beaucoup de téléphones Android, writeValueWithoutResponse avec de gros paquets perd silencieusement des octets
    // quand le MTU négocié est à 23 octets (20 octets utiles). On privilégie donc l'écriture acquittée (writeWithResponse / writeValue)
    // avec paquets prudents; si seul writeWithoutResponse existe ou en mode compatible, on envoie par tranches de 20 octets avec pause.
    const canAckWrite = !!(characteristic.properties?.write || typeof characteristic.writeValueWithResponse === 'function' || (!characteristic.properties?.writeWithoutResponse && typeof characteristic.writeValue === 'function'));
    const useAckWrite = !options?.compatMode && canAckWrite;
    const pauseMs = useAckWrite ? (hasLogo ? 12 : 4) : 25;
    const writeChunk = async (chunk: Uint8Array) => {
      const payload = chunk as unknown as BufferSource;
      if (useAckWrite) {
        if (characteristic.writeValueWithResponse) await characteristic.writeValueWithResponse(payload);
        else await characteristic.writeValue(payload);
      } else if (characteristic.writeValueWithoutResponse) {
        await characteristic.writeValueWithoutResponse(payload);
      } else {
        await characteristic.writeValue(payload);
      }
    };
    const chunkSizes = options?.compatMode ? [20] : useAckWrite ? [64, 20] : [20];
    let sizeIndex = 0;
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = bytes.slice(offset, Math.min(offset + chunkSizes[sizeIndex], bytes.length));
      try {
        await writeChunk(chunk);
      } catch (writeError) {
        if (sizeIndex < chunkSizes.length - 1) { sizeIndex++; continue; }
        throw writeError;
      }
      offset += chunk.length;
      if (pauseMs && offset < bytes.length) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    // Laisse le temps au tampon série de l'imprimante de vider la fin du reçu (surtout avec logo raster).
    await new Promise((resolve) => setTimeout(resolve, hasLogo ? 2200 : 1200));
    device.gatt.disconnect();
    return { method: 'ble', deviceName: device.name };
  } catch (error) {
    try { device?.gatt?.disconnect(); } catch { /* best effort */ }
    if (error instanceof Error && /cancel|dismiss/i.test(error.name + ' ' + error.message)) throw new Error('Sélection de l’imprimante annulée. Aucun reçu n’a été envoyé.');
    if (error instanceof Error && /NotFoundError|no bluetooth|adapter|location|permission/i.test(error.name + ' ' + error.message)) {
      throw new Error('Aucune imprimante détectée. Sur Android : active le Bluetooth ET la Localisation (GPS), autorise « Appareils à proximité » pour Chrome, et déconnecte l’imprimante des autres téléphones.');
    }
    throw error instanceof Error ? error : new Error('Échec de la connexion ou de l’envoi Bluetooth.');
  }
}

/** Ouvre la boîte d’impression système (fenêtre popup ou iframe caché si les popups sont bloquées sur mobile). */
export function printReceiptHtml(receiptElement: HTMLElement, ticketNumber: string, widthMm: number): Promise<void> {
  const clone = receiptElement.cloneNode(true) as HTMLElement;
  clone.id = 'receipt';
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reçu ${escapeHtml(ticketNumber)}</title><style>
    @page{size:${widthMm}mm auto;margin:2mm}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#000}body{font-family:'Courier New',monospace;font-size:10pt;width:${Math.max(48,widthMm-4)}mm;line-height:1.25}#receipt{border:0!important;border-radius:0!important;padding:0!important;width:100%;font:inherit;color:#000!important;background:#fff!important}#receipt *{box-shadow:none!important}table{width:100%;border-collapse:collapse}td{padding:1px 0;vertical-align:top}.right{text-align:right}.ref{overflow-wrap:anywhere}.sep{border-top:1px dashed #000;margin:4px 0}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>${clone.outerHTML}</body></html>`;
  return printHtmlDocument(html, 'popup,width=420,height=700');
}

/** Imprime un document HTML via popup si possible, sinon via un iframe caché (anti-blocage mobile). */
export function printHtmlDocument(html: string, windowFeatures = 'popup,width=900,height=800'): Promise<void> {
  const win = window.open('', '_blank', windowFeatures);
  if (win) {
    win.document.open();
    win.document.write(html);
    win.document.close();
    return waitForPrint(win);
  }
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.right = '0';
    frame.style.bottom = '0';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    frame.setAttribute('aria-hidden', 'true');
    document.body.appendChild(frame);
    const frameWin = frame.contentWindow;
    if (!frameWin) {
      frame.remove();
      reject(new Error('Impossible d’ouvrir l’impression dans ce navigateur.'));
      return;
    }
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      setTimeout(() => frame.remove(), 1000);
      resolve();
    };
    const timer = setTimeout(cleanup, 120000);
    frameWin.addEventListener('afterprint', cleanup, { once: true });
    frameWin.document.open();
    frameWin.document.write(html);
    frameWin.document.close();
    setTimeout(() => {
      try {
        frameWin.focus();
        frameWin.print();
      } catch (err) {
        clearTimeout(timer);
        frame.remove();
        settled = true;
        reject(err instanceof Error ? err : new Error('Impossible d’ouvrir la boîte d’impression.'));
      }
    }, 150);
  });
}

/** Lance win.print() et attend la fin de l'impression (ou libère l'interface après 2 min). */
function waitForPrint(win: Window): Promise<void> {
  return new Promise((resolve, reject) => {
    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      clearTimeout(safetyUnlock);
      try { win.close(); } catch { /* le navigateur peut garder la fenêtre */ }
      resolve();
    };
    win.addEventListener('afterprint', cleanup, { once: true });
    // Certains navigateurs mobiles ne déclenchent pas afterprint. On libère alors
    // le verrou de l'interface, mais on ne ferme pas la fenêtre de destination.
    const safetyUnlock = setTimeout(() => { if (!finished) { finished = true; resolve(); } }, 120000);
    try {
      win.focus();
      win.requestAnimationFrame(() => {
        try { win.print(); }
        catch (error) { clearTimeout(safetyUnlock); finished = true; reject(error instanceof Error ? error : new Error('Impossible d’ouvrir la boîte d’impression.')); }
      });
    } catch (error) {
      clearTimeout(safetyUnlock);
      finished = true;
      reject(error instanceof Error ? error : new Error('Impossible d’ouvrir la boîte d’impression.'));
    }
  });
}
/**
 * Facture sur une MOITIÉ de feuille A4 (210 × 148,5 mm, en haut de la page).
 * Même contenu et même ordre que le reçu thermique (boutique, ticket, client, lignes, total, paiements,
 * avertissement, remerciement), mais mis en page en largeur. Un trait pointillé marque la découpe.
 * Générée uniquement à partir de ReceiptData : aucune écriture en base, aucun doublon de vente possible.
 */
export function printReceiptA4Half(data: ReceiptData, logoDataUrl?: string): Promise<void> {
  const e = escapeHtml;
  const logo = logoDataUrl && logoDataUrl.startsWith('data:image/') ? logoDataUrl : '';
  const rows = data.lines.map((l) => `<tr><td class="name"><b>${e(l.name)}</b>${l.imei ? `<div class="sub">IMEI : ${e(l.imei)}</div>` : ''}</td><td class="c">${e(l.qty)}</td><td class="r">${e(l.unit)}</td><td class="r"><b>${e(l.total)}</b></td></tr>`).join('');
  const info = [
    ['Ticket', data.ticket, true], ['Réf.', data.ref, false], ['Date', data.date, false],
    ['Vendeur', data.seller || '—', false], ['Client', data.customer, true],
    ...((data.details ?? []).map((x) => [x.label, x.value, false] as const)),
  ].filter((x) => x[1]).map((x) => `<div class="kv"><span>${e(String(x[0]))} :</span>${x[2] ? `<b>${e(String(x[1]))}</b>` : `<span>${e(String(x[1]))}</span>`}</div>`).join('');
  const pays = data.payments.map((p) => `<div class="kv"><span>${e(p.label)} :</span><span>${e(p.amount)}</span></div>`).join('');
  const extraTotals = `${data.discount ? `<div class="kv"><span>Remise :</span><span>-${e(data.discount)}</span></div>` : ''}${data.tax ? `<div class="kv"><span>${e(data.taxLabel || 'TVA :')}</span><span>${e(data.tax)}</span></div>` : ''}`;
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Facture ${e(data.ticket)}</title><style>
    @page{size:A4 portrait;margin:0}
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;background:#fff;color:#000}
    body{font-family:'Courier New',Courier,monospace;font-size:10pt;line-height:1.3;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .sheet{width:210mm;min-height:148.5mm;padding:8mm 12mm 6mm;border-bottom:1px dashed #666;position:relative}
    .head{display:flex;align-items:center;justify-content:space-between;gap:10mm;border-bottom:2px solid #000;padding-bottom:3mm}
    .brand{display:flex;align-items:center;gap:5mm}
    .brand img{max-height:18mm;max-width:45mm;object-fit:contain}
    .store{font-weight:700;font-size:15pt}
    .small{font-size:9pt;color:#222}
    .doc{text-align:right}
    .doc .t{font-weight:700;font-size:15pt;letter-spacing:1px}
    .cols{display:flex;gap:10mm;margin:3mm 0}
    .cols>div{flex:1}
    .kv{display:flex;justify-content:space-between;gap:4mm;padding:.4mm 0;overflow-wrap:anywhere}
    table{width:100%;border-collapse:collapse;margin-top:1mm}
    th{font-weight:400;text-align:left;border-top:1px dashed #000;border-bottom:1px solid #000;padding:1.2mm 0}
    td{padding:1.6mm 0;vertical-align:top;border-bottom:1px dotted #999}
    tr{page-break-inside:avoid}
    .c{text-align:center;width:16mm}.r{text-align:right;width:34mm;white-space:nowrap}
    th.c{text-align:center}th.r{text-align:right}
    .sub{font-size:9pt;color:#222;overflow-wrap:anywhere}
    .bottom{display:flex;gap:10mm;margin-top:3mm;align-items:flex-start;page-break-inside:avoid}
    .bottom>div{flex:1}
    .total{display:flex;justify-content:space-between;gap:4mm;background:#000;color:#fff;font-weight:700;font-size:13pt;padding:2mm 3mm;margin:1mm 0}
    .warn{border:2px solid #000;text-align:center;font-size:8.5pt;padding:2mm 3mm;text-transform:uppercase}
    .foot{text-align:center;font-weight:700;font-size:11pt;margin-top:3mm}
  </style></head><body><div class="sheet">
    <div class="head">
      <div class="brand">${logo ? `<img src="${logo}" alt="">` : ''}<div>${logo ? '' : `<div class="store">${e(data.storeName)}</div>`}${data.rccm ? `<div><b>RCCM : ${e(data.rccm)}</b></div>` : ''}${data.phone ? `<div class="small">Tél : ${e(data.phone)}</div>` : ''}</div></div>
      <div class="doc"><div class="t">${e(data.title || 'FACTURE')}</div></div>
    </div>
    <div class="cols"><div>${info}</div></div>
    <table><thead><tr><th>LIBELLÉ</th><th class="c">QTÉ</th><th class="r">P.U.</th><th class="r">TOTAL</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="bottom">
      <div><div class="warn">${e(data.warning)}</div></div>
      <div><div class="kv"><span>Sous-total :</span><b>${e(data.subtotal)}</b></div>${extraTotals}<div class="total"><span>TOTAL :</span><span>${e(data.total)}</span></div>${pays}${data.change ? `<div class="kv"><b>Rendu :</b><b>= ${e(data.change)}</b></div>` : ''}</div>
    </div>
    <div class="foot">${e(data.footer)}</div>
  </div></body></html>`;
  return printHtmlDocument(html, 'popup,width=900,height=800');
}

function assertBridgeSuccess(response: unknown): void {
  if (response === false || (response && typeof response === 'object' && 'success' in response && (response as { success?: unknown }).success === false)) {
    const detail = response && typeof response === 'object' && 'error' in response ? String((response as { error?: unknown }).error ?? '') : '';
    throw new Error(detail || 'Le pont natif a signalé un échec d’impression.');
  }
}

/** Partage le contenu textuel du même reçu via la feuille de partage native (iOS/Android compatibles). */
export async function shareReceiptNative(receiptElement: HTMLElement, ticketNumber: string, data?: ReceiptData): Promise<'shared' | 'cancelled' | 'unsupported'> {
  const text = (data ? receiptToText(data, 58) : (receiptElement.innerText || receiptElement.textContent || '')).trim();
  if (!text) throw new Error('Le contenu du reçu est vide.');
  if (typeof navigator.share !== 'function') return 'unsupported';
  try {
    await navigator.share({ title: `Reçu TeleBoutik ${ticketNumber}`, text });
    return 'shared';
  } catch (error) {
    // L'annulation volontaire de la feuille de partage n'est pas une erreur de vente.
    if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
    throw error instanceof Error ? error : new Error('Le partage natif a échoué.');
  }
}

export function canShareReceiptNative(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}
