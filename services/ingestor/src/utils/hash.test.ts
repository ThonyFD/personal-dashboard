import { describe, expect, it } from 'vitest';
import { normalizeMerchantName } from './hash.js';

describe('normalizeMerchantName', () => {
  it.each([
    ['ACME.COM/BILL', 'ACME.COM BILL'],
    ['MC BURGERS', 'MCBURGERS'],
    ['MC BURGERS', 'MCBURGER S'],
    ['SOL Y LUNA CAFE', 'SOL-Y-LUNA CAFE'],
    ['ARCADE365', 'Arcade 365'],
    ['GAME NETWORK', 'GameNetwork'],
    ['STORE*STORE ONE', 'STORE *Store One'],
    ['PIZZA PLACE 8', 'PIZZA PLACE#8'],
    ['SOL & LUNA CLINIC', 'SolLunaClinic'],
  ])('gives %s and %s the same key', (a, b) => {
    expect(normalizeMerchantName(a)).toBe(normalizeMerchantName(b));
  });

  it('keeps accented letters as their base letter', () => {
    expect(normalizeMerchantName('Peña Café (61234567)')).toBe('penacafe61234567');
  });

  it('keeps only lowercase letters and digits', () => {
    expect(normalizeMerchantName('  SHOP RETA* A12B34  ')).toBe('shopretaa12b34');
  });

  it('still tells different merchants apart', () => {
    expect(normalizeMerchantName('GAME')).not.toBe(normalizeMerchantName('GAME NETWORK'));
  });
});
