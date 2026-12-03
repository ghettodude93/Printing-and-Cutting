# Portrait 4 setup and native bench validation

The Phase 3 wizard can enable a supervised local session and supports separately qualified Compact marks. See [the current installer and calibration workflow](print-cut-phase3.md).

Use a Windows 11 x64 Card Studio checkout with Node.js 22.13 or later, Python 3.11 x64 and the existing Epson and Silhouette Windows drivers. Close Silhouette Studio before opening the cutter's USB interface. The launcher starts Card Studio and its USB helper as needed. The helper has no separate user interface.

## Install or upgrade

1. Stop the current Card Studio instance from its notification-area icon. Back up its library and referenced artwork. Keep the existing installation and local CLI authentication paths so you can roll back.
2. Apply the Phase 2 commits in the existing checkout. Run PowerShell with the paths to the installed runtimes. The installer initializes the checkout-local Python environment, installs the pinned dependencies and builds the launcher and USB helper under `output/windows`.

   ```powershell
   ./deploy/windows/Install-Local.ps1 -Python 'C:\Path\To\Python311\python.exe' -Node 'C:\Program Files\nodejs\node.exe'
   ```

3. Double-click `output/windows/Card-Studio.exe`. Alternatively, extract the two supplied EXEs into the patched checkout and use an installed Node and a checkout-local Python environment. The local build records the checkout location in `Card-Studio.root.txt`. An existing `CARD_STUDIO_ROOT`, `CARD_STUDIO_LIBRARY`, `CARDFORGE_PYTHON` and `CARD_STUDIO_NODE` take precedence. Use the tray icon to open or stop the app.
4. For rollback, close the new app and launch the prior revision with the original root and library. Restore the library backup if you need the previous exact data state. Keep the newer library copy if you want its batch and calibration records.

Installer prerequisites are the user's installed runtimes, the existing licensed checkout assets and access to the Python dependencies. The downloadable ZIP contains the launcher, USB helper and checksum. Vendor drivers, renderer assets, user data and authentication are separate.

## Establish a non-motion baseline

1. Connect only the intended Portrait 4 by USB. Turn it on and load the correct 8.5 × 12-inch Portrait mat. Check Device Manager for VID `0B4D` and PID `113F` if the interface is missing. Close any application using the cutter.
2. In **Print & Export → Automated Print & Cut → Calibration and validation**, choose **Find Portrait 4 USB interfaces**. Select the device. **Check firmware and readiness** opens an exclusive handle, requests firmware and status, then closes it. Those two commands do not initialize or move the machine. The app records the returned firmware and the selected interface ID in the profile.
3. Choose **Find Windows print queues** and select the Epson. Use the same queue in the PDF print dialogue, where you can confirm quality, media, paper and scaling. Use Actual Size / 100%, no borderless expansion and one sheet at a time for the bench. Measure the 100 × 100 mm scale proof before proceeding.
4. To explicitly opt into physical bench motion, stop the launcher and start it from the same PowerShell session as the gate variable.

   ```powershell
   $env:CARD_STUDIO_PORTRAIT_BENCH = '1'
   Start-Process -FilePath ./output/windows/Card-Studio.exe -WindowStyle Hidden
   ```

   The tray icon and browser are the normal UI. Stop the app and unset `CARD_STUDIO_PORTRAIT_BENCH` to return to diagnostic-only hardware access. Configured public deployments cannot invoke the motion or probe routes.

## Qualify the cutter and exact layout

1. Start with plain paper. Choose Letter, the 15.9 mm inset, 20 mm mark arms and 0.5 mm strokes. Check the native profile box and start with **Custom Layout** and a capacity of one. Set one pass and verify a suitable manual blade and the settings you intend to test. Native firmware depth changes are disabled. Clear the entire mat travel area.
2. Export one sheet. Print at verified scale, load it with the square mark upper left on the portrait mat, then confirm printed and loaded in the queue. Remove the blade for the first **Native registration only** check. Acknowledgement must appear before the first trial. If the controller reports a failure or unexpected response, inspect the sheet and machine. Record the firmware and diagnostic; do not treat a timeout as a successful scan.
3. Refit the blade at an appropriate measured depth, verify mat alignment and apply **Native trial cut** with explicit confirmation. The app scans again immediately before cutting. When the controller reports motion and then idle, inspect the result. Confirm complete cutting and measure the largest absolute trim error, target ≤0.25 mm. Record the measured result in the queue. This one-card inspection qualifies that cutter interface and firmware for further native trials.
4. Move to the actual Koala SKU and record its measured thickness, print driver settings, dry time, mat, blade and chosen cut parameters. Make the first glossy trial without tape. Keep registration areas clean. Compare failed scans against the official cutter workflow as needed. A different material can change optical reliability and tool behavior.
5. Test six cards, then other compatible capacities, A4, or duplex where required. Native registered mode uses the same conservative marks with paper-specific spans. A4 is a separate physical trial. Test duplex with one sheet and the alignment proof first. Measure all five targets and adjust systematic reverse X/Y correction before running full sheets.
6. Measure at least three distinct full native trial sheets with the exact settings. Use **Record measured cut** for each result, then **Record physical validation** for the exact layout. Include partial-sheet checks and repeatability in the notes. Qualification is specific to the USB interface and firmware. Layout validation also depends on the printer/media, geometry, orientation, duplex and numeric native tool settings. Once validated, **Native Scan & Cut** becomes available. Use it on the printed, matched sheet with a new explicit local confirmation each time.

**Stop sending cutter commands** closes the host connection. The cutter can still execute queued motion. Use the manufacturer's physical controls if the machine must stop. A disconnect, cancellation, unexpected reply or ambiguous movement requires inspection. After inspection, retire the prior sheet before reopening the immutable original PDF for a reprint. The app never automatically replays work.
