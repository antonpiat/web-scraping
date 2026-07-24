# Listing collector

NestJS + Playwright CLI that collects classified-style listings from a search URL and exports them to Excel.

## Setup

```bash
pnpm install
pnpm run playwright:install
```

## Configuration (.env)

Copy `.env.sample` to `.env` and edit:

- `SITE_URL` — base search URL template; keeps params like `bundleDuplicates`, `cat`, and `#search=…` (required when `--url` is not passed)
- `KEYWORD` — default search keyword
- `POSTED_TODAY` — `true` = Craigslist `postedToday=1` + client-side today check; `false` = no date filter (scrolls to collect older listings up to `maxListings`)
- `CATEGORY` — category code for the search URL builder

## Run

### Option A: Full search URL

```bash
pnpm run scrape -- --url="https://example.com/search/area/region?cat=bbb&query=floor%20cleaning"
```

### Option B: Structured args

```bash
pnpm run scrape -- --area="region" --location="Region Name" --keyword="floor cleaning" --category="bbb"
```

### Useful flags

```bash
pnpm run scrape -- --area="region" --keyword="floor cleaning" --postedToday=false --maxListings=60 --concurrency=3
```

- `--postedToday=true` — only listings posted today
- `--postedToday=false` — all dates; scraper scrolls the search results until it reaches `--maxListings` or no more results load

## Output

- Default filename: `<locationSlug>_<YYYY_MM_DD>.xlsx`
- Custom path: `--out="results_today.xlsx"`

Excel columns: Source, Title, URL, Date Posted, Location, Price, Contact Name, Phone, Email, Poster Type.

## Development

```bash
pnpm run build
pnpm run start:dev
pnpm run test
```
