# Portrait 4 matless qualification checkpoint

The official `Untitled-1` design that produced the seven-rectangle capture was still open in Silhouette Studio. Page Setup showed US Letter, portrait orientation, manual feed and no cutting mat. Print Preview showed the upper-left square and the upper-right and bottom-left L marks. The bottom L was visibly farther from its paper edge than the square was from the top. The preview establishes the asymmetry, with insufficient precision to infer ink edges from screen pixels. The workspace view was restored after inspection. No printing or device motion was initiated.

## Registration geometry

The captured `TB123,4770,3683,118,118` describes the original test. The span operands correspond to 238.50 mm along feed and 184.15 mm across the carriage. The captured draw envelope `Z4771,3683` is 238.55 × 184.15 mm. The two 118 operands are each 5.90 mm in device units. Their physical reference is unresolved. `M` and `BE1`/`BE2` decode in feed, carriage order, consistent with the known 48.3616 × 69.4182 mm rectangle design and the screen placement. This supports the scaling and axes. The square's exact physical reference in the scan remains unverified.

Card Studio's current 15.9 mm symmetric profile has a 184.10 × 247.60 mm nominal registration span on Letter. Its 10 mm symmetric profile has a 195.90 × 259.40 mm span. In Card Studio both L marks are inset from their opposite edges by the same configured inset as the square. The present profiles provide digital proof geometry. In particular, the 10 mm edge reserve is provisional and has no verified roller-footprint measurements. Neither profile can use the captured `TB123` operands as a verified substitute for its own registration setup.

Measure four distances on the original Epson-printed seven-card sheet in portrait orientation. Report to the nearest 0.5 mm.

| ID | Start | End | Direction |
| --- | --- | --- | --- |
| A | Top edge of paper | Top edge of the black square | Down |
| B | Left edge of paper | Left edge of the black square | Right |
| C | Left edge of the black square | Centerline of the vertical stroke of the upper-right L | Right |
| D | Top edge of the black square | Centerline of the horizontal stroke of the bottom-left L | Down |

The original cut sheet is sufficient if the three marks are intact. These measurements pair the observed printed square and two spans with the capture and reveal material differences between the digital project and the paper. A second capture is warranted only if that comparison leaves the search reference or a later profile unresolved. Repeat captures are unnecessary for coordinate scaling.

## Single-card and eight-card geometry checks

A centered 63 × 88 mm contour with 2.5 mm corners at `(76.45, 95.70)` mm, measured from the nominal sheet's upper left, passed the existing offline check as one path and five bounded packets. The first specimen can use that location once the marks are established. No sheet was printed using a provisional registration profile for the new motion test.

The captured draw envelope covers 43,928.98 mm². Eight unrotated or rotated 63 × 88 mm rectangular trim footprints require 44,352 mm² before bleed and gaps. With 0.5 mm bleed and a 1 mm gap, the existing optimizer did produce eight real positions using the 10 mm inset and 10 mm arms, but those positions did not fit the captured native envelope. The 15.9 mm inset and 20 mm arms found six digital positions and its chosen six-position layout also failed the narrower feed envelope. This is a known mismatch between digital trial layouts and the only captured work envelope. Both the nominal geometry and the validated native bounds need to agree before any such layout is offered as a native candidate. No inference about the permanent maximum physical capacity follows from this capture.

## Measurement result and supervised specimen

The operator measured A = 15.0 mm, B = 15.5 mm, C = 184.5 mm and D = 238.5 mm on the original Epson-printed sheet, to the nearest 0.5 mm. The feed span matches the captured value and the carriage span is within 0.35 mm. The single-card **Supervised Pop Out specimen** in Calibration Center reproduces the measured 15.5 mm left and 15.0 mm top square edges, the captured 184.15 mm and 238.50 mm spans to the L stroke centerlines, 20 mm arms and 0.5 mm strokes. The square is nominally 5.5 mm based on the original preview. The registration search still uses the captured `118,118` pair on the matching asymmetric specimen. Using the captured search on that specimen avoids extrapolating its unknown reference to other layouts. The contour is centered on the Letter sheet inside the captured bounds and is generated from the same saved geometry as the PDF.

1. Close other applications using the cutter. With the Portrait 4 connected, powered on and unloaded, open **Settings → Cutter → Diagnostics**. Select **Check Pop Out USB connection** and confirm `Portrait 4 V1.05 · unloaded`. Select **Authorize supervised Pop Out tests**. This authorizes that interface for the current Card Studio session. It does not send motion.
2. In **Calibration Center**, prepare **Supervised Pop Out specimen**. Open the one-page low-ink PDF and print once on US Letter Koala glossy cardstock at Actual Size / 100%, using the saved Epson settings. Keep borderless expansion off. Check the printed mark locations and the 63 × 88 mm outline before loading.
3. Open that artifact's cutter test. Confirm printed. Set the right pinch roller to Letter, remove the blade for the scan, clear the paper travel area and load the specimen directly with its square upper left. Confirm loaded, then separately confirm **Supervised registration only**. Stop and inspect the cutter and sheet on any unexpected feed, scan failure or unreadable response.
4. Await the successful scan result and inspect the sheet before authorizing another operation. Fit the AutoBlade in slot 1 without disturbing the matched sheet. **Supervised single-card Pop Out cut** performs a fresh registration, verifies the AutoBlade is present and uses depth 5, force 20, speed 3, one pass, overcut off, and automatic cross cut off. The cutter may finish already queued movement if the host is stopped. Use the cutter's controls if motion must stop.
5. After final positioning stops, check whether the card stayed attached. Unload normally, release the card, measure width, height and trim alignment, and inspect straight edges, rounded corners and the cutting channel. Record feed, retention, through-cut and release separately. An interrupted or imperfect outcome requires inspection before starting a new physical attempt.

The Windows helper requires the exact single specimen contour and rejects other binary paths at the process boundary. It separates a firmware query, readiness, padded scan success, fresh readiness, AutoBlade identity, tool setup, drawing, observed motion and cleanup. It also separates read-only, scan-only and cut sessions. Bench outcomes have separate statuses and do not satisfy mat-based or matless production qualification. Eight-card production still needs a physically verified wider registration profile, then three independently printed, cut and measured full sheets and a partial-sheet check. Native matless duplex remains a separate qualification.
