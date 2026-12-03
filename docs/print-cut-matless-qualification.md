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

The next checkpoint is the measurement comparison. The code remains at the read-only pipe gate. The supervised single-card cut will need its own consent, separate from qualification for production batches.
