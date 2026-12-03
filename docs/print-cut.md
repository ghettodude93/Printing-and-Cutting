# Card Studio Print & Cut

For the Phase 3 installer, simplified workflow and guided setup, see [Card Studio Phase 3](print-cut-phase3.md).

Find **Production mode** in **Print & Export → Print PDF** from a deck, selection, historical card version, or Print Studio tray. **Standard Printing** is the fresh-installation default. The browser can remember the mode and multiple named calibration presets. The Card Studio library stores validation records, print exports and production batches.

This build exports registration test sheets and matching paths, tracks physical sheets, and runs a Windows USBPRINT transport for the Portrait 4. Native motion is disabled by default. Follow the [native hardware bench guide](print-cut-native.md) to qualify a cutter and stock before native production. Printing uses the existing PDF and Windows driver dialogs.

## Prepare and print sheets

1. Select Letter or A4, a Magic size preset (63 × 88 mm, 2.5 mm radius or 63.5 × 88.9 mm, 3 mm radius), or custom trim dimensions. Set radius to zero for square corners. Gap measures empty space between **bleed edges**. With 0.5 mm bleed per edge and a 1 mm gap, the straight trim edges are 2 mm apart. The renderer fits art proportionally and extends edge pixels for bleed.
2. Choose Automatic, 6, 7, 8, 9, or Custom Layout. Without a compatible physical validation record, Automatic chooses a conservative geometric trial of up to six cards. A requested capacity that cannot fit reports the capacities the search found. Custom Layout supports entering an exact X, Y and rotation (0 or 90 degrees) for each occupied slot in page coordinates. The last sheet contains only the remaining cards.
3. Inspect the selected PDF page in the preview. On the first/cutting side, black marks will print and the shaded keep-outs and dashed trim outlines are guides. For Backs Only, the first side carries the selected back art. Paired front/back output has one cut plan per physical sheet.
4. Select a combined PDF or individual page PDFs with a ZIP. An unvalidated layout can export up to three physical trial sheets at a time. Select both PDF pages of each duplex sheet, such as pages 1–6 for the first three sheets. A batch with an incomplete pair cannot be confirmed as printed.
5. Print at **Actual Size / 100%** through the Epson driver. Use the correct paper size and measured media and quality settings. Disable Fit to page and borderless expansion. Confirm a one-sheet manual duplex feed test before using coated cardstock.
6. Open **Saved production batches**. Match the batch ID, sheet number and both PDF pages if applicable. A landscape PDF is loaded as portrait on the mat with the square mark upper left. Confirm that the correct sheet was printed and loaded. **Simulate Scan & Cut** changes only the simulation status. After an external physical cut, inspect the result before recording completion. Mark an uncertain sheet for inspection. **Reprint original PDF** uses the saved positions. Retire the previous physical copy before confirming the replacement sheet.

The diagnostic SVG contains aligned trim paths on a full-size page. Silhouette Studio requires Designer Edition or higher to import SVG. For a fallback trial, create a fresh job in the official software and check the size and absolute position of the imported geometry. Create matching registration marks within its supported UI and reprint that matched design. Importing the SVG does not establish interoperability with a sheet already printed by Card Studio. [Silhouette Studio Designer Edition](https://www.silhouetteamerica.com/catalog/product/view/id/337541/)

## Physical acceptance

1. Record the exact Epson queue and driver, paper type, quality and mat. Record the Portrait 4 identity, firmware, tool and blade. Confirm the exact Koala SKU and check manufacturer media guidance. Estimate thickness by measuring a stack and dividing by the sheet count. Test one sheet before committing a batch. Epson documents feed issues with some papers in manual duplex. [Epson ET-2900 series user guide](https://download4.epson.biz/sec_pubs/l5390_series/useg/en/index.htm)
2. Add the **100 × 100 mm printer scale proof** and select its page alone. Measure both axes and edge distances at 100%. Correct driver scaling, paper size or feed skew first. Enter measured printable margins in Card Studio.
3. With the official cutter software, verify optical registration on plain paper, then on dry glossy stock without tape. Use the documented mat loading direction, keep the mark areas clean and use the manufacturer's controls to stop on failure. Compare the optical results with the PDF trial. [Portrait 4 and registration scanning](https://www.silhouetteamerica.com/silhouette-portrait-4-white-starter-bundle-designer-edition-4v7)
4. Use small controlled test cuts to measure through-cut settings while protecting the mat. Record blade depth, force, speed and passes. Measure multiple genuine Magic cards, compare cut dimensions, corner radius and sleeve fit, and choose the preset that matches the physical goal.
5. Add the dedicated **front and back duplex alignment proof**. Select its two PDF pages. Hand-feed one sheet, recording the feed direction and flip edge. Compare all five target positions through the sheet after printing both sides. Measure residual X/Y shifts and repeat. Save bounded reverse-side offsets for systematic shift. Correct skew and inconsistent feed at the printer before trying to compensate digitally.
6. Test several candidate capacities in order of increasing density. Include edge slots and a partial page. Require at least three consecutive physical trial sheets with reliable registration, complete cuts, and largest trim and alignment errors within 0.25 mm before recording validation. A successful scan is only one step. Keep the measurements and conditions, and repeat the trial if settings, media, mat or firmware change.
7. Use **Record physical validation** on the exact previewed layout to store the operator's attestation. Automatic considers matching records, including custom arrangements. The currently displayed certification refers to the exact saved configuration. A reprint of an old job uses that job's geometry.

The conservative 15.9 mm inset with 20 mm arms yielded six positions on both paper sizes in the software. The 10 mm inset and 10 mm arms produced eight on Letter and seven on A4 with the authentic-size preset, 0.5 mm bleed and 1 mm empty gap. These are digital results based on trial keep-outs. Nine with the Magic presets and repeatable tape-free glossy registration remain unverified.

## Install, upgrade and roll back on Windows

Use 64-bit Windows 11, Node.js 22.13+ (24 recommended), Python 3.11 and .NET Framework 4.x. From a checkout of this revision, install the repository requirements and build the launcher. Runtimes and vendor drivers are separate installs.

```powershell
python -m venv .venv
& ./.venv/Scripts/python.exe -m pip install -r requirements.txt
& ./deploy/windows/Build-Launcher.ps1
Copy-Item ./output/windows/Card-Studio.exe ./Card-Studio.exe
```

If you already have the launcher artifact, place it in the updated checkout instead of compiling it. Double-click **Card-Studio.exe**. It starts the loopback server and opens the default browser. Use its Windows notification-area icon to reopen or stop Card Studio. It uses the existing port 4317 unless you set `PORT`. The same browser address preserves preferences. The launcher accepts `CARD_STUDIO_ROOT`, `CARD_STUDIO_NODE`, `CARDFORGE_PYTHON` and `CARD_STUDIO_LIBRARY` for an existing installation. A second launcher instance using the same library is refused.

Find the real library path from the old app's startup message, `CARD_STUDIO_LIBRARY`, or the checkout's `library` default. Stop Studio and back up that directory and any referenced external asset directories. First test on a disposable copy and compare deck and version counts with the prior app. The DB stores absolute asset paths, so preserving the original paths avoids a relocation migration. Keep the previous app revision and backup. To roll back, stop the new launcher and start the previous version at those paths. For a complete point-in-time rollback, restore the stopped app's library backup. Keep a separate copy of production records and files created after the backup if needed.

The existing Codex and Grok CLI sign-ins still resolve through their existing local configuration. Print, calibration and simulation do not request AI work. Existing Linux/WSL requirements for generation sandboxing and separate vendor MSE setup remain applicable. See [Card Studio documentation](card-studio.md) and [MSE template setup](mse-templates.md).
