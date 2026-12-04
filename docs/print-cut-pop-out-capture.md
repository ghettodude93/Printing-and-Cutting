# Portrait 4 Pop Out Cut capture

## Physical outcome

On December 2, 2026, Silhouette Studio 5.0.556.001 completed a USB-connected registered seven-card Pop Out Cut on a Portrait 4 running firmware V1.05. The operator confirmed successful registration and clean cuts on all seven cards. The top-left card in portrait orientation with the black square upper left detached during a rapid sheet movement and fell behind the cutter. The other six stayed attached. The loose card caused no jam or interruption. The detachment time was not recorded.

The test used US Letter Koala double-sided glossy cardstock, no cutting mat, Pop Out Cut, AutoBlade depth 5, force 20, speed 3, one pass, overcut off, and automatic cross cut off. Those settings remain the production defaults. The physical outcome establishes successful registered cutting with imperfect retention on that sheet. The operator later confirmed that the design rectangles were 1.904 × 2.733 inches (48.3616 × 69.4182 mm). Their physical cut dimensions were not measured.

## Captured phases

The temporary, process-scoped Frida trace observed the Portrait 4 (`0B4D:113F`) with `WriteFile` on `PIPE00` and `ReadFile` on `PIPE01`. Its interface paths used the USB device-interface GUID `a5dcbf10-6530-11d2-901f-00c04fb951ed`. Frida took write snapshots at submission and used the `GetOverlappedResult` transfer counts to record completed I/O. The recorder stopped after unloading. One idle read remained pending at detachment. There were 689 completed outbound and 646 completed inbound payloads, totaling 6,688 bytes. The raw byte ranges, endpoint association and transfer completions all verified.

| Phase | Observed evidence |
| --- | --- |
| Connection and loading | The streams include `FG`, `TI`, and status queries. Firmware returned `Portrait 4 V1.05` with four trailing spaces and ETX. `ESC 05` replies moved from `2` to `0` when the operator loaded the sheet. |
| Matless setup | `TG0`, `FN0`, `TB50,0`, `TR0,1`. `TG0` matches the upstream no-mat setting. The exact behavior of `TR0,1` remains unverified. |
| Registration | `TB99`, `TB52,2`, `TB51,400`, `TB53,10`, `TB55,1`, `APS`, `TB123,4770,3683,118,118`, followed by another `TB99`. The next 16 seconds included status polling and a separate registration success reply containing four spaces, `0`, and ETX. Status polling separately returned `0` without spaces. |
| Bounds and tool | After the scan, Studio sent `\0,0`, `Z4771,3683`, `FX20,TJ0`, `!3`, `FC0`, `FE0,0`, `FF1,0,0`, `FF1,1,0`, `FX20,TJ3`, `!3`, `FC18`, and `TF5,1`. The depth command is recorded. The trace contains no measured blade-depth readback. The `FX20,TJ0` and `FX20,TJ3` combinations each appeared as one ETX-delimited record. |
| Cut | Seven absolute `M` starts, each followed by relative `BE1`/`BE2` draw data and alternating `ZF127,1`/`ZF95,1`. The draw stream took about 6 seconds to submit. The first draw data to the subsequent idle reply was about 91 seconds. |
| Finish and unload | Motion status returned to idle before `TB0`, `L0`, then `\0,0`, `M0,0`, `TR0,0`, `FN0`, `TB50,0`. The cutter briefly reported motion again. It subsequently returned idle, then `2` after the manual unload. The operator verified the physical result. |

The recorded registration operands and cut bounds describe this sheet. At the existing 0.05 mm unit conversion, the first two `TB123` operands correspond to a 238.50 mm × 184.15 mm span. The repeated `118` operands each correspond to 5.90 mm. The meaning of `APS` and the exact reference for those offsets have not been isolated. Card Studio's Letter proof uses a symmetric mark layout with a distinct registration profile. Copying these four operands into that profile could put the search window in the wrong place. The capture establishes the order of registration and cutting. It does not establish a host-side rotation or scale correction.

## Retaining connections

The [Inkscape-Silhouette drawing command documentation](https://github.com/fablabnbg/inkscape-silhouette/blob/main/Commands.md) and [its original coordinate-decoding implementation](https://github.com/fablabnbg/inkscape-silhouette/blob/main/silhouette/beutil.py) describe the packed relative draw format. Applying that format to this trace reconstructs seven rounded outlines. Placing the relative feed byte/field first makes the decoded paths line up with the absolute `M` starts and stay inside the observed work envelope. The decoded extents are approximately 48.4 mm across the carriage and 69.5 mm along the feed at 20 units/mm. The confirmed design dimensions support the axis mapping and scale. The production preset remains 63 × 88 mm with 2.5 mm corners and has its own retention qualification.

Every outline alternates between two `ZF` states while continuing to draw. `ZF95,1` covers exactly ten short intervals per card, 70 in total. The intervals range from 39.04 to 40.91 units and center on 40 units, about 2 mm. The regular `ZF127,1` runs are about 400 units or 20 mm, with a shorter final section that finishes the perimeter. For example, `ZF95,1` precedes the `BE1` byte pair `b8 90` on a straight segment. The next `ZF127,1` precedes the `BE2` bytes `7c 21 90` on the same straight segment. Those decode to consecutive 40-unit and 400-unit feed movements. There is no intervening `M` reposition move for the short section.

This is direct evidence that Studio places the retaining intervals along the cut path by changing the `ZF` state before continuing relative drawing. The short `ZF95,1` intervals are the likely retaining sections. The trace alone cannot distinguish reduced pressure from reduced blade travel or establish the physical units of `95` and `127`.

## Detached top-left card

The top-left card was the first outline queued. Studio sent its start `M93,585` in event 1246 under `ZF127,1`. The relative outline data continued through event 1254, ending at decoded coordinate `(95,579)`. Its ten `ZF95,1` intervals were all exactly 40 units, or about 2 mm. It had three on each vertical edge and two on each horizontal edge. The decoded path includes all ten expected intervals.

| Edge of the top-left card | `ZF95,1` intervals in portrait coordinates, relative to the decoded origin | Capture events |
| --- | --- | --- |
| Left | At x = 24.05 mm, y = 21.65–23.65, 43.65–45.65 and 65.65–67.65 mm | 1246, 1248 |
| Bottom | At y = 74.15 mm, x = 39.70–41.70 and 61.70–63.70 mm | 1250 |
| Right | At x = 72.45 mm, y = 58.75–60.75, 36.75–38.75 and 14.75–16.75 mm | 1250, 1252 |
| Top | At y = 4.75 mm, x = 58.30–60.30 and 36.30–38.30 mm | 1254 |

The next absolute move, `M193,1944` at event 1256, targeted the top-right card. From the decoded end of outline 1, its nominal displacement was 4.90 mm along the feed and 68.25 mm across the carriage. The larger between-card feed moves came later.

| Queued move | Event | Nominal feed displacement from the preceding outline |
| --- | --- | ---: |
| Top-left → top-right | 1256 | +4.90 mm |
| Top-right → middle-center | 1266 | +71.80 mm |
| Middle-center → middle-right | 1276 | +5.00 mm |
| Middle-right → middle-left | 1286 | −0.25 mm |
| Middle-left → bottom-left | 1296 | +74.65 mm |
| Bottom-left → bottom-right | 1304 | +4.60 mm |
| End-of-job `M0,0` | 2008 | Separate cleanup move. |

These distances are inferred from the commanded coordinates. The cutter also fed and reversed during the outlines. All seven outlines were queued before motion polling returned busy. USB completion records when Windows accepted a transfer, so the time of any physical move cannot be inferred from that write timestamp. The final `M0,0` followed the first idle result and was followed by another busy-to-idle cycle. Without the time of the detachment, the capture cannot tie the drop to an individual move or say why those intervals failed to retain the card. Keep the current settings during any comparison.

## Card Studio implications

Card Studio's existing native engine uses USBPRINT, `TG11`, mat-specific registration offsets and plain ASCII `M`/`D` paths. Its helper accepts only allowlisted ASCII writes. This capture shows a different official endpoint path, matless setup, separate asynchronous registration and readiness responses, packed relative drawing, and in-path `ZF` changes. It also shows why the existing 30-second movement timeout and per-path ready waits cannot simply be reused for the recorded workflow.

The [offline capture reader](../deploy/windows/Read-PortraitFridaCapture.py) checks raw payloads against their completed transfers and reconstructs the seven paths and retaining intervals. The [test fixture](../tests/fixtures/portrait4-popout-frida.json) omits the device instance identifier and unrelated idle traffic. It contains retained job bytes for offline tests. The original trace remains local. Its raw payload SHA-256 is `63bfd7568d1f8df1e45df44ec70fb7b9f7dba3d938791e116df8e9f2e3b8207b`. The JSONL index SHA-256 is `10714aa78adb87ef058794f7771de94bd88d70443a9687fa56adb6ae180b5e32`. The reader implements the observed coordinate format independently. It includes no third-party driver code and never opens the cutter.

## Implemented bench controls

**Settings → Cutter → Diagnostics → Check Pop Out USB connection** uses the captured pipe pair and accepts only `FG` and the `ESC 05` readiness query. It has been exercised against the physical Portrait 4 on Windows and returned V1.05 and `unloaded`. The probe cannot authorize the cutter or send motion through the pipe helper. The existing USBPRINT transport remains the path used for native mat jobs. [Windows USB device interface documentation](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/guid-devinterface-usb-device)

**Automated Print & Cut → sheet diagnostics → Check Pop Out paths** validates an immutable matless proof's occupied paths in nominal print-relative coordinates and encodes the contours with the observed alternating draw states. It uses the saved geometry, includes only actual cards on partial sheets, and checks the captured work envelope. It sends no USB commands. A pass establishes digital path validity only.

The protocol implementation for the captured profile handles padded registration separately from bare readiness, requires registration before cutting, sends bounded binary packets, and waits for observed motion to return to idle before cleanup. Automated tests drive that implementation with captured records and synthetic fault cases. The Windows pipe helper still refuses all registration and cutting writes.

The next useful comparison is to measure the registration positions on the original official layout and Card Studio's printed specimen. If the relation between those measured positions and `TB123` remains ambiguous, capture one registered Letter specimen with one known 63 × 88 mm outline and 2.5 mm corners at the same settings. No repeat capture is needed to verify the dimensions of the previous shapes. Separately, retention at production density requires repeat sheets and explicit recording of any card that detaches before unloading. The seven-card capture documents imperfect retention on that sheet.
