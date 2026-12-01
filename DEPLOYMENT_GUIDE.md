# Deployment guide — create your private access link

This guide publishes the browser application at a password-protected HTTPS address. It does not create a public link on your behalf; you (or your IT administrator) must connect the project to a hosting account and deploy it.

## Before you begin

You need:

1. A GitHub account (to hold the application source in a **private** repository).
2. A Render account (or another Python/Docker host).
3. A strong shared access password that you will give to authorised users only.

The application does not need a database. Do not add a database or file-storage service for Tally files.

## Part 1 — Put the project in a private GitHub repository

1. Download and extract `Tally_Data_Extraction_Studio_Browser_v1.zip` on your Windows PC.
2. Open GitHub and create a new repository named `tally-data-extraction-studio`.
3. Set repository visibility to **Private**.
4. Upload the extracted project files and folders to the repository root. Preserve the folders `static`, `templates`, and `examples`.
5. Confirm that `app.py`, `requirements.txt`, `render.yaml`, and `Dockerfile` are visible at the repository root.
6. Do not upload a real `.env` file or any Tally XML/backup data. `.env.example` contains placeholders only.

## Part 2 — Deploy on Render using the included Blueprint

1. Sign in to Render.
2. Choose **New → Blueprint** (Render may label this as Infrastructure as Code / Blueprint).
3. Connect the GitHub account and select your private `tally-data-extraction-studio` repository.
4. Render reads `render.yaml`. Review the proposed web service named `tally-data-extraction-studio`.
5. When prompted for `APP_PASSWORD`, enter a strong password. Use at least 16 characters; a long random passphrase is preferable. Keep it in a password manager.
6. Render generates `SECRET_KEY` from the Blueprint. Do not replace it with a public or guessable value.
7. Keep `COOKIE_SECURE=true`. The hosted service must use HTTPS.
8. Create / deploy the Blueprint and wait for the service status to become Live.
9. Open the generated HTTPS `onrender.com` URL. It should show the Tally Data Extraction Studio sign-in page.
10. Enter the `APP_PASSWORD` you created. The workspace should open.

The current Blueprint selects Render's Singapore region to reduce network distance for users in India, and uses the free plan to keep the initial hosting cost low. Render documents that free web services can spin down after 15 minutes of inactivity and spin up on the next request; the first visitor after idle may experience a delay. Check Render's current pricing and free-service limits before using it for business-critical access. You can change the service to a paid plan in Render if you need always-on access.

Official provider references:
- [Render Blueprint YAML reference](https://render.com/docs/blueprint-spec)
- [Deploy a Flask app on Render](https://render.com/docs/deploy-flask)
- [Render environment variables and secrets](https://render.com/docs/configure-environment-variables)

## Part 3 — Share access with Windows users

No Windows installer is required for Option B.

1. Send authorised users the HTTPS service URL.
2. Send the shared access password separately (for example, by an approved password manager).
3. Users open the link in Microsoft Edge or Google Chrome on Windows.
4. They enter the password and use the app.
5. They select XML/CSV/XLSX files from their own PC. The files are processed in that user's browser and downloaded back to that PC.

### Optional: make it feel like a desktop app

**Microsoft Edge:** Open the app link, select `…` → `Apps` → `Install this site as an app` (menu wording may vary by Edge version). The installed shortcut opens the same hosted app in its own window.

**Google Chrome:** Open the app link and use the install icon in the address bar if shown, or open the browser menu and select the available `Install page as app` option (wording can vary by Chrome version).

This creates a shortcut/web app, not a native Windows offline executable.

## Part 4 — Change the shared password

1. Open the Render service dashboard.
2. Go to the service's **Environment** page.
3. Edit `APP_PASSWORD` and save/deploy the updated environment.
4. Test sign-in with the new password.
5. Share the new password with authorised users and tell them the old password is revoked.

The app uses one shared password. It does not currently support separate usernames, user roles, password-reset emails, or an individual user audit trail.

## Part 5 — Basic smoke test after deployment

1. Open the root URL in a private/incognito window.
2. Confirm that `/app` redirects to sign-in when not authenticated.
3. Enter an incorrect password and confirm that the workspace does not open.
4. Enter the correct password.
5. Import `examples/sample_tally_export.xml` from the project ZIP.
6. Confirm that data categories such as Vouchers, Ledgers and Stock items appear.
7. Open Custom Extractor, select a source, choose columns, add a filter, and export both Excel and CSV.
8. Check that the downloaded Excel file contains `Extract` and `Extraction Info` sheets.
9. In browser developer tools → Network, confirm that the XML/XLSX file itself is not sent in a request. The only application requests should be page/static assets, sign-in, and sign-out.

## Hosting on another provider

The project includes a `Dockerfile`. A Docker-compatible host can build the image and run it with these environment variables:

- `APP_PASSWORD` — required shared access password.
- `SECRET_KEY` — required long random session-signing secret.
- `COOKIE_SECURE=true` — keep true behind HTTPS.
- `PORT` — the host's listening port (the app defaults to 8000).

The service start command is already included in the Dockerfile. The host must terminate HTTPS and forward requests to the container. Do not expose the app over plain public HTTP.

## Troubleshooting

- **Server says APP_PASSWORD is not set:** Add it in the hosting service's environment variables and redeploy.
- **Sign-in loops:** Confirm HTTPS is enabled and `COOKIE_SECURE=true`; browser session cookies must be allowed.
- **The first visit is slow:** A free service may have spun down while idle.
- **XML imports but fields look unfamiliar:** Tally XML layouts vary by export report. Try a more detailed XML export and inspect the source's preview. Reconcile output against Tally.
- **Raw Tally backup won't import:** This version requires an XML export from Tally; raw proprietary backup parsing is not implemented.
- **XLSX will not import:** Use a modern `.xlsx` / `.xlsm` workbook and a recent Chrome or Edge. Legacy `.xls` is not supported.
