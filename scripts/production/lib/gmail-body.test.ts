import { describe, expect, it } from 'vitest';
import type { GmailMessage } from '../../../services/ingestor/src/types';
import { extractEmailBody } from './gmail-body';

const part = (mimeType: string, body: string) => ({
  mimeType,
  body: { data: Buffer.from(body).toString('base64url') },
});

const message: GmailMessage = {
  id: 'test', internalDate: '0', labelIds: [], snippet: 'Vista previa',
  payload: {
    headers: [],
    parts: [{
      mimeType: 'multipart/related',
      parts: [part('text/html', '<p>Recibo completo</p>')],
    }],
  },
};

describe('Gmail body extraction', () => {
  it('uses nested HTML before the snippet only when enabled', () => {
    expect(extractEmailBody(message, true)).toBe('<p>Recibo completo</p>');
    expect(extractEmailBody(message)).toBe('Vista previa');
  });

  it('still prefers plain text with HTML enabled', () => {
    const mixed = {
      ...message,
      payload: {
        ...message.payload,
        parts: [...message.payload.parts!, part('text/plain', 'Recibo en texto')],
      },
    };
    expect(extractEmailBody(mixed, true)).toBe('Recibo en texto');
  });
});
