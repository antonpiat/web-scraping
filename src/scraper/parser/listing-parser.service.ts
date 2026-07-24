import { Injectable } from '@nestjs/common';
import type { PosterType } from '../types/listing';

@Injectable()
export class ListingParserService {
  extractPrice(text: string): string | null {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) return null;

    const hourlyWithDollar = normalized.match(
      /\$\s?\d{1,4}(?:,\d{3})*(?:\.\d{1,2})?\s*\/\s*(?:hr|hour)\b/i,
    );
    if (hourlyWithDollar) return hourlyWithDollar[0].replace(/\s+/g, '');

    const hourly = normalized.match(
      /\b\d{1,4}(?:\.\d{1,2})?\s*\/\s*(?:hr|hour)\b/i,
    );
    if (hourly) return hourly[0].replace(/\s+/g, '');

    const money = normalized.match(/\$\s?\d{1,4}(?:,\d{3})*(?:\.\d{1,2})?/g);
    if (money) {
      const meaningful = money
        .map((m) => m.replace(/\s+/g, ''))
        .find((m) => m !== '$0');
      if (meaningful) return meaningful;
    }

    const tokens = [
      'negotiable',
      'nego',
      'cheap',
      'best offer',
      'obo',
      'free',
      'trade',
    ];
    const hit = tokens.find((t) => normalized.toLowerCase().includes(t));
    return hit ?? null;
  }

  resolvePrice(priceField: string, title: string, description: string): string {
    const field = priceField.replace(/\s+/g, ' ').trim();
    const fromTitle = this.extractPrice(title);
    const fromDescription = this.extractPrice(description);
    const isPlaceholder = !field || field === '$0' || field === '0';

    if (isPlaceholder) {
      return fromTitle || fromDescription || 'not available';
    }

    if (fromTitle && /\/(?:hr|hour)\b/i.test(fromTitle)) {
      return fromTitle;
    }

    return field || fromTitle || fromDescription || 'not available';
  }

  cleanTitle(raw: string): string {
    const firstLine = raw
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0);

    if (!firstLine) return '';

    return firstLine
      .replace(/\s+/g, ' ')
      .replace(/\s+\$0\s*$/i, '')
      .trim();
  }

  private readonly commonEmailDomains = [
    'gmail.com',
    'googlemail.com',
    'outlook.com',
    'hotmail.com',
    'yahoo.com',
    'icloud.com',
    'aol.com',
    'live.com',
    'msn.com',
    'protonmail.com',
    'me.com',
    'ymail.com',
  ];

  private readonly phonePatterns: RegExp[] = [
    /\(\s*\d{3}\s*\)\s*\d{3}[\s.-]?\d{4}/g,
    /(?:\+?1[\s.-]?)?\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/g,
    /\b\d{3}\s+\d{3}\s+\d{4}\b/g,
    /\b\d{10}\b/g,
  ];

  private normalizeContactText(text: string): string {
    return text
      .replace(/\u00a0/g, ' ')
      .replace(/[•·]/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  extractPhones(text: string): string[] {
    const normalized = this.normalizeContactText(text);
    if (!normalized) return [];

    const withoutEmail = normalized.replace(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
      ' ',
    );
    const found: string[] = [];

    for (const pattern of this.phonePatterns) {
      for (const match of withoutEmail.matchAll(pattern)) {
        const formatted = this.formatPhoneDigits(match[0]);
        if (formatted && !found.includes(formatted)) {
          found.push(formatted);
        }
      }
    }

    return found;
  }

  extractPhone(text: string): string | null {
    return this.extractPhones(text)[0] ?? null;
  }

  extractEmail(text: string): string | null {
    const normalized = this.normalizeContactText(text);
    if (!normalized) return null;

    const lower = normalized.toLowerCase();
    for (const domain of this.commonEmailDomains) {
      const needle = `@${domain}`;
      let from = 0;
      while (true) {
        const idx = lower.indexOf(needle, from);
        if (idx === -1) break;

        const before = normalized.slice(0, idx);
        const local = before.match(/[A-Z0-9._%+-]+$/i)?.[0];
        if (local) return `${local}@${domain}`.toLowerCase();

        from = idx + needle.length;
      }
    }

    const standard = normalized.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    return standard?.[0]?.trim().toLowerCase() ?? null;
  }

  resolvePhone(...sources: Array<string | null | undefined>): string | null {
    const all: string[] = [];
    for (const source of sources) {
      if (!source) continue;
      for (const phone of this.extractPhones(source)) {
        if (!all.includes(phone)) all.push(phone);
      }
    }
    if (all.length === 0) return null;
    return all.join(' / ');
  }

  resolveEmail(...sources: Array<string | null | undefined>): string | null {
    for (const source of sources) {
      if (!source) continue;
      const email = this.extractEmail(source);
      if (email) return email;
    }
    return null;
  }

  private formatPhoneDigits(raw: string): string | null {
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('1')) {
      return `${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
    }
    if (digits.length === 10) {
      return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
    }
    return null;
  }

  extractLocation(raw: string): string | null {
    const normalized = raw.replace(/\s+/g, ' ').trim();
    if (!normalized) return null;
    return (
      normalized
        .replace(/^[\s(-]+/, '')
        .replace(/[\s)]+$/, '')
        .trim() || null
    );
  }

  detectPosterType(text: string): PosterType {
    const normalized = text.toLowerCase();
    const groupSignals = [
      /\bwe\b/,
      /\bour\b/,
      /\bus\b/,
      /\bteam\b/,
      /\bcrew\b/,
      /\bcompany\b/,
      /\blicensed\b/,
      /\binsured\b/,
      /\bbonded\b/,
      /\bllc\b/,
      /\binc\b/,
      /\bcorp\b/,
      /\bagency\b/,
      /\bservices\b/,
      /\bbusiness\b/,
    ];
    return groupSignals.some((re) => re.test(normalized))
      ? 'group'
      : 'individual';
  }
}
