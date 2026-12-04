# Print & Cut production release

## Checkpoint

- Baseline: `e839f0c` plus the preserved 2.5 mm artwork update and staged guided workflow. The 27 targeted Windows tests passed before the production changes. Original portable launchers and the real library remain in place.
- The production screen reuses the print tray and the deck's Print & Export menu. A job keeps its original cards, artwork, Letter PDFs, geometry and printer association. A multi-sheet PDF includes a short job ID and sheet number in waste below the layout.
- Cut sends one user-authorized operation. The existing session verifies Portrait 4 V1.05, registration and AutoBlade before using the original speed-3 reverse contours. Partial sheets use only occupied original slots. Interrupted cuts require inspection.
- Windows reports the user's Epson queue defaults as Plain and Standard. The existing manual glossy preset must be captured for Card Studio before silent printing. The Epson per-job preferences dialog returns the chosen preset without writing Windows preferences. Use the printable PDF if this setup cannot be verified.
- Windows checks include the original 27 tests, every partial shape in the rebuilt USB guard, nine Python print tests and an Edge workflow with simulated devices. A repeat render of the seven reference cards matched all 2,550 × 3,300 pixels from the saved `ea068463` PDF at 300 DPI. The complete historical speed-3 command stream and the 3,503 drawing bytes matched the existing digests.

## Verify and package

Run `deploy/windows/Build-Portable.ps1` from a committed checkout. Set `-RuntimeDirectory` to a verified bundle's `runtime` folder and `-OutputDirectory` to a new folder. Launch the resulting `Card-Studio.exe` beside the bundled runtime and application files. Quit any older copy using the same library before starting the new one. For a local upgrade, set `Card-Studio.library.txt` beside the launcher to the full path of the existing library. Keep the prior package in case you need to roll back.

The full-page preview is drawn from the exact saved PDF through the Windows renderer in validate-only mode. If the preview is unavailable, open its PDF. For direct printing, the Epson job must expose non-borderless printable bounds and 100% scaling, and the current driver must accept the captured preferences. The preset is stored in Card Studio. It does not change the system queue defaults. On this PC, select the existing glossy preset if Card Studio prompts once.

## Physical acceptance

1. Select seven cards. Choose **Print & Cut**, review the sheet and click **Print**. After it prints, load the matching sheet face up with the square at upper left and the right roller at Letter. Keep Silhouette Studio closed. Click **Cut**, unload when idle, and check retention, alignment, corners and white slivers.
2. Repeat with ten cards. Match the two printed footers to the on-screen queue. Inspect the seven-card first sheet and three-card final sheet, including empty slots.
3. Quit and reopen Card Studio. Reopen a saved job and verify the Epson and production settings persist. After smaller tests pass, try a 100-card deck across fifteen sheets.
