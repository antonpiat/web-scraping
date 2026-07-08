import { Injectable } from '@nestjs/common';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { ListingParserService } from '../parser/listing-parser.service';
import type { Listing } from '../types/listing';

export type ScrapeOptions = {
  postedInDays: number;
  maxListings: number;
  concurrency: number;
  headed: boolean;
  category: string;
};

type SearchListingLink = {
  url: string;
  titleHint?: string;
  priceHint?: string;
  locationHint?: string;
};

type DetailSnapshot = {
  title: string;
  price: string;
  description: string;
  datetime: string | null;
  location: string;
  deleted: boolean;
  captcha: boolean;
};

const GOTO_TIMEOUT_MS = 25_000;
const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font']);
const LISTING_PATH_RE = /\/d\//;

@Injectable()
export class ListingScraperService {
  constructor(private readonly parser: ListingParserService) {}

  async scrape(searchUrl: string, opts: ScrapeOptions): Promise<Listing[]> {
    const browser = await chromium.launch({
      headless: !opts.headed,
      args: ['--disable-dev-shm-usage', '--no-sandbox'],
    });
    const context = await browser.newContext();
    await this.enableFastMode(context);

    const page = await context.newPage();

    try {
      await page.goto(searchUrl, { waitUntil: 'commit', timeout: GOTO_TIMEOUT_MS });

      if (await this.isCaptchaPage(page)) {
        throw new Error(
          'Captcha/robot check detected on search page. Try re-running with --headed and/or lower --concurrency.',
        );
      }

      const links = await this.extractListingLinksFromSearchPage(page);
      const limited = links.slice(0, Math.max(0, opts.maxListings));
      const results: Listing[] = [];

      let idx = 0;
      const workerCount = Math.max(1, Math.min(opts.concurrency, limited.length || 1));
      const workers = Array.from({ length: workerCount }, async () => {
        const workerPage = await context.newPage();
        try {
          while (true) {
            const cur = idx++;
            if (cur >= limited.length) return;
            const detail = await this.scrapeDetailPage(workerPage, limited[cur], opts).catch(() => null);
            if (detail) results.push(detail);
          }
        } finally {
          await workerPage.close().catch(() => undefined);
        }
      });

      await Promise.all(workers);
      return results;
    } finally {
      await page.close().catch(() => undefined);
      await context.close().catch(() => undefined);
      await browser.close().catch(() => undefined);
    }
  }

  private async enableFastMode(context: BrowserContext): Promise<void> {
    await context.route('**/*', (route) => {
      const type = route.request().resourceType();
      if (BLOCKED_RESOURCE_TYPES.has(type)) {
        return route.abort();
      }
      return route.continue();
    });
  }

  private async extractListingLinksFromSearchPage(page: Page): Promise<SearchListingLink[]> {
    await page
      .locator('a[href*="/d/"]')
      .first()
      .waitFor({ state: 'attached', timeout: 8_000 })
      .catch(() => undefined);

    const baseUrl = page.url();

    const candidates = await page.$$eval('a[href*="/d/"]', (as) =>
      as.map((a) => {
        const anchor = a as HTMLAnchorElement;
        const row = anchor.closest('li, .cl-search-result, .result-row');
        const price =
          row?.querySelector('.price, .priceinfo, span.price')?.textContent?.trim() || '';
        const location =
          row?.querySelector('.meta, .location, .result-hood, .nearby')?.textContent?.trim() ||
          '';
        const title = (anchor.textContent ?? '').trim();

        return {
          href: anchor.getAttribute('href') ?? '',
          abs: anchor.href ?? '',
          title,
          price,
          location,
        };
      }),
    );

    const urls = new Map<string, SearchListingLink>();
    for (const c of candidates) {
      const rawHref = String(c.href || c.abs || '').trim();
      if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('#')) continue;

      let resolved: string;
      try {
        resolved = new URL(rawHref, baseUrl).toString();
      } catch {
        continue;
      }

      if (!LISTING_PATH_RE.test(resolved)) continue;
      if (resolved.includes('/search/')) continue;
      if (!urls.has(resolved)) {
        urls.set(resolved, {
          url: resolved,
          titleHint: c.title || undefined,
          priceHint: c.price || undefined,
          locationHint: c.location || undefined,
        });
      }
    }

    return [...urls.values()];
  }

  private async scrapeDetailPage(
    page: Page,
    link: SearchListingLink,
    opts: ScrapeOptions,
  ): Promise<Listing | null> {
    await page.goto(link.url, { waitUntil: 'commit', timeout: GOTO_TIMEOUT_MS });
    await page
      .locator('#postingbody')
      .first()
      .waitFor({ state: 'attached', timeout: 5_000 })
      .catch(() => undefined);

    const snapshot = await page.evaluate((): DetailSnapshot => {
      const title =
        document.querySelector('#titletextonly')?.textContent?.trim() ||
        document.querySelector('h1')?.textContent?.trim() ||
        '';
      const price = document.querySelector('span.price')?.textContent?.trim() || '';
      const description = document.querySelector('#postingbody')?.textContent?.trim() || '';
      const datetime = document.querySelector('time.datetime')?.getAttribute('datetime') || null;
      const location =
        document.querySelector('span.postingtitletext small')?.textContent?.trim() ||
        document.querySelector('div.mapaddress')?.textContent?.trim() ||
        '';
      const pageTitle = document.title.toLowerCase();
      const body = document.body?.innerText?.toLowerCase() || '';

      return {
        title,
        price,
        description,
        datetime,
        location,
        deleted:
          pageTitle.includes('404') ||
          body.includes('posting has been deleted') ||
          body.includes('this posting has expired'),
        captcha:
          pageTitle.includes('robot') ||
          pageTitle.includes('captcha') ||
          body.includes('human verification') ||
          body.includes('please verify you are a human'),
      };
    });

    if (snapshot.captcha || snapshot.deleted) return null;

    const rawTitle = snapshot.title || link.titleHint || '';
    const title = this.parser.cleanTitle(rawTitle);
    const rawDescription = snapshot.description.replace(/^QR Code Link to This Post\s*/i, '').trim();
    const description = rawDescription.replace(/\s+/g, ' ').trim();

    const postedDate = snapshot.datetime ? new Date(snapshot.datetime) : null;
    if (postedDate && !this.isWithinDays(postedDate, opts.postedInDays)) return null;

    const location =
      this.parser.extractLocation(snapshot.location) ||
      this.parser.extractLocation(link.locationHint ?? '') ||
      'not available';
    const price = this.parser.resolvePrice(snapshot.price || link.priceHint || '', title, description);

    const contactText = [rawDescription, title, link.titleHint, snapshot.location]
      .filter(Boolean)
      .join('\n');

    let phone = 'not available';
    let email = 'not available';
    let posterType: Listing['posterType'] = 'individual';
    try {
      phone = this.parser.resolvePhone(contactText) ?? 'not available';
      email = this.parser.resolveEmail(contactText) ?? 'not available';
      posterType = this.parser.detectPosterType(contactText);
    } catch {
      // Contact parsing must never drop an otherwise valid listing.
    }

    const sourceHost = (() => {
      try {
        return new URL(link.url).hostname;
      } catch {
        return 'web';
      }
    })();

    return {
      source: sourceHost,
      title: title || 'not available',
      url: link.url,
      datePosted: postedDate ? postedDate.toISOString() : new Date().toISOString(),
      location,
      description: description || 'not available',
      price,
      contactName: 'not available',
      phone,
      email,
      category: opts.category,
      posterType,
    };
  }

  private async isCaptchaPage(page: Page): Promise<boolean> {
    const title = (await page.title().catch(() => '')).toLowerCase();
    return title.includes('robot') || title.includes('captcha');
  }

  private isWithinDays(d: Date, postedInDays: number): boolean {
    const days = Math.max(0, Math.floor(postedInDays));
    const now = new Date();

    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - days);

    const end = new Date(now);
    end.setHours(23, 59, 59, 999);

    return d.getTime() >= start.getTime() && d.getTime() <= end.getTime();
  }
}
