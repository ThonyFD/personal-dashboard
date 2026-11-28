import type { GmailMessage } from '../../../services/ingestor/src/types';

/**
 * Extract email body from Gmail message.
 * Prefers the text/plain part. When `allowHtml` is set (parsers that opt in via
 * `htmlBodyFallback`), an HTML-only email falls back to its text/html part
 * instead of the truncated Gmail snippet.
 */
export function extractEmailBody(message: GmailMessage, allowHtml = false): string {
  function decodeBase64(data: string): string {
    return Buffer.from(
      data.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    ).toString('utf-8');
  }

  function extractFromPart(part: NonNullable<GmailMessage['payload']['parts']>[number], mimeType: string): string {
    if (part.mimeType === mimeType && part.body?.data) {
      return decodeBase64(part.body.data);
    }

    if (part.parts) {
      for (const subPart of part.parts) {
        const text = extractFromPart(subPart, mimeType);
        if (text) return text;
      }
    }

    return '';
  }

  function extractFromParts(mimeType: string): string {
    for (const part of message.payload.parts ?? []) {
      const text = extractFromPart(part, mimeType);
      if (text) return text;
    }
    return '';
  }

  let body = '';
  if (message.payload.body?.data) {
    body = decodeBase64(message.payload.body.data);
  }

  if (!body) body = extractFromParts('text/plain');
  if (!body && allowHtml) body = extractFromParts('text/html');

  return body || message.snippet || '';
}
