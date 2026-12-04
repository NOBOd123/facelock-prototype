# FaceTap Lock experiment

## Run locally and offline

From this folder, start Python's static server:

```powershell
python -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000). For real sessions, use HTTPS (for example the GitHub Pages site), allow access to the iPad's front camera, and keep the page open online until the offline cache finishes installing. The service worker caches the app and its local face-api.js/model files on the device. Both Google Forms questionnaires require an internet connection and submit responses to Google Forms. Face conditions show a 3×4 selection grid over the live preview, with the selected cell highlighted, plus tracking dots on the detected nose and mouth landmarks. Webcam video is processed locally and never saved or uploaded.

Mouse simulation is available only at a URL containing `?debug=1`, such as [http://localhost:8000/?debug=1](http://localhost:8000/?debug=1). Debug trials are marked `input_source=simulated`; real trials use the camera.

## Experiment flow

Choose P01–P08 or PILOT1/PILOT2. PILOT1 and PILOT2 are for pilot testing, use order group 1, and are flagged `pilot=1` so the analysis excludes them. The participant ID determines order group and PIN-list rotation. Complete the pre-questionnaire and agreement step first. Each participant then completes one practice trial for each face condition in their assigned order, followed by two blocks of three trials per condition. Main-trial PINs follow the assigned PIN list exactly. A 1–7 ease rating follows each condition set, and a two-minute break separates the blocks. Complete the post-questionnaire before downloading data. Touch has no practice trials; its first condition includes an unrecorded keypad walkthrough.

- **Enter** starts the countdown or advances after a trial.
- **I** opens the researcher invalidation dialog for eligible trials.
- In `?debug=1` mode, **M** simulates mouth confirmation and **X** simulates delete.
- Touch the keypad to enter digits; **⌫** deletes before submission.

Trials time out after 90 seconds. Refreshing during an active session prompts the researcher to resume from the saved position. Saved data is stored in this browser's `localStorage` under `facetap_final_sessions_v1`.

## Data files

At session end, use **Download both CSV files** to download the participant's separate trials and ratings CSVs. Download and verify these files after each participant: sessions remain in this browser's localStorage, but the finish screen only exports the current participant's files. On iPad Safari, use the CSV text controls for copying if a download is blocked. The trial CSV retains the required schema, including `order_group`, `input_source`, `pilot`, and `synthetic`; the ratings CSV has one row per condition per block. Move checked downloads into `Data/` for analysis. Clearing saved data requires confirmation.
