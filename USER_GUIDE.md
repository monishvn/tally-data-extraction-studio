# User guide — Tally Data Extraction Studio v1.2

## Daily workflow

1. Start Tally Data Extraction Studio Local Connector by double-clicking `START_TALLY_CONNECTOR.bat`.
2. Sign in to the password-protected website and paste the connector pairing code.
3. Select a backup folder or native Tally backup archive in the Backup Input section.
4. Scan it and make a safe working copy.
5. Open/load the working company in TallyPrime, using the displayed steps.
6. Enable TallyPrime's HTTP Server (usually port 9000).
7. Click Test Tally connection.
8. Choose a data type and, where required, a date range. Click Import from Tally.
9. Open Custom Extractor. Select/rename/reorder columns, add filters, sort the result and preview it.
10. Export Excel, CSV or JSON.

## Supported data requests in this build

All Masters; Ledger masters; Groups; Stock Items; Stock Groups; Stock Categories; Units of Measure; Godowns; Cost Centres; Voucher Types; Day Book; Sales Register; Purchase Register; Receipt Register; Payment Register; Journal Register; Trial Balance.

The actual fields and output layout depend on the connected TallyPrime release, selected company, enabled features and Tally's response. These are not guarantees that every release supports every field/report. Validate key record counts and totals against Tally before using the exported file for reporting or audit.

## Output format

- Excel workbook (`.xlsx`) with a data sheet and extraction criteria summary.
- CSV (`.csv`) for flat data.
- JSON (`.json`) with metadata, filters, sort settings and records.

## Important

Raw Tally `.900`, `.1800`, `.TSF` and `.001` files are not converted by a generic file parser. The application uses TallyPrime itself to restore/open the backup copy and then exports data through Tally's read-only XML interface. Always work on a copy, and use a TallyPrime release compatible with the backup.
