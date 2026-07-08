import { Module } from '@nestjs/common';
import { ListingScraperService } from './web/listing-scraper.service';
import { ListingParserService } from './parser/listing-parser.service';

@Module({
  providers: [ListingScraperService, ListingParserService],
  exports: [ListingScraperService, ListingParserService],
})
export class ScraperModule {}
