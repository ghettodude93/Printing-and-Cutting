# Print & Cut production release

## Checkpoint

- Baseline: `e839f0c` plus the preserved 2.5 mm artwork update and staged guided workflow. The 27 targeted Windows tests passed before the production changes. Original portable launchers and the real library remain in place.
- The production screen reuses the print tray and the deck's Print & Export menu. A job keeps its original cards, artwork, Letter PDFs, geometry and printer association. A multi-sheet PDF includes a short job ID and sheet number in waste below the layout.
- Cut sends one user-authorized operation. The existing session verifies Portrait 4 V1.05, registration and AutoBlade before using the original speed-3 reverse contours. Partial sheets use only occupied original slots. Interrupted cuts require inspection.
- Windows reports the user's Epson queue defaults as Plain and Standard. The existing manual glossy preset must be captured for Card Studio before silent printing. The Epson per-job preferences dialog returns the chosen preset without writing Windows preferences. Use the printable PDF if this setup cannot be verified.
- At the first implementation checkpoint, 28 targeted tests passed, including the rebuilt Windows guard for all seven occupancies, and nine Python print tests passed. Browser and packaging work continued after that checkpoint. These are software checks with synthetic hardware.

## Verify and package

Use the existing portable build scripts from a committed checkout with a verified Windows runtime. To resume work mid-run, inspect `git status`, read the latest verification logs, run the targeted production and Edge browser suites, then package and smoke-test. No physical work is required for these steps.

## Physical acceptance

1. Select seven cards. Choose **Print & Cut**, review the sheet and click **Print**. After it prints, load the matching sheet face up with the square at upper left and the right roller at Letter. Keep Silhouette Studio closed. Click **Cut**, unload when idle, and check retention, alignment, corners and white slivers.
2. Repeat with ten cards. Match the two printed footers to the on-screen queue. Inspect the seven-card first sheet and three-card final sheet, including empty slots.
3. Quit and reopen Card Studio. Reopen a saved job and verify the Epson and production settings persist. After smaller tests pass, try a 100-card deck across fifteen sheets.
