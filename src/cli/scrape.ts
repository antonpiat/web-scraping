import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { config as loadDotEnv } from 'dotenv';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { AppModule } from '../app.module';
import { ListingScraperService } from '../scraper/web/listing-scraper.service';
import { ExcelExportService } from '../export/excel-export.service';

type Args = {
  url?: string;
  area?: string;
  location?: string;
  keyword?: string;
  category?: string;
  postedToday?: boolean;
  out?: string;
  headed?: boolean;
  maxListings?: number;
  concurrency?: number;
};

function parseEnvBool(value: string | undefined, fallback = false): boolean {
  if (value == null || value.trim() === '') return fallback;
  const v = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(v)) return false;
  return fallback;
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function formatDateYMD(d: Date): string {
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}_${mm}_${dd}`;
}

function deriveAreaSlug(args: Args, env: NodeJS.ProcessEnv): string {
  if (args.area) return args.area;

  const site = env.SITE_URL?.trim();
  if (site) {
    const m = site.match(/\/search\/area\/([^/?#]+)/);
    if (m?.[1]) return m[1];
  }

  return 'default';
}

function buildAreaSearchUrl(args: Args, env: NodeJS.ProcessEnv): string {
  const site = env.SITE_URL?.trim();
  if (!site) {
    throw new Error('SITE_URL is required in .env when --url is not provided');
  }

  // Start from SITE_URL so params like bundleDuplicates, cat, and #search=… are kept.
  let url: URL;
  try {
    url = new URL(site);
  } catch {
    throw new Error('SITE_URL must be a valid URL');
  }

  const area = deriveAreaSlug(args, env);
  url.pathname = `/search/area/${encodeURIComponent(area)}`;

  const category = (args.category || env.CATEGORY || '').trim();
  const keyword = (args.keyword || env.KEYWORD || '').trim();

  // Override only when explicitly provided; otherwise keep SITE_URL values (e.g. cat=bbb).
  if (category) url.searchParams.set('cat', category);
  if (keyword) url.searchParams.set('query', keyword);

  if (Boolean(args.postedToday)) {
    url.searchParams.set('postedToday', '1');
  } else {
    url.searchParams.delete('postedToday');
  }

  // Match Craigslist UI encoding (spaces as %20, not +).
  return url.toString().replace(/\+/g, '%20');
}

/**
 * Apply or clear Craigslist's postedToday URL filter.
 * When false, strip postedToday even if --url / SITE_URL already includes it.
 */
function applyPostedTodayFilter(
  searchUrl: string,
  postedToday: boolean,
): string {
  try {
    const url = new URL(searchUrl);
    if (postedToday) {
      url.searchParams.set('postedToday', '1');
    } else {
      url.searchParams.delete('postedToday');
    }
    return url.toString().replace(/\+/g, '%20');
  } catch {
    return searchUrl;
  }
}

async function main() {
  loadDotEnv();

  // pnpm runs scripts as: <cmd> -- <args...>
  // If we pass hideBin(process.argv) directly, yargs sees the leading "--" and stops parsing options.
  const pnpmArgs = hideBin(process.argv);
  if (pnpmArgs[0] === '--') pnpmArgs.shift();

  const argv = (await yargs(pnpmArgs)
    .scriptName('scrape')
    .option('url', {
      type: 'string',
      describe: 'Search URL to scrape (overrides builder)',
    })
    .option('area', {
      type: 'string',
      describe: 'Region slug for search URL builder',
    })
    .option('location', {
      type: 'string',
      describe: 'Human label for output + filename',
    })
    .option('keyword', { type: 'string', describe: 'Search keyword' })
    .option('category', {
      type: 'string',
      describe: 'Category code for search URL builder',
    })
    .option('postedToday', {
      type: 'boolean',
      default: parseEnvBool(process.env.POSTED_TODAY, false),
      describe:
        'Only include listings posted today (Craigslist postedToday=1). false = no date filter',
    })
    .option('out', { type: 'string', describe: 'Output .xlsx path (optional)' })
    .option('headed', {
      type: 'boolean',
      default: false,
      describe: 'Run browser headed for debugging',
    })
    .option('maxListings', {
      type: 'number',
      default: 60,
      describe: 'Max number of listings to visit',
    })
    .option('concurrency', {
      type: 'number',
      default: 6,
      describe: 'Concurrent detail-page workers',
    })
    .strict()
    .help().argv) as unknown as Args;

  const searchUrl = applyPostedTodayFilter(
    argv.url?.trim() || buildAreaSearchUrl(argv, process.env),
    Boolean(argv.postedToday),
  );
  // Prefer explicit category args; else reuse cat from the final search URL / SITE_URL.
  const category =
    (argv.category || process.env.CATEGORY || '').trim() ||
    new URL(searchUrl).searchParams.get('cat')?.trim() ||
    '';

  const locationLabel = (
    argv.location || deriveAreaSlug(argv, process.env)
  ).trim();
  const defaultOut = `${slugify(locationLabel)}_${formatDateYMD(new Date())}.xlsx`;
  const outPath = (argv.out?.trim() || defaultOut).replace(/^"+|"+$/g, '');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const scraper = app.get(ListingScraperService);
    const exporter = app.get(ExcelExportService);

    const listings = await scraper.scrape(searchUrl, {
      postedToday: Boolean(argv.postedToday),
      maxListings: Number(argv.maxListings ?? 60),
      concurrency: Number(argv.concurrency ?? 6),
      headed: Boolean(argv.headed),
      category,
    });

    await exporter.exportListings(listings, outPath);

    console.log(
      JSON.stringify({ searchUrl, outPath, scraped: listings.length }, null, 2),
    );
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
