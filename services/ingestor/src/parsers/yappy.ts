// Yappy (Banco General mobile payment) transaction parser
import { BaseParser, ParserConfig, PANAMA_TZ_OFFSET } from './base.js';
import { ParsedTransaction, GmailMessage } from '../types.js';

const YAPPY_CONFIG: ParserConfig = {
  name: 'yappy',
  senderPatterns: [/@yappy\.com\.pa$/, /@bancogeneral\.com$/],
  subjectPatterns: [/yappy/i, /pago realizado/i, /transferencia/i],
  bodyPatterns: [/yappy/i],
  htmlBodyFallback: true,
};

export class YappyParser extends BaseParser {
  constructor() {
    super(YAPPY_CONFIG);
  }

  // Use the subject first for direction, even when the email body is only a
  // Gmail snippet. Use the full HTML body when available to find the counterparty.

  // Outgoing (money leaves the account) — debit / transfer.
  // "Enviaste un Yappy", "Pagaste por Yappy".
  private static readonly OUTGOING_SUBJECT = /enviaste\s+un\s+yappy|pagaste\s+por\s+yappy|yappy\s+enviado/i;

  // Incoming (money received) — credit / income.
  // "Recibiste un Yappy", "Te enviaron por Yappy".
  private static readonly INCOMING_SUBJECT = /recibiste\s+un\s+yappy|te\s+enviaron\s+por\s+yappy|yappy\s+recibido/i;

  // Non-transaction notifications that must never be recorded: payment requests
  // ("Te pidieron un Yappy"), login alerts, account-linking, etc.
  private static readonly IGNORE_SUBJECT = /te\s+pidieron\s+un\s+yappy|pidieron\s+un\s+yappy|inicio\s+de\s+sesi[oó]n|agregaste\s+tu\s+cuenta/i;

  // Drop everything that isn't a recognized money-movement email so it never
  // falls through to the LLM fallback (which could misclassify it as income).
  override shouldIgnore(emailBody: string, message: GmailMessage, subject: string): boolean {
    const s = subject || this.getSubject(message);

    if (YappyParser.IGNORE_SUBJECT.test(s)) return true;
    if (YappyParser.OUTGOING_SUBJECT.test(s) || YappyParser.INCOMING_SUBJECT.test(s)) return false;

    // Unknown subject: keep only if the body clearly shows a send/receive;
    // otherwise treat as a non-transaction notification and drop it.
    return !this.isOutgoingTransaction(emailBody, s) && !this.isIncomingTransaction(emailBody, s);
  }

  parse(emailBody: string, message: GmailMessage): ParsedTransaction | null {
    const amount = this.extractAmount(emailBody);
    if (!amount) return null;

    // Extract subject from message headers
    const subject = this.getSubject(message);

    // Defensive: skip non-transaction notifications even if parse() is called
    // directly (the registry normally drops these via shouldIgnore first).
    if (YappyParser.IGNORE_SUBJECT.test(subject)) return null;

    // Direction is subject-driven (see field comments above). Body cues are a
    // last resort for unrecognized subjects, defaulting to income.
    let isReceive: boolean;
    if (YappyParser.OUTGOING_SUBJECT.test(subject)) isReceive = false;
    else if (YappyParser.INCOMING_SUBJECT.test(subject)) isReceive = true;
    else isReceive = !this.isOutgoingTransaction(emailBody, subject);
    const isSend = !isReceive;

    // Extract merchant/recipient based on direction
    const merchant = this.extractMerchantFromBody(emailBody, isSend);
    const date = this.extractDate(emailBody) || new Date(parseInt(message.internalDate));
    const referenceNumber = this.extractReference(emailBody);

    // Send = transfer (debit), Receive = income (credit - money received)
    const type = isSend ? 'transfer' : 'income';

    return {
      type,
      channel: 'mobile_payment',
      amount,
      currency: 'USD',
      merchant: merchant || 'Yappy Payment',
      date: this.normalizeToTimeZone(date),
      timestamp: this.normalizeToTimeZone(date),
      referenceNumber: referenceNumber || undefined,
      description: isSend ? 'Yappy Send (Debit)' : 'Yappy Receive (Credit)',
    };
  }

  private getSubject(message: GmailMessage): string {
    const subjectHeader = message.payload?.headers?.find(
      (h) => h.name.toLowerCase() === 'subject'
    );
    return subjectHeader?.value || '';
  }

  private isOutgoingTransaction(emailBody: string, subject: string): boolean {
    const bodyIndicators = /enviaste|pagaste\s+(?:a|por)|transferiste\s+a/i;
    return YappyParser.OUTGOING_SUBJECT.test(subject) || bodyIndicators.test(emailBody);
  }

  private isIncomingTransaction(emailBody: string, subject: string): boolean {
    const bodyIndicators = /recibiste|te\s+pagaron|te\s+enviaron/i;
    return YappyParser.INCOMING_SUBJECT.test(subject) || bodyIndicators.test(emailBody);
  }

  private extractMerchantFromBody(text: string, isSend: boolean): string | null {
    // First, try to extract from HTML if present
    const htmlMerchant = this.extractMerchantFromHTML(text, isSend);
    if (htmlMerchant) {
      return htmlMerchant;
    }

    // Gmail snippets collapse line breaks. Stop at the next
    // receipt field rather than treating the rest of the snippet as a name.
    const label = isSend ? '(?:A|Para)' : '(?:De|From)';
    const inline = text.match(new RegExp(
      `(?:^|\\s)${label}:[ \\t]*([^\\r\\n]+?)(?=[ \\t]+(?:fecha|confirmaci[oó]n|referencia|monto):)`,
      'i'
    ));
    if (inline?.[1].trim()) return inline[1].trim();

    // Fallback to plain text patterns
    // For send transactions, look for recipient name and phone
    // Format: "A: Binyu Xie (61944111)" or "Enviaste a: Binyu Xie"
    const patterns = isSend
      ? [
          // Pattern for "A: Name (Phone)" - most common format
          /^A:\s*([^(]+)\s*\((\d{8})\)/im,
          // Pattern for multiline "A: Name\n(Phone)"
          /^A:\s*(.+?)$/im,
          // Pattern for "Name (Phone)" anywhere
          /([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\s*\((\d{8})\)/,
          // Pattern for "Enviaste a: Name"
          /enviaste\s+a:\s*([^\n]+)/i,
          // Pattern for "Para: Name"
          /para:\s*([^\n(]+)/i,
        ]
      : [
          // For receive transactions, look for sender name with "De:"
          /^De:\s*([^(]+)\s*\((\d{8})\)/im,
          /^De:\s*(.+?)$/im,
          // Generic patterns
          /(?:de|from):\s*([^\n]+)/i,
          /recibiste\s+de:\s*([^\n]+)/i,
          /enviado\s+por:\s*([^\n]+)/i,
        ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) {
        // For name-phone pattern, combine both
        if (match[2]) {
          const name = match[1].trim();
          const phone = match[2];
          return `${name} (${phone})`;
        }
        // For other patterns, check if there's a phone number after the match
        if (match[1]) {
          const merchant = match[1].trim();

          // Check if there's a phone number on the next part
          const phoneMatch = text.match(new RegExp(
            merchant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\((\\d{8})\\)',
            'i'
          ));

          if (phoneMatch && phoneMatch[1]) {
            return `${merchant} (${phoneMatch[1]})`;
          }

          // Clean up common artifacts
          const cleaned = merchant
            .replace(/\s+/g, ' ')
            .replace(/[:\n\r]+$/, '')
            .trim();

          if (cleaned.length > 2) {
            return cleaned;
          }
        }
      }
    }

    return null;
  }

  private extractMerchantFromHTML(html: string, isSend: boolean): string | null {
    // Check if this is HTML content
    if (!html.includes('<') || !html.includes('>')) {
      return null;
    }

    // Merchant receipts have a labeled name, but no phone icon or number.
    // Match the adjacent paragraphs, not an unrelated strong tag (amount/footer).
    if (isSend) {
      const paidTo = html.match(
        /<p\b[^>]*>\s*<span\b[^>]*>\s*Pagado\s+a\s*:?\s*<\/span>\s*<\/p>\s*<br\s*\/?\s*>\s*<p\b[^>]*>\s*<strong\b[^>]*>([^<]+)<\/strong>\s*<\/p>/i
      );
      if (paidTo) {
        const name = paidTo[1]
          .replace(/&(?:nbsp|#160);/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/\s+/g, ' ')
          .trim();
        if (/\p{L}/u.test(name)) return name;
      }
    }

    try {
      // Extract name from HTML
      // Pattern for sent: <strong>Name</strong><strong> LastName</strong>
      // Pattern for received: "Enviado por" followed by name
      let nameMatch: RegExpMatchArray | null = null;
      let phoneMatch: RegExpMatchArray | null = null;

      if (isSend) {
        // For sent transactions, look for the recipient name pattern
        // The name appears after "Enviaste un Yappy" or similar
        // Usually in format: <strong>Name</strong><strong> LastName</strong>
        nameMatch = html.match(/<strong>([^<]+)<\/strong>\s*<strong>\s*([^<]+)<\/strong>/i);
      } else {
        // For received transactions, look for "Enviado por" section
        // Pattern: "Enviado por" followed by <strong>Name</strong><strong> LastName</strong>
        const sendBySection = html.match(/Enviado\s+por[\s\S]*?<strong>([^<]+)<\/strong>\s*<strong>\s*([^<]+)<\/strong>/i);
        if (sendBySection) {
          nameMatch = sendBySection;
        }
      }

      // Extract phone number (always in format <strong>12345678</strong> after phone icon)
      phoneMatch = html.match(/ico-cellphone\.png[\s\S]*?<strong[^>]*>(\d{8})<\/strong>/i);

      if (nameMatch && phoneMatch) {
        // Combine first name and last name, clean up any extra spaces
        const firstName = nameMatch[1].trim();
        const lastName = nameMatch[2].trim();
        const phone = phoneMatch[1];
        const fullName = `${firstName} ${lastName}`;

        return `${fullName} (${phone})`;
      }

      // Try alternative pattern: name might be in a single <strong> tag
      if (phoneMatch) {
        const phone = phoneMatch[1];

        // Look for name before the phone section
        const singleNameMatch = html.match(/(?:Enviado\s+por|Te\s+enviaron)[\s\S]*?<strong>([^<]+)<\/strong>/i);
        if (singleNameMatch) {
          const name = singleNameMatch[1].trim();
          // Make sure it's not the phone number
          if (!/^\d+$/.test(name)) {
            return `${name} (${phone})`;
          }
        }
      }

      return null;
    } catch (error) {
      // If HTML parsing fails, return null to try plain text patterns
      return null;
    }
  }

  private extractReference(text: string): string | null {
    // Patterns for Yappy reference numbers
    // Examples: "BIKEM-75792146" or "Confirmación: BIKEM-75792146"
    const patterns = [
      /confirmaci[oó]n:\s*([A-Z0-9-]+)/i,
      /(?:ref|referencia|reference)[:\s#]*([A-Z0-9-]+)/i,
      /\b([A-Z]{5}-\d{8})\b/, // Pattern like BIKEM-75792146
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match && match[1]) {
        return match[1];
      }
    }

    return null;
  }

  protected override extractDate(text: string): Date | null {
    // Yappy specific date format: "02 nov 2025 06:17 p. m."
    const m = /(\d{1,2})\s+([a-z]{3})\s+(\d{4})\s+(\d{1,2}):(\d{2})\s+([ap]\.\s*m\.)/i.exec(text);

    if (m) {
      const monthMap: Record<string, string> = {
        ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06',
        jul: '07', ago: '08', sep: '09', oct: '10', nov: '11', dic: '12',
      };
      if (!monthMap[m[2].toLowerCase()]) return super.extractDate(text);

      const dd = m[1].padStart(2, '0');
      const mm = monthMap[m[2].toLowerCase()];
      const yyyy = m[3];
      let hour = Number.parseInt(m[4], 10);
      const minute = Number.parseInt(m[5], 10);
      const isPM = /p\.\s*m\./i.test(m[6]);

      if (isPM && hour !== 12) hour += 12;
      else if (!isPM && hour === 12) hour = 0;

      const hh = String(hour).padStart(2, '0');
      const min = String(minute).padStart(2, '0');

      const d = new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:00${PANAMA_TZ_OFFSET}`);
      if (!Number.isNaN(d.getTime())) return d;
    }

    return super.extractDate(text);
  }
}
