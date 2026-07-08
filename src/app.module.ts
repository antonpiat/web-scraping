import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ScraperModule } from './scraper/scraper.module';
import { ExportModule } from './export/export.module';

@Module({
  imports: [ScraperModule, ExportModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
