# FaceTap Lock environment report

## Setup (hardware/software)

Run this folder with `python -m http.server 8000` for local checks. Real iPad sessions must use HTTPS and landscape orientation. No package installation, framework, or build step is required. Local `lib/face-api.js` and `models/` assets provide face detection and landmark tracking. The service worker caches the static app and model assets for offline use after its initial successful installation. The pre- and post-questionnaires are hosted by Google Forms and require internet access; responses are submitted directly to Google. Face trials require front-camera permission; denial or unavailable camera access prevents the condition from starting. A live camera preview with the 3×4 mapped selection grid is shown during face conditions; the selected cell is highlighted. Video is processed locally and never stored or uploaded. Mouse simulation is limited to URLs containing `?debug=1`.

The participant selector includes P01–P08, PILOT1, and PILOT2. P01/P05/PILOT IDs use group 1; P02/P06 group 2; P03/P07 group 3; and P04/P08 group 4. The participant ID also determines PIN-list assignment. Pilot sessions are flagged with `pilot=1`.

## Data collection

The session begins with the pre-questionnaire and required agreement checkbox. One face practice trial is run for each face condition in the participant's order before Block 1; up to two extra practice trials may be added per face condition. There are no touch practice trials. The first touch condition has an unlogged walkthrough. Main trials follow each assigned PIN list in order. Two blocks each contain three trials per condition, and each set ends with an ease rating. A two-minute break separates the blocks. The post-questionnaire appears after the final trial and rating, before downloads. The trial timeout is 90 seconds.

Trial CSV columns, in order: `participant_id, order_group, session_id, condition, technique, pin_length, block, trial_in_set, trial_index, is_practice, extra_practice, target_pin, entered_pin, correct, timeout, completion_time_ms, delete_count, invalid, invalid_reason, input_source, pilot, synthetic, device, timestamp_iso`. Ratings CSV columns: `participant_id, condition, block, rating, timestamp_iso`. Invalid trials remain in the data and are repeated at the end of their condition set. `synthetic` is always 0; debug simulation uses `input_source=simulated`, while camera trials use `input_source=camera`.

Progress, trial rows, ratings, and researcher-intervention notes are stored in browser `localStorage` under `facetap_final_sessions_v1`. Refreshing an active session prompts the researcher to resume. No webcam images or video are stored or transmitted; face tracking is processed in memory. At session completion, download both CSVs. On iPad Safari, CSV text is also displayed for copying if downloads are blocked. Local storage is device/browser-specific and is not a backup.

## Replication

1. Publish the static files to HTTPS and leave the site open until offline caching is ready. Keep a network connection for the Google Forms.
2. Select the participant ID, review the assigned condition order and PIN-list assignment, submit the pre-questionnaire, and complete the agreement step.
3. Allow front-camera access and position the participant with a clear view of the iPad. Do not use `?debug=1` for real sessions.
4. Follow face practice in the assigned order, then run each block's condition instructions and trials. The countdown precedes each timed trial; the timer starts when the interface activates.
5. After each condition set, record the 1–7 ease rating. Allow the full two-minute break between blocks.
6. Use “Mark invalid” only for the listed system/researcher issues, not for slow, wrong, or timed-out trials. Submit the post-questionnaire, then confirm both downloaded CSVs before clearing browser data.

## Known limitations

Face landmark quality depends on camera hardware, distance, angle, occlusion, and lighting. Test camera permissions and tracking before collection. Offline availability depends on the browser successfully installing the service worker and caching the assets during an online visit. Local storage is not a secure archive or a backup.
