# FaceTap Lock experiment

## Run locally and offline

From this folder, start Python's static server:

```powershell
python -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000). For real sessions, use HTTPS (for example the GitHub Pages site), allow access to the iPad's front camera, and keep the page open online until the offline cache finishes installing. The service worker caches the app and its local face-api.js/model files on the device. No images or video are saved or uploaded.

Mouse simulation is available only at a URL containing `?debug=1`, such as [http://localhost:8000/?debug=1](http://localhost:8000/?debug=1). Debug trials are marked `input_source=simulated`; real trials use the camera.

## Experiment flow

Choose P01–P08 or PILOT1/PILOT2. The participant ID determines order group and PIN-list rotation. After agreement and instructions, each participant completes one practice trial for each face condition in their assigned order, then two blocks of three trials per condition. A 1–7 ease rating follows each condition set, and a two-minute break separates the blocks. Touch has no practice trials; its first condition includes an unrecorded keypad walkthrough.

- **Enter** starts the countdown or advances after a trial.
- **I** opens the researcher invalidation dialog for eligible trials.
- In `?debug=1` mode, **M** simulates mouth confirmation and **X** simulates delete.
- Touch the keypad to enter digits; **⌫** deletes before submission.

Trials time out after 90 seconds. Refreshing during an active session prompts the researcher to resume from the saved position. Saved data is stored in this browser's `localStorage` under `facetap_final_sessions_v1`.

## Data files

At session end, download the participant's trials and ratings CSVs. On iPad Safari, the CSV text is also shown for copying if a download is blocked. The trial CSV retains the required schema, including `order_group`, `input_source`, `pilot`, and `synthetic`; the ratings CSV has one row per condition per block. Move checked downloads into `Data/` for analysis. Clearing saved data requires confirmation.
