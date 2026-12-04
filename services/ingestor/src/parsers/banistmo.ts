// Banistmo transaction parser
import { BaseParser, ParserConfig, PANAMA_TZ_OFFSET } from './base.js';
import { ParsedTransaction, GmailMessage } from '../types.js';

// The legal footer of every Banistmo email mentions "números de tarjetas de
// crédito", so credit card payments must be matched by their exact phrase,
// never by "pago ... tarjeta ... crédito" spread across the whole body.
const CARD_PAYMENT_RE = /pago\s+(?:de|a)\s+(?:su\s+)?tarjeta\s+de\s+cr[eé]dito/i;
// "su pago al servicio Municipio De Panama Placa, a través de la Banistmo App"
const SERVICE_PAYMENT_RE = /pago\s+al\s+servicio\s+(.+?)\s*,\s*a\s+trav[eé]s/i;

const BANISTMO_CONFIG: ParserConfig = {
  name: 'banistmo',
  senderPatterns: [/@banistmo\.com$/],
  subjectPatterns: [/notificaciones banistmo/i, /alertas.*banistmo/i],
  bodyPatterns: [/banistmo/i],
  // Banistmo emails are HTML-only; the snippet stops before "Monto:".
  htmlBodyFallback: true,
};

export class BanistmoParser extends BaseParser {
  constructor() {
    super(BANISTMO_CONFIG);
  }

  // Login alerts ("Reporte - Inicio de sesión") share the transaction subject
  // but carry no amount. Drop them so they never reach the LLM fallback, and so
  // an IP address in the body can't be mistaken for an amount.
  override shouldIgnore(emailBody: string): boolean {
    return /inicio\s+de\s+sesi(?:ó|o|&oacute;)n/i.test(emailBody);
  }

  parse(emailBody: string, message: GmailMessage): ParsedTransaction | null {
    // Clean up HTML entities and quoted-printable encoding
    const cleanedBody = this.cleanHTML(emailBody);

    const amount = this.extractAmount(cleanedBody);
    if (!amount) return null;

    // Banistmo sends payment confirmations, not purchases
    // Extract merchant/description from the transaction type
    const merchant = this.extractMerchantFromBody(cleanedBody);

    const date = this.extractDate(cleanedBody) || new Date(parseInt(message.internalDate));
    const referenceNumber = this.extractReferenceNumber(cleanedBody);

    // A "Cuenta de retiro" means the money left a bank account, not a card.
    const accountLast4 = this.extractAccountLast4(cleanedBody);
    const cardLast4 = accountLast4 ? null : this.extractCardLast4(cleanedBody);

    // Service payments (utilities, taxes) are spending debited from the account.
    const isServicePayment = SERVICE_PAYMENT_RE.test(cleanedBody);

    // Determine transaction type
    const type = isServicePayment ? 'purchase' : this.detectTransactionType(cleanedBody);

    // Determine channel based on transaction type
    const channel = type === 'purchase' && !isServicePayment && !accountLast4 ? 'card' : 'bank_transfer';

    return {
      type,
      channel,
      amount,
      currency: 'USD',
      merchant: merchant || 'Banistmo Payment',
      date: this.normalizeToTimeZone(date),
      timestamp: this.normalizeToTimeZone(date),
      cardLast4: cardLast4 || undefined,
      accountLast4: accountLast4 || undefined,
      referenceNumber: referenceNumber || undefined,
      description: isServicePayment ? 'Banistmo service payment' : `Banistmo ${type}`,
    };
  }

  private cleanHTML(text: string): string {
    const cleaned = text
      // Decode HTML entities
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      // Decode quoted-printable
      .replace(/=3D/g, '=')  // =3D is encoded =
      .replace(/=C3=A9/g, 'é')
      .replace(/=C3=B3/g, 'ó')
      .replace(/=C3=AD/g, 'í')
      .replace(/=C3=B1/g, 'ñ')
      .replace(/=C3=BA/g, 'ú')
      .replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      // Remove HTML tags but keep content
      .replace(/<[^>]+>/g, ' ')
      // Clean up residual = signs that aren't part of encoding
      .replace(/:=\s/g, ': ')  // Convert ":= " to ": "
      .replace(/=\s/g, ' ')     // Remove other stray = signs
      // Normalize whitespace
      .replace(/\s+/g, ' ');

    return cleaned;
  }

  private detectTransactionType(text: string): 'payment' | 'transfer' | 'purchase' {
    // Credit card payments (manual payments to pay off the card)
    if (CARD_PAYMENT_RE.test(text) || /producto\s+a\s+pagar/i.test(text)) {
      return 'payment';
    }
    // Transfers
    if (/transferencia/i.test(text)) {
      return 'transfer';
    }
    // Purchases (transactions at merchants)
    if (/lugar:/i.test(text) || /transacci[oó]n.*aprobada/i.test(text)) {
      return 'purchase';
    }
    return 'purchase';
  }

  protected override extractAmount(text: string): number | null {
    // Banistmo specific: "Monto: USD 1372.10"
    // Allow up to 7 digits (millions) with optional comma separators and decimals
    const banistmoPattern = /Monto:\s*USD\s+([\d,]+(?:\.\d{1,2})?)/i;
    const match = text.match(banistmoPattern);
    if (match) {
      const amount = parseFloat(match[1].replace(/,/g, ''));
      if (!isNaN(amount) && amount > 0) {
        return amount;
      }
    }

    // Fallback to base parser
    return super.extractAmount(text);
  }

  private extractMerchantFromBody(text: string): string | null {
    // Priority 1: Extract merchant name from "Lugar:" field (for purchases)
    // Example: "Lugar: ATHANASIOU CASCO" or "Lugar: <strong>ATHANASIOU CASCO</strong>"
    const lugarPatterns = [
      /Lugar:?\s*(?:<strong>)?([A-Z\s]+?)(?:<\/strong>)?(?:\s*Monto:|\s*<br>)/i,
      /Lugar:?\s*(?:<strong>)?(.+?)(?:<\/strong>)?\s*Monto:/i,
    ];

    for (const pattern of lugarPatterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        const merchant = match[1].trim();
        // Make sure it's not empty and not just spaces
        if (merchant && merchant.length > 0 && !/^\s*$/.test(merchant)) {
          return merchant;
        }
      }
    }

    // Priority 2: Beneficiary of a transfer (ACH Express)
    // "... al beneficiario Juan Perez ." or "... al beneficiario Juan Perez a la cuenta terminada en *1136"
    const beneficiaryMatch = /al\s+beneficiario\s+(.+?)\s*(?:\.\s|\s+a\s+la\s+cuenta)/i.exec(text);
    if (beneficiaryMatch?.[1]?.trim()) {
      return beneficiaryMatch[1].trim();
    }

    // Priority 3: Service payments ("su pago al servicio X, a través de ...")
    const serviceMatch = SERVICE_PAYMENT_RE.exec(text);
    if (serviceMatch?.[1]?.trim()) {
      return serviceMatch[1].trim();
    }

    // Priority 4: Extract card number for credit card payments (from Banca en línea)
    // Banistmo emails usually have "Producto a pagar: *XXXX"
    // After HTML cleaning, it becomes "Producto a pagar *XXXX" or "Producto a pagar: *XXXX"
    // Be specific to avoid catching phone numbers like (507) XXX-XXXX
    const cardPatterns = [
      /Producto\s+a\s+pagar:?\s*\*(\d{4})/i,
      /pagar:?\s*\*(\d{4})/i,
      /tarjeta\s+de\s+cr[eé]dito.*\*(\d{4})/i,
    ];

    for (const pattern of cardPatterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        return `Pago Tarjeta *${match[1]}`;
      }
    }

    // Fallback to generic
    if (CARD_PAYMENT_RE.test(text)) {
      return 'Pago de Tarjeta de Crédito';
    }

    return null;
  }

  private extractAccountLast4(text: string): string | null {
    // "Cuenta de retiro: ******4321"
    const m = /cuenta\s+de\s+retiro:?\s*\**\s*(\d{4})\b/i.exec(text);
    return m ? m[1] : null;
  }

  private extractReferenceNumber(text: string): string | null {
    // Extract reference/transaction number
    const patterns = [
      /n[uú]mero\s+de\s+comprobante.*?:?\s*(\d+)/i,
      /transacci[oó]n:?\s*(\d+)/i,
      /comprobante:?\s*(\d+)/i,
      /referencia:?\s*(\d+)/i,
      // Card purchases carry no comprobante, only an authorization code. Banistmo
      // sometimes re-sends the same purchase alert minutes later; the shared code
      // lets the (provider, reference_number) unique index drop the repeat.
      /n[uú]mero\s+de\s+autorizaci[oó]n:?\s*([A-Z0-9]+)/i,
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        return match[1].trim();
      }
    }

    return null;
  }

  protected override extractDate(text: string): Date | null {
    // Banistmo format: "30-oct-2025 a las 4:13 pm"
    // Both patterns share the same capture groups — try prefix match first, then bare date.
    const DATE_PART = String.raw`(\d{1,2})-([a-z]{3})-(\d{4})\s+a\s+las\s+(\d{1,2}):(\d{2})\s*(am|pm)`;
    const patterns = [
      new RegExp(String.raw`fecha\s+y\s+hora.*?:?\s*` + DATE_PART, 'i'),
      new RegExp(DATE_PART, 'i'),
    ];

    const monthMap: Record<string, string> = {
      ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06',
      jul: '07', ago: '08', sep: '09', oct: '10', nov: '11', dic: '12',
    };

    for (const pattern of patterns) {
      const m = pattern.exec(text);
      if (!m) continue;

      const mm = monthMap[m[2].toLowerCase()];
      if (!mm) continue;

      const dd = m[1].padStart(2, '0');
      const yyyy = m[3];
      let hour = Number.parseInt(m[4], 10);
      const minute = Number.parseInt(m[5], 10);

      if (m[6].toLowerCase() === 'pm' && hour !== 12) hour += 12;
      else if (m[6].toLowerCase() === 'am' && hour === 12) hour = 0;

      const hh = String(hour).padStart(2, '0');
      const min = String(minute).padStart(2, '0');
      const d = new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:00${PANAMA_TZ_OFFSET}`);
      if (!Number.isNaN(d.getTime())) return d;
    }

    return super.extractDate(text);
  }
}
