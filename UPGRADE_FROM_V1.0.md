# Upgrade from the first deployed website

This v1.2 package is a full source replacement for the original website project. It preserves the same Flask login app, Render Blueprint service name and website password environment variables, while adding the local backup assistant and JSON export.

## What changed

- New local Windows folder/archive picker.
- Local metadata scan for company folders and `.900`, `.1800`, `.TSF` file families.
- Safe local working-copy creation; originals are never modified.
- TallyPrime launch helper.
- Tally XML export data types expanded to common masters and registers.
- JSON export added alongside XLSX and CSV.
- Updated guide clarifies the role of TallyPrime's native restore/open process.

## Updating the existing GitHub repository

The Render service is linked to the GitHub repository, so the same website URL can be retained. Replace the existing repository files with the files from this package, preserving the folder structure and including hidden files (`.gitignore`, `.env.example`). Commit the update to the same branch (`main`). Render should deploy the new commit automatically.

If GitHub's web upload page does not allow overwriting an existing file, use GitHub's web editor to replace that file, or use GitHub Desktop to replace the repository working tree with this package and commit/push. Do not create a second repository unless you deliberately want a new website URL.

## Render secrets

Keep the current `APP_PASSWORD` and generated `SECRET_KEY` values in Render. They are not included in the ZIP and should not be pasted into GitHub.

## Local connector replacement

On each Windows PC, replace the old `START_TALLY_CONNECTOR.bat` and `windows_connector/TallyLocalConnector.ps1` with v1.2 files, or extract this package to a new folder and run the new BAT file. The connector code changes each run. The website URL must be included in the connector's allowed origin list; if your Render URL differs from the default, set `TDE_ALLOWED_ORIGIN` in the Windows environment to your exact origin or add it to `$AllowedOrigins` in the PowerShell script.
