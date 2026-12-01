# Update the existing Tally Data Extraction Studio website

Use the existing private repository. Do not create a new repository or a new Render service.

1. Download `Tally_Data_Extraction_Studio_v1.2_COMPLETE.zip` and choose **Extract All**.
2. Open the extracted `Tally_Data_Extraction_Studio_v1.2` folder. Open it so you can see `app.py`, `static`, `templates`, `render.yaml`, and `windows_connector`.
3. Open the existing GitHub repository: `https://github.com/monishvn/tally-data-extraction-studio`.
4. Choose **Add file → Upload files**.
5. Drag the contents of the extracted folder (not the outer folder itself) into the upload area. Keep the folders in their original structure. These are application source files, not Tally company data.
6. Commit the upload directly to the existing `main` branch with a message such as `Upgrade Tally Data Extraction Studio to v1.2`.
7. Open the existing Render service. It should detect the new GitHub commit and deploy it. If it does not, use **Manual Deploy → Deploy latest commit**.
8. Keep the existing Render `APP_PASSWORD` and generated `SECRET_KEY` environment variables unchanged. Never upload these secrets to GitHub.
9. On Windows, use the new v1.2 `START_TALLY_CONNECTOR.bat` from the extracted v1.2 folder. Do not keep running the old v1.1 connector at the same time.

If GitHub shows a conflict or refuses to replace an existing path, stop and do not delete repository files. Use GitHub Desktop to replace the repository working folder with the extracted v1.2 contents, then commit and push; the repository and Render service remain the same.
