# FaceTap Lock experiment

## Run locally

From this folder, start Python's static server:

```powershell
python -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000). Camera access is available on localhost when the browser grants permission. Face model weights are served from `models/`; if the library, weights, or camera cannot start, face input falls back to mouse simulation.

## Experiment controls

- **Enter**: start the visible 3-2-1 countdown when the trial is ready; continue after a trial result.
- **I**: flag a running or completed trial as invalid. A replacement is appended to the end of that condition set.
- **M**: hold to simulate an open mouth and confirm the highlighted digit in face simulation mode.
- **X**: delete the last digit in face simulation mode.
- Touch or click digits to enter them; **⌫** deletes the last digit.

The experiment uses 2 practice trials per condition, then two blocks of 3 trials per condition with an ease rating after each set. The setup page shows the counterbalanced order and PIN-list assignment before the experiment starts.

## Data files

At session end the browser downloads a trial CSV and a separate ratings CSV. “Download all saved data” exports both CSVs for all sessions stored in this browser. Downloads are saved to the browser's configured download folder; rename or move them into `Data/` for analysis. Session data is also stored in browser `localStorage` under `facetap_sessions_v2`. Clearing saved data requires confirmation.

“Download synthetic pilot CSV” creates clearly marked example rows (`synthetic=1`) for testing an analysis pipeline; exclude those rows from collected data.
Hi
