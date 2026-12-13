# Fourth native trial failure and historical repeat

## Recorded failure

The operator reported the first visible misalignment around the end of card 4, apparent completion of card 1, and sheet collapse around card 2. After clearing the sheet, the operator inspected the rollers, carriage, belt and cutting channel and found no visible damage or obstruction. The AutoBlade looked clean and undamaged when opened and was reassembled afterward.

Card Studio recorded the registration-only scan finishing at 16:29:59 MST on December 3, 2026. The separately authorized cut re-registered successfully. At 16:31:48 it entered its cutting stage. At 16:33:34, approximately 106 seconds later, the USB helper reported an unrecognized supervised Pop Out cutter response. The application marked the sheet **inspection required** and stopped sending commands. The helper's message comes from its framed-response parser. The saved log contains neither the offending bytes nor a per-write USB trace. It cannot establish exactly what the response meant, when the paper first moved, or whether final positioning ran. It did not report a normal motion-to-ready completion. Both bench process logs, the helper binaries and the original queue databases are preserved locally. The recovered event timeline is exported separately for analysis.

The Card Studio server and USB helper run independently of the Codex conversation. The server recorded the exception rather than a host cancellation or restart. Once a job is accepted, the cutter can continue already-buffered commands even if the conversation or host stops. The Cut screen's stop action stops host transmission. For an immediate physical abort, briefly tap the Portrait 4's **Power** button. Stay within reach of it for any supervised cut. If the sheet is already trapped or buckled, wait for motion to stop, switch the cutter off and use the manufacturer’s stuck-material procedure. [Silhouette emergency stop](https://silhouetteamerica.freshdesk.com/support/solutions/articles/35000275236-pausing-or-aborting-troubleshooting) · [Silhouette stuck-material procedure](https://silhouetteamerica.freshdesk.com/support/solutions/articles/35000274700-loading-unloading-troubleshooting)

## Matched evidence and changes

| Item | Last mechanically successful native trial | Fourth native trial |
| --- | --- | --- |
| Source and runtime | `732e87f`, original server start recorded at 12:46:59 MST, 23 seconds after the commit. Observed executable was the bundled Node 24.23.0. | Speed-2 working tree subsequently committed as `9fa7802`. The server used system Node 26.14.0. |
| USB helper SHA-256 | `2ce3590aa02232ecac43126f3831949c31498a898cbda9d5bcfe0543dba0a5bb` | `b1a28c9707ad52d4760acfccd26afea50b5a64f75c8343cd5b41d61f37492e8a` |
| Device | Same saved device identity, Portrait 4 V1.05 | Same |
| Speed and order | `!3` twice. 7 → 6 → 5 → 4 → 3 → 2 → 1. | `!2` twice. 7 → 6 → 5 → 4 → 1 → 2 → 3. |
| Force, depth, passes, acceleration | `FX20`, `TF5,1`, one clockwise contour per card, `TJ0` then `TJ3` | Same |
| Registration and boundaries | `TB51,200`, `TB123,4888,3918,118,118`, `Z4888,3918`, no added compensation. | Same |
| Draw data | 3,503 bytes, SHA-256 `fe1189139acc5f9059049d6f559a9cf0051ca4f177c94e6cbdc1baf418dbf96c`. | Same per-card bytes, reordered. 3,503 bytes, SHA-256 `99ff4b3318f13a247003955767198f003f2ff09524447e0e150b1507272271a2`. |
| Geometry and PDF | 63 × 88 mm, 2.5 mm radius, 0.5 mm bleed, 1 mm artwork gap, 13 retaining intervals of about 2 mm on each card. Original physical proof SHA-256 `182e4c2cd77ad5e6595d46665cd5febcb962318aaff39776dc8b99303840ee84`. | Same trim, marks, retaining intervals, contour entry points and circular direction. Regenerated PDF had identical page drawing commands and a matching 600 dpi render. |
| Outcome | Controller motion then ready after approximately 119 seconds in the cut stage. Seven of seven cards retained, no flap. Earlier two native trials also retained seven cards each. | Unknown controller response and observed material collapse. |

The last successful sheet preceded the official Silhouette Studio jam. The [official trace review](print-cut-official-seven-card-comparison.md) found startup reads `FA` and `TB71`, no permanent calibration writes `FB` or `TB72`, and the normal cleanup sequence. The native speed-2 run issued its own registration and explicit tool and speed setup. There is no evidence that switching applications changed persistent calibration. Unlogged controller state or settings outside those observed remain unknown. The new repeat starts from a normal power cycle, with the recovered hardware configuration and cleared feed path. The AutoBlade reassembly happened after the failed run, so it is a physical variable for this repeat. Sheet variation, grip, loading and blade seating were not measured continuously.

Both programs were replayed offline to reconstruct complete defined commands and the tool setup order. The observed native speed-2 drawing through multiple cards implies that the helper passed the strict setup and emitted drawing commands. This does not prove every wire byte or final response. Both helpers accepted only their approved test draw in their respective modes. Their existing byte, scan and readiness checks were preserved. For the historical profile, the simulated complete deterministic command stream SHA-256, excluding the short readiness and tool queries, is `bd6fbe929415636563534eec9c926d1a2b65fb59babe44101b0ba4fa63db2ab1`. A live digest including polling will depend on controller timing. The historical draw SHA-256 matches the prior stored native draw bytes exactly.

The first four contour blocks and moves **through the end of card 4** are identical in both native configurations. The inter-card route first differs on departure from card 4. That makes the changed top-row order alone a poor explanation for any displacement that was already visible before leaving card 4. Speed, media movement, controller behaviour and hardware condition remain candidates. A later effect from the different top-row approach is still possible. The repeat tests mechanical reproducibility. It cannot qualify the 0.25 mm registration target on its own.

## Controlled repeat

Keep the current development branch and failed trial evidence. Run the detached historical source with the original hashed helper and the original bundled Node binary against an isolated copy of the historical bench library. Reuse the exact historical exported PDF page. Prepare a fresh reverse-order attempt requiring the same device, loading confirmation, successful registration-only operation and separate cut authorization as before. At the first unexpected sheet lift, buckle or shift, tap **Power** promptly and report the last card or motion seen. If it finishes, check whether all seven cards stayed attached, unload once idle and scan the intact sheet before releasing cards. Record retention and feed behaviour separately from alignment. Keep this repeat supervised.

### Observed repeat result

The restored speed-3 reverse-order build registered successfully and returned to ready about 124 seconds after entering the cut stage on December 3, 2026. The operator reported all seven cards intact and visible cut-to-print discrepancies similar to the earlier trial. The repeat reproduced mechanical retention. No quantitative displacement measurement or new alignment qualification follows from this observation. The queue remains at physical inspection.

## Deferred alternatives

- **Artwork bleed.** Local deterministic black-border extension, edge-pixel extension, mirroring or optional artwork enlargement could hide small print-to-cut residuals while keeping trim at 63 × 88 mm. Bound the extension by each card’s available waste and registration exclusions. Where two bleed regions compete, divide the waste deterministically and use a shared fill only when the artwork edges are compatible. Bleed cannot correct physical dimensions or prevent a jam.
- **Cardstock traction.** Trial comparable matte or single-sided glossy stock keeping thickness and finish requirements in view, with one change at a time and fresh material qualification.
- **Retention.** Compare longer or differently positioned intervals only if the exact configuration fails to reproduce reliable retention. Check the whole sheet, rounded edges and ease of release.
- **Six-card layout.** Extra spacing can leave a wider intact waste frame and permit more bleed. Preserve card size.
- **Mat-based comparison.** A separate supported mat profile could isolate unstable unsupported media feed and offer an interim production option. Use its own registration and clearance checks.

This checkpoint documents the experiment. No motion, calibration, retention or production changes are introduced by this report.
