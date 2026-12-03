# Card Studio Phase 3

See the [current production and calibration guide](print-cut-production.md) for Settings, the Calibration Center, native printing and AutoBlade.

## Install or upgrade on Windows

Double-click the **Card Studio Setup** executable published by the Windows build. Setup uses an internet connection on first install to fetch the exact source revision from the authorized fork. It verifies the archive against the build checksum. Node.js, Python, the pinned Python packages, the launcher and the USB helper are included in setup. Windows 11 x64 and the existing printer and cutter drivers remain prerequisites.

If setup finds the Phase 2 library or an earlier managed installation, choose whether to back it up and reuse it or start separately. Before upgrading, close Card Studio from its notification-area icon. Setup keeps the existing library at its absolute path, backs it up under `%LOCALAPPDATA%\CardStudio\backups` and installs the new application in a separate version directory. Existing browser profiles stay on the same local address. Setup does not copy credentials or change the printer or cutter drivers.

Use the **Card Studio** shortcut to open the app. Double-clicking a Phase 3 launcher again opens the active server using a same-user named pipe. Use the notification-area menu to stop Card Studio. To roll back, stop the new instance and launch **Previous Card Studio** from the Start Menu. Existing Phase 2 installs can also be opened from their original launcher. The backup contains the original database and artwork. Restore a backup only with Card Studio stopped and preserve the newer library if you need jobs or edits created since the upgrade.

The setup executable downloads repository files at install time because the upstream project has no top-level redistribution license. It embeds only the launcher, helper and permitted runtime components. Node and Python license files and the Python distribution notices are installed with the runtimes. The fork continues to supply its existing assets. No operating-system printer driver or vendor cutter application is bundled.

## Prepare and print your sheets

1. Open your deck or print tray and choose **Automated Print & Cut**. Standard Printing keeps its existing settings.
2. Pick a cards-per-sheet count and choose single-sided or double-sided printing. Automatic selects the largest physically validated layout for the active settings. Until qualification, it previews the highest trial layout the search finds.
3. Use the sheet preview to check the paper, card orientation, trim and page side. Choose **Enlarge** or adjust zoom as needed. Bleed, cut lines, registration zones and artwork are optional overlays. An unavailable count shows the best alternate preview with preparation disabled. Click its **Use … cards** button to confirm the change.
4. Choose **Prepare print sheets** for a validated layout or **Prepare trial sheets** to print up to the first three physical sheets for measurement. Double-sided trials keep front and back pairs together. In the batch, open the pages through **Print front** and **Print back** and print at Actual Size / 100%.
5. Load the matching sheet with the square registration mark at the upper left of the mat. Use **Scan & Cut** for the qualified layout. Inspect the result before moving on. The queue retains reprint, skip and diagnostic controls.

### First-time calibration

Open **Set up printer and cutter** and follow the five steps. Check the Epson driver and print a scale page. Probe the Portrait 4 without movement. Verify your paper, let ink dry, confirm the mat direction and run a one-card trial with the Standard marks. Read the prompts before authorizing any physical motion. Enable supervised trials in the wizard for the current session, then test the exact layout and cardstock. Record at least three successful full sheets and include the measured trim and alignment errors. For double-sided work, print and check the alignment proof before qualification. Save the production profile after recording results.

The default material profile is Koala double-sided glossy inkjet cardstock. A profile name alone does not confer validation. Changing the cutter firmware, card size, material, printer settings, mark geometry or positioning can require a new trial. Controls for those changes, measured offsets, manual cuts and other diagnostics are under **Advanced Settings — Optional**. Use the stock data on the packaging when recording the exact material.

If the controller cannot confirm movement, or an operation is interrupted, inspect the sheet and the cutter before reprinting or trying again. Stopping host commands does not retract queued cutter motion. Use the manufacturer's cutter controls to stop motion when necessary. No software can guarantee tape-free glossy registration without a physical trial on the intended machine.

## Layout and native geometry evidence

The optimizer tries aligned grids, two-axis shelves, deterministic expanded anchors and a bounded corner-placement frontier. Each candidate must satisfy the existing printable area, trim frame, mark exclusion zones, bleed and separation rules. Duplex checks the mirrored back against the printable area. These are search results, not mathematical upper bounds or hardware measurements.

| Trim preset and paper | Largest Standard-marks layout found | Largest Compact-marks layout found |
| --- | ---: | ---: |
| Authentic 63 × 88 mm, Letter | 6 | 8 |
| Authentic 63 × 88 mm, A4 | 6 | 7 |
| Traditional 63.5 × 88.9 mm, Letter | 6 | 7 |
| Traditional 63.5 × 88.9 mm, A4 | 5 | 7 |

The trials use 0.5 mm bleed, a 1 mm empty gap and the default printer margins. Nine remains an available request and can fit appropriate custom sizes. Search failure at the original sizes leaves the trim and safety margins intact. The planner records exact saved placements for future matches and can still identify the Phase 2 placement signatures.

The USB helper accepts the existing 15.9 mm / 20 mm Standard profile and a constrained 10 mm / 10 mm Compact profile. Type 2 geometry uses the documented registration length and thickness commands, paper-dependent spans and the existing Portrait-specific approach offset. A verified one-card Standard qualification is required before issuing a Compact trial. A Compact production batch additionally requires physical validation for its exact recorded geometry, printer, cutter, media and settings. [Inkscape Silhouette source](https://github.com/fablabnbg/inkscape-silhouette/blob/d3c97e42c965e06e56f3e8844c4c6d8d7c179208/silhouette/Graphtec.py) · [Sangala Studio source](https://github.com/maketolearn/SangalaStudio/blob/aa9c63784102b283b8f8214ed2521ef9de1ec9ee/DieCutter.cs)

Windows printer selection records the intended queue and exposes its settings through the existing PDF print path. Direct driver submission remains unverified for Epson media selection, scaling and color fidelity. The app uses original PDFs rather than rasterizing the marks or overriding the selected print settings.

## Build and verification

The Windows Actions workflow builds setup from the published branch SHA. Its isolated smoke test installs to a clean directory, launches with a Windows-only PATH, upgrades a disposable library, compares the backed-up SQLite file and retained asset, exercises second-instance activation and starts the previous installation again. The package uses Python 3.11.9 to retain the existing Pillow 9.5 renderer. Node.js uses a private Windows x64 runtime. Builds publish SHA-256 checksums.

Physical card dimensions, optical registration, glossy stock and cut quality still require the bench tests described above. The protocol fixture tests exercise command construction, qualification and recovery without moving a cutter.
