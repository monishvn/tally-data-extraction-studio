# Local backup assistant and Tally connector — v1.2

## What the helper can and cannot do

The helper selects local folder/archive paths, scans file names/extensions/counts, creates a separate working copy, can launch TallyPrime if found, and then provides a read-only XML bridge to Tally. It does not decode or edit proprietary Tally data files.

## Install/run on Windows

1. Extract the application package to a normal folder.
2. Double-click `START_TALLY_CONNECTOR.bat`.
3. Keep the black PowerShell window open. Copy the one-time pairing code from it.
4. Sign in to the website and paste the pairing code into the Local pairing code box.
5. Use **Choose backup folder** or **Choose backup archive**, then **Scan selected backup**.
6. Click **Make safe working copy**.

## If you selected a complete data folder

- The helper copies the entire selected folder to `%LOCALAPPDATA%\TallyDataExtractionStudio\WorkingBackups\...`.
- If you selected the numbered company folder itself (for example `10000`), its copy is placed inside a new parent folder. The parent working path is displayed.
- In TallyPrime, use Alt+Y (Data) > Data Path (menu wording may differ slightly by release) and select the displayed working data path. Load the company.

## If you selected a native Tally backup archive

- The helper copies the archive into a local `BackupArchive` subfolder and creates a separate `RestoredData` destination folder.
- In TallyPrime, use Alt+Y (Data) > Restore or Backup & Restore > Restore, depending on release. Select the copied archive as the source and `RestoredData` as the destination.
- If the archive is password-protected, enter the password in TallyPrime. The helper does not collect or store it.
- Do not overwrite the original/live company.

## Connect and extract

1. In TallyPrime, load the restored/working company.
2. Enable the HTTP Server in F1 (Help) > Settings > Advanced Configuration. Default port is normally 9000.
3. In the website, enter the Tally HTTP port and click Test Tally connection.
4. Select the required data type and date range (for date-based registers), then click Import from Tally.
5. Data returns directly to the browser. Use the custom extractor to choose fields, filters and sorting; export XLSX, CSV or JSON.

## Data-format and version notes

- Tally's internal data formats include `.900` and `.1800`; filenames and exact file sets vary by release. `.TSF` files are state/control files and are copied as part of the working copy but are not parsed by this helper.
- Native backup archives commonly use numbered segments such as `.001`; exact archive naming differs by release and backup type.
- No tool can promise that a single installed TallyPrime release opens every backup from every TallyPrime release. Tally's own migration/compatibility rules apply. Install or use a compatible release; do not allow a migration/repair to run on the original backup.
- Some legacy sources may need an intermediate Tally release to migrate before a current TallyPrime version can open them. The tool will not silently rewrite or downgrade data.
- If Tally returns an unsupported report or a blank dataset, the selected report/field may not exist in that release. Check the same report in Tally.

## Privacy and security

- Connector binds only to loopback `127.0.0.1:8765`.
- Requests require a cryptographically random one-run pairing code.
- Connector accepts only the configured website origin(s).
- Only pre-defined Tally `EXPORT` requests are sent to `127.0.0.1:<port>`.
- No raw backup or accounting data is sent to Render.
- The source backup is never modified. A separate working copy is created locally.

## Troubleshooting

- Pairing failure: use the current code shown in the connector window; it changes on restart.
- Windows dialog does not appear: check that the connector window is not behind the browser; restart the BAT file using Windows PowerShell.
- Website cannot reach connector: allow local/loopback network access for the Render website in Chrome/Edge.
- Tally connection fails: open the company, enable HTTP Server, confirm port 9000 (or configured port), then retry.
- Tally cannot open the copy: use the TallyPrime release compatible with the backup. A backup from a newer release may not open in an older release.
