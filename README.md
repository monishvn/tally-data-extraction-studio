# Tally Data Extraction Studio — Browser Edition (v1.0)

A password-protected Windows-browser application for read-only data exploration and spreadsheet extraction. The application server is used only for sign-in and serving the user interface. Selected accounting files are opened and processed by JavaScript in the user's browser; there is no file-upload endpoint in this project.

## What is included

- Password-gated workspace using a shared access password.
- Tally XML import with generic repeated-collection discovery and field flattening.
- CSV and `.xlsx` / `.xlsm` worksheet import.
- Data source explorer, field list and 100-row preview.
- Custom column selection, column heading rename and column reordering.
- AND / OR filters: equals, not equal, contains, not contains, starts/ends with, greater/less than, between, blank/not blank, in/not in list.
- One-field ascending/descending sorting.
- Excel export with `Extract` and `Extraction Info` worksheets.
- CSV export.
- Browser-local extraction templates and export history.
- Mobile-responsive layout, intended for Windows desktop/laptop browsers.

## Important scope limits

This is a working first release, not the complete enterprise feature list in the project brief. Raw proprietary Tally company backup folders (including `.900` / `.tbk` style backups) are **not** decoded directly. Export the relevant data from Tally to XML first, then import that XML here. Direct Tally Prime / ERP 9 live connection is not included. XML structures differ by Tally report/export configuration; inspect the preview and reconcile totals against Tally before relying on an extraction.

The current release does not yet implement all predefined GST/ledger/outstanding/financial report modules, nested group subtotals, cross-table join logic, formula columns, voucher-to-inventory row-granularity reconciliation, company/financial-year comparison, or a comprehensive Tally backup decoder. The XML reader flattens nested fields into text/number columns; it does not claim accounting semantics for every XML tag. It may consolidate repeated child values within a parent row. Review the selected row level and reconcile debit/credit and quantities before using output for audit or statutory reporting.

The XLSX reader handles modern Office Open XML workbooks. Legacy binary `.xls` files are not supported. For imported Excel date-formatted cells, some date values may appear as Excel serial numbers; verify and format dates as needed. No macros are executed from `.xlsm` files.

## Run locally (administrator / developer)

Python 3.11 or 3.12 is recommended.

### Windows PowerShell

```powershell
# 1. Extract this ZIP to a folder, for example C:\TallyDataStudio
cd C:\TallyDataStudio

# 2. Create and activate a virtual environment
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1

# 3. Install the server packages
python -m pip install -r requirements.txt

# 4. Set secrets for this local test session (choose your own values)
$env:APP_PASSWORD = "replace-with-your-own-long-password"
$env:SECRET_KEY = "replace-with-a-long-random-secret"
$env:COOKIE_SECURE = "false"

# 5. Start the local web server
python app.py
```

Open `http://127.0.0.1:8000` in Edge or Chrome. The local server is accessible only on your PC unless you deliberately expose it on your network. Stop it with `Ctrl+C`.

## Hosted deployment

See [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md). The included `render.yaml` is configured for Render's free web service. Free services may spin down when idle and take longer to respond on the first visit after inactivity. See the provider's current plan details before use.

## Privacy model

- No import, export, preview, template or history data is sent to the Flask server.
- The application JavaScript does not call an API to upload files; the file input/drag-drop handlers use the browser File API.
- Records stay in the page's memory. Templates and export history are saved in the user's browser `localStorage` on that device/browser.
- Exported XLSX/CSV files are created as browser-generated downloads.
- The sign-in service receives only the password form submission, session cookie and normal web request metadata.
- Anyone with the shared password can access the same portal. There are no individual user accounts or per-user activity logs in v1.

Because Option B is a hosted link, an internet connection is required to open the link and sign in. Once the app is open, data extraction and file generation run locally in the browser; this is **not** a fully offline website available from a fresh browser session without internet.

## Security notes

Set strong, unique values for `APP_PASSWORD` and `SECRET_KEY`. Never commit `.env`, access passwords or secret keys to a repository. Use a private source repository and a host that provides HTTPS. Change the shared password by updating the hosting environment variable and redeploying/restarting the service. For several independent customers, use separate deployments/passwords or add a proper user-management system before distributing the link widely.
