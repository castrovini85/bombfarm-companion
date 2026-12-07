import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CONSENT_TEXT_VERSION, consentTextFor } from '@bombfarm/game-api';

/**
 * The free app's first-run consent text must stay byte-identical when Premium work lands.
 * The digests were recorded from the text as it stands; changing a single character of either
 * locale (title, clause, or button label) fails here, and a deliberate change re-records them
 * together with the text version.
 */
const RECORDED = {
  version: 8,
  en: 'e7e9ec8d8d079faab659a52c49d4497c869dcf88ab5d6dd18f969c902b8fd862',
  'pt-BR': 'a6d9bc2f3943a84483d5ad32d597aa072ee5a39a0716896ca2cecfc721e1d667',
} as const;

const digest = (locale: 'en' | 'pt-BR') =>
  createHash('sha256').update(JSON.stringify(consentTextFor(locale)), 'utf8').digest('hex');

describe('the free app consent text is unchanged', () => {
  it('is still the recorded text version', () => {
    expect(CONSENT_TEXT_VERSION).toBe(RECORDED.version);
  });

  it.each(['en', 'pt-BR'] as const)('%s matches its recorded digest byte for byte', (locale) => {
    expect(digest(locale)).toBe(RECORDED[locale]);
  });
});
