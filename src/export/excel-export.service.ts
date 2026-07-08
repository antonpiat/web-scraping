import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { Listing } from '../scraper/types/listing';

@Injectable()
export class ExcelExportService {
  async exportListings(listings: Listing[], outPath: string): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('listings');

    sheet.columns = [
      { header: 'Source', key: 'source', width: 14 },
      { header: 'Title', key: 'title', width: 55 },
      { header: 'URL', key: 'url', width: 60 },
      { header: 'Date Posted', key: 'datePosted', width: 22 },
      { header: 'Location', key: 'location', width: 26 },
      { header: 'Price', key: 'price', width: 14 },
      { header: 'Contact Name', key: 'contactName', width: 20 },
      { header: 'Phone', key: 'phone', width: 18 },
      { header: 'Email', key: 'email', width: 26 },
      { header: 'Poster Type', key: 'posterType', width: 14 },
    ];

    for (const l of listings) {
      sheet.addRow({
        source: l.source,
        title: l.title,
        url: l.url,
        datePosted: l.datePosted,
        location: l.location,
        price: l.price,
        contactName: l.contactName,
        phone: l.phone,
        email: l.email,
        posterType: l.posterType,
      });
    }

    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];

    const urlCol = sheet.getColumn('url');
    urlCol.eachCell((cell, rowNumber) => {
      if (rowNumber === 1) return;
      const url = String(cell.value ?? '').trim();
      if (!url) return;
      cell.value = { text: url, hyperlink: url };
    });

    await workbook.xlsx.writeFile(outPath);
  }
}

