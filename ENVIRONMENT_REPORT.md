# FaceTap Lock environment report

## Setup (hardware/software)

Run the prototype from this directory with `python -m http.server 8000`, then open `http://localhost:8000` in a current desktop browser. No package installation, framework, or build step is required. The experiment needs a keyboard and pointing/touch input; camera-based face input additionally needs a webcam and browser camera permission. The local `lib/face-api.js` file and `models/` weights provide face detection and landmark tracking. A missing library, missing weights, or unavailable camera produces a visible warning and switches face input to mouse simulation.

The setup screen accepts participant IDs containing a positive number (for example `P01`). That number selects the Latin-square order group; an optional dropdown can override the group. The chosen order and even/odd PIN-list assignment are shown before starting.

## Data collection (columns, how, where)

The experiment logs 2 practice trials per condition, followed by 3 trials per condition in each of 2 blocks. Each main condition set ends with a 1–7 ease-of-use rating. An experimenter can flag an in-progress or completed trial as invalid; the original row is retained with `invalid=1` and a new trial is appended to the same set. A 2-minute break separates the blocks.

Trial CSV columns begin with `participant_id`, `technique`, `condition_1`, `condition_2`, `trial_no`, `block_no`, `task_description`, `user_response`, `trial_start_time`, `trial_end_time`, `trial_duration_ms`, and `accuracy`, followed by session, condition, PIN, outcome, error, timing, input-source, and browser metadata fields. `synthetic` distinguishes generated pilot rows (`1`) from real sessions (`0`). Ratings are stored as separate rows with participant, technique, PIN length, block, rating, and timestamp.

Data is saved after every completed trial to this browser's `localStorage` using key `facetap_sessions_v2`. At session end, the browser downloads separate trial and rating CSV files to its configured download folder. “Download all saved data” exports accumulated local sessions. Move or rename the downloaded files into `Data/` as part of the study's data-management process. No webcam frames are saved or transmitted; face landmarks are processed in memory by the browser.

## Replication

1. Start the static server and open the local URL in the same browser for every participant.
2. Enter the participant ID. Confirm the displayed order and list assignment, or select a manual order-group override if the protocol requires one.
3. Choose camera or mouse simulation. For camera input, grant browser permission and position the participant in even front lighting; use simulation if camera startup fails.
4. Start the experiment. Read each condition's instructions, then use **Ready** or **Enter** to start a 3-2-1 countdown. The trial clock begins when the keypad becomes active.
5. Run the practice set, the first block and its ratings, the timed break, then the second block and its ratings. Use **I** or “Flag invalid” only when the trial should be excluded and repeated.
6. At completion, retain both participant CSV downloads. If needed, use the end-screen buttons to download them again. Store analysis copies under `Data/`; do not include rows marked `synthetic=1`.
7. Keep this browser profile and its local storage intact until the downloads have been checked. The “Clear saved data” button permanently clears the browser's saved sessions after confirmation.

## Known limitations

Webcam landmark quality varies with camera hardware, face angle, distance, occlusion, and lighting. Camera permission and reliable face tracking should be checked before collection; mouse simulation is a fallback and is identified in `input_source`. The experiment has no resume workflow after refresh, although already-logged trial rows persist in local storage. Local storage is specific to the browser profile and device and is not a backup or a secure study archive. CSV downloads require the browser's download behavior to allow both files at session end.
