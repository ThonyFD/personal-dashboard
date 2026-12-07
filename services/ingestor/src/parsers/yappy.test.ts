import { describe, expect, it } from 'vitest';
import { ParserRegistry } from './index.js';
import { YappyParser } from './yappy.js';
import type { GmailMessage } from '../types.js';

const parser = new YappyParser();
const send = '¡Enviaste un Yappy!';
const receive = '¡Recibiste un Yappy!';

function message(subject: string): GmailMessage {
  return {
    id: 'message',
    threadId: 'thread',
    labelIds: [],
    snippet: '',
    historyId: '1',
    internalDate: '1762139820000',
    payload: { headers: [{ name: 'Subject', value: subject }] },
  };
}

describe('Yappy counterparty extraction', () => {
  it('opts into the full HTML body when there is no text/plain part', () => {
    const registry = new ParserRegistry();
    const provider = registry.detectProvider(message(send), 'notificaciones@yappy.com.pa', send);
    expect(provider).toBe('yappy');
    expect(registry.wantsHtmlBody(provider)).toBe(true);
  });

  it('finds a recipient in the full HTML even when the snippet has only the amount', () => {
    const snippet = 'Enviaste un Yappy de $10.00';
    const html = `<p>${snippet}</p>
      <strong>Julia</strong><strong> Pérez</strong>
      <img src="ico-cellphone.png"><strong>60000000</strong>`;

    expect(parser.parse(snippet, message(send))?.merchant).toBe('Yappy Payment');
    expect(parser.parse(html, message(send))).toMatchObject({
      type: 'transfer', amount: 10, merchant: 'Julia Pérez (60000000)',
    });
  });

  it('recognizes the Pagado a merchant block without a phone number', () => {
    const html = `<strong>Pagaste por Yappy</strong><strong>$12.50</strong>
      <p class="label"><span>Pagado a</span></p><br />
      <p><strong class="name">Café&nbsp; &amp; Mercado</strong></p>
      <p><strong>Nombre del pie del correo</strong></p>`;
    const receipt = message('¡Pagaste por Yappy!');
    expect(parser.parse(html, receipt)).toMatchObject({
      merchant: 'Café & Mercado', type: 'transfer', amount: 12.50,
    });
    expect(parser.parse(html.replace('Pagado a', 'Mensaje'), receipt)?.merchant)
      .toBe('Yappy Payment');
  });

  it.each([
    [send, 'A: CAFÉ EJEMPLO', 'CAFÉ EJEMPLO', 'transfer'],
    [receive, 'De: Julia Pérez (60000000)', 'Julia Pérez (60000000)', 'income'],
  ])('finds the counterparty in a flattened receipt (%s)', (subject, field, merchant, type) => {
    const body = `Hola, $10.00 ${field} Fecha: 02 nov 2025 06:17 p. m. Confirmación: ABCDE-12345678`;
    expect(parser.parse(body, message(subject))).toMatchObject({ merchant, type, amount: 10 });
  });

  it('continues to ignore payment requests even with HTML and an amount', async () => {
    const subject = '¡Te pidieron un Yappy!';
    const body = '<p>Te pidieron un Yappy de <strong>$10.00</strong></p>';
    await expect(new ParserRegistry().parseEmail(
      body, message(subject), 'notificaciones@yappy.com.pa', subject,
    )).resolves.toBeNull();
  });
});
