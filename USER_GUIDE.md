# User guide — Tally Data Extraction Studio

## 1. Sign in

Open the private HTTPS link shared by your administrator and enter the access password. The application is designed for Windows desktop/laptop use in Microsoft Edge or Google Chrome.

## 2. Export XML from Tally

This release reads Tally XML exports, not the raw proprietary company backup folder. From Tally, use the relevant report or data export option and choose XML. The exact export menu and available fields depend on your Tally Prime / ERP 9 version and report. Save the XML file somewhere on your PC.

You can also import a modern Excel workbook (`.xlsx`, `.xlsm`) or a CSV file.

## 3. Import data

1. Open Dashboard.
2. Click **Import data** or drag a file into the import area.
3. Select one or more `.xml`, `.xlsx`, `.xlsm`, or `.csv` files.
4. The browser reads the selected files. They are not uploaded to the website.
5. Review the available data sources and their record counts.

## 4. Explore

1. Open **Data Explorer**.
2. Choose a data source on the left.
3. Review the available fields and preview rows.
4. Use the preview search box to find text in the visible source records.
5. Click **Build extraction** to configure an output.

XML categories are detected from repeated XML collections and common Tally entity tags. Depending on the XML export, source names and fields can differ.

## 5. Build an extraction

1. Choose a data source.
2. Tick fields in **Available fields**. Untick fields to remove them.
3. Edit the display heading beside a selected field.
4. Use the up/down arrows to rearrange output columns.
5. Add one or more filters. Choose whether all conditions (AND) or any condition (OR) should match.
6. Choose a sort field and ascending/descending order if required.
7. Review the live record count and filtered preview.

For `Between`, enter two comma-separated numeric values, for example `1000,5000`. For `In list` / `Not in list`, enter comma-separated values. Text conditions are case-insensitive. The first version supports sorting by one field at a time.

## 6. Export

- **Export Excel** downloads an `.xlsx` workbook with an `Extract` sheet and an `Extraction Info` sheet.
- **Export CSV** downloads the visible selected columns and matching rows as CSV.

The downloaded file is created by your browser and saved to your Windows Downloads folder (or the browser's configured download location).

## 7. Save templates

Click **Save template** in Custom Extractor and enter a name. Templates are stored in the current browser's local storage on that Windows profile. They are not shared with another user's browser. Import a matching source before applying a saved template.

## 8. Export history

Export History stores a local list of generated file names, formats, source names and record counts. It does not store the exported accounting data. Clearing browser site data may remove local templates and history.

## 9. Data privacy and important checks

- Imported accounting files stay in the current browser tab's memory; close/refresh the tab to clear the imported data.
- Do not share your sign-in password with unauthorised people.
- Always validate extracted totals, debit/credit signs, dates, and row granularity against Tally before using results for audit or statutory purposes.
- If a voucher contains multiple ledger allocations or inventory rows, a flattened XML view may not represent the exact accounting relationship you need. Do not sum repeated parent-level values without checking the row structure.
- The application is read-only and does not create or modify Tally vouchers or masters.
