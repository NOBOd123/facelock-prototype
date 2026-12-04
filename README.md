# FaceTap Lock experiment

## Run locally

From this folder, start Python's static server:

```powershell
python -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000). Real sessions use webcam face input; grant camera permission when prompted. Face model weights are served from `models/`. If webcam tracking cannot start, face trials will not switch to simulation. To run face input in mouse simulation for debugging, open [http://localhost:8000/?debug=1](http://localhost:8000/?debug=1).

## Experiment controls

- **Enter**: start the visible 3-2-1 countdown when the trial is ready; continue after a trial result.
- **I**: flag a running or completed trial as invalid. A replacement is appended to the end of that condition set.
- In `?debug=1` mode, **M** simulates an open mouth to confirm the highlighted digit and **X** simulates a head shake to delete the last digit.
- Touch or click digits to enter them; **⌫** deletes the last digit.

The experiment uses 2 practice trials per condition, then two blocks of 3 trials per condition with an ease rating after each set. The setup page shows the counterbalanced order and PIN-list assignment before the experiment starts. The order group is derived automatically from the selected participant ID.

## Data files

At session end the browser downloads a trial CSV and a separate ratings CSV. “Download all saved data” exports both CSVs for all sessions stored in this browser. Downloads are saved to the browser's configured download folder; rename or move them into `Data/` for analysis. Session data is also stored in browser `localStorage` under `facetap_sessions_v2`. Clearing saved data requires confirmation.

