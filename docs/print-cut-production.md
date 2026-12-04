# Card Studio production and calibration

## Install, upgrade or roll back

1. Close Card Studio from its Windows notification-area icon.
2. Open the versioned Card Studio Setup executable. Setup needs internet access on first installation to retrieve the checksum-pinned application source from the authorized fork. It installs its own Node.js, Python, printer helper and Portrait USB helper. Windows 11 x64 and the Epson and Silhouette drivers are the remaining hardware prerequisites.
3. If Setup finds your existing library, choose **Yes** to back it up and reuse it. If you moved a Phase 2 library, use the folder chooser when offered. Choose **No** for a separate library. Setup retains your original files, browser address and existing account configuration. Verify your library after opening the new app.
4. Launch **Card Studio** from Start. Opening it again brings the running app back. To roll back, stop Card Studio and launch **Previous Card Studio**. Setup places the backup under `%LOCALAPPDATA%\CardStudio\backups`. Preserve a copy of the updated library before restoring a backup.

The installer uses the authorized fork because redistribution terms for all upstream repository material remain unresolved. The private runtimes retain their applicable license files. Existing hardware drivers and optional Silhouette Studio remain separate from Card Studio.

## Configure once

1. Open **Settings**. Confirm the **ET-2900 Series (Network)** queue. If more than one compatible queue appears, select the one you intend to use. Open Windows Printing Preferences and set the intended media, Actual Size / 100%, borderless off and bidirectional off where available. Save the printer in Card Studio.
2. Under **Materials**, capture the current Windows driver settings while the matching material is selected. Repeat for plain paper if you want a separate driver preset. Card Studio keeps the preset with the material and driver. An Epson-specific quality or feed setting that the driver does not expose remains controlled in Windows Printing Preferences.
3. Plug the Portrait 4 into USB, select **Check cutter**, then **Authorize this cutter**. The check reads firmware and status. Card Studio remembers the exact device and firmware. A replacement cutter or firmware change requires a new check and authorization.
4. Verify the Koala glossy profile. Its starting configuration is US Letter, Portrait 8.5 × 12-inch mat, AutoBlade depth 5, force 20, speed 3, one pass and no overcut. The default card is 63 × 88 mm with a 2.5 mm radius, 0.5 mm bleed per edge and a 1 mm gap. Plain-paper calibration has separate grayscale settings and a suggested depth 2, force 10, speed 3 and one pass.
5. Use **General** to save your production material, layout, printing sides and preferred default mode. Standard Printing still works independently.

## Verify your hardware in this order

1. Open **Calibration Center** and select ordinary paper. Prepare **Printer scale**, print the test and measure the 100 × 100 mm square in both directions. The preview stays visible. Save the measured values. Check scale and placement before printing cardstock.
2. Load a bare mat, fit the correct AutoBlade and clear its travel area. Run **Adjust AutoBlade** at depth 2. When movement stops, read the indicator. Confirm the physical setting only if it shows 2. Stop if the cutter reports an unknown tool, missing movement or a mismatched indicator.
3. Prepare **Optical registration only**. Print the marks on ordinary paper and load the sheet with the black square at the upper left. Remove the blade per the registration-only bench instructions and run the scan. Save its result.
4. Prepare **Single-card cut** on ordinary paper. Print a new sheet. Open the cutter test, confirm the exact sheet, scan and make the single cut. Inspect all edges, measure the result and enter the trial error. This qualifies the device for subsequent multi-card trials.
5. Switch the calibration material to Koala. Check the depth 5 indicator with an empty mat before the first glossy cut. Then repeat the single-card test using depth 5, force 20, speed 3 and one pass. Record clean through-cut and dimensional error.
6. Use **Multiple-card cut** to test a Standard-marks layout first. Move to higher densities only after it succeeds. Print each new physical sheet and choose **Start separate sheet attempt**. Record each measured native cut. For duplex, use the alignment proof, save the correction in **Settings**, and repeat using the matching flip edge and material. The registered first side faces up on the mat.
7. Use **Qualify this layout** after at least three independently printed and measured full native sheets. Record the largest observed errors and notes. The target is at most 0.25 mm trim and alignment error where applicable. The app saves evidence for the exact setup.

A missing or uncertain response stops the cut sequence. Inspect the sheet and the machine before an explicit retry. Stopping host commands does not retract motion the cutter already accepted. Use the machine controls if you need to stop it.

## Print a deck

Choose **Automated Print & Cut**, review the material, sides and size, and choose **Start Print & Cut** for a qualified layout. A trial shows a trial label and limits preparation to three physical sheets. Six, seven, eight and nine are requests that use the shared layout search. An unavailable result keeps a clearly labelled alternative preview and requires your approval before preparing it.

Submit the current front from the production queue. A submitted job has reached Windows. Check the physical sheet before confirming it printed. For duplex, turn and reload the same sheet with the saved flip edge and submit its reverse. Once it is on the mat, choose **Scan & Cut** and confirm the exact sheet. Card Studio checks the loaded cutter and applies the saved blade and registration settings before sending the saved paths. Inspect the sheet before continuing.

PDFs remain available for inspection, download and manual printing. If the driver reports scaling, clipping or unsupported settings, correct the Windows preferences or use the PDF at Actual Size / 100%. Card Studio preserves the earlier export for an explicit reprint. No uncertain job is replayed automatically.
