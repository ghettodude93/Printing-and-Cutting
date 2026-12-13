# Print & Cut engineering review

This is the Phase 1 baseline and evidence. See [Phase 2 native hardware engineering and acceptance](print-cut-phase2-review.md) for the USB transport and current test results.

## Architecture and research

The Windows branch starts at `54c7dd3aa6dc4b11ec4a55af1e9c09eec98b3d31`. The fork has a Node.js HTTP application with built-in SQLite, a browser UI, and Python/Pillow/ReportLab for rendering and printing. No previous executable or installer source was found in the revision. The closest shared integration points are the Print & Export form, deck/tray entry resolution, and the PDF renderer. The generation and artwork selection workflows continue to supply these entry points. The standard planner retains its grid, settings and saved-export cache.

Print & Cut uses millimetres with a top-left origin and Y down. The plan includes printable/cuttable rectangles, three exclusion regions, the mark rectangles, optional printer and duplex proofs, rounded trim paths, physical sheet IDs, version/face/copy placement and page-to-mat/duplex transforms. ReportLab flips Y at the PDF boundary and converts with 72/25.4. The planner considers both axes, upright and rotated shelves, mixed queues and alternate anchors at registration keep-outs. Its 0.01 mm grid is independent of device units. It ranks evaluated layouts by capacity and clearance. The bounded search leaves room for user-entered placements outside the shelf search. The pre-rounding polyline chord target is 0.01 mm, and the SVG paths use circular arcs.

Four additive SQLite tables record attested validation, batches, physical sheets and events. An export retains its versioned plan, a source/settings fingerprint and a SHA-256 of the PDF or ZIP. Simulation and reprints verify the saved plan and artifact. The printer receives an ordinary PDF selected in the driver dialog. The user confirms printing and physically transfers each sheet. Loopback, same-origin browser and token checks protect production mutations. Public deployment disables those mutations.

| Reference | Evidence and limits |
| --- | --- |
| [Sangala Studio at aa9c637](https://github.com/maketolearn/SangalaStudio/tree/aa9c63784102b283b8f8214ed2521ef9de1ec9ee) | Windows SetupAPI and overlapped USBPRINT I/O, Portrait 4 USB identity, model-specific mat setup and optical search approach, Type 2 three-mark pattern. Its CC0 source cites other drivers. Card Studio vendors none of the implementation. |
| [Inkscape Silhouette at d3c97e4](https://github.com/fablabnbg/inkscape-silhouette/tree/d3c97e42c965e06e56f3e8844c4c6d8d7c179208) | GPL v2 license file, USB/BLE backends and reported Portrait 4 support. The [CAMEO 4 USBPRINT bench notes](https://github.com/fablabnbg/inkscape-silhouette/blob/d3c97e42c965e06e56f3e8844c4c6d8d7c179208/docs/cameo4-usbprint-observations.md) distinguish registration and ready frames by whitespace, report 20 units/mm and Y/X ordering for the tested machine, and document uncertain cancellation responses. |
| [Cardwright at 7850426](https://github.com/Boffo90/cardwright/tree/7850426deea0d25f549ce5d6526b8b392efe83ee) | Provides registration variants, mirrored duplex images and alignment proofs. Source-available terms restrict reuse and redistribution. No code or assets were incorporated. |
| [Silhouette Card Maker borderless guide](https://alan-cha.github.io/silhouette-card-maker/miscellaneous/borderless/) | Demonstrates tight insets with alternate media geometry and tape on the mat. The trial geometry here does not depend on tape. |
| [Silhouette Portrait 4](https://www.silhouetteamerica.com/silhouette-portrait-4-white-starter-bundle-designer-edition-4v7) and [Epson ET-2900](https://download4.epson.biz/sec_pubs/l5390_series/useg/en/index.htm) | The cutter supports optical Print & Cut. Epson documents rear feeding and media-dependent manual duplex restrictions. Windows detected the Epson network queue. No connected Portrait 4 was enumerated. |

Windows USBPRINT with the installed driver is the preferred route for hardware development. To qualify it, obtain an exclusive bidirectional handle, verify model and firmware, capture acknowledged and failed scans with framing preserved, verify units/origin and tool ranges, and compare actual cuts against the manufacturer's workflow. Verify completion, cancel, disconnect and retry semantics independently. Establish which registration transform the firmware applies before adding any host correction. Production motion remains disabled. The read-only PnP probe checks the exact USB identity and neither opens a cutter handle nor sends commands.

The baseline fork has no root software license. The launcher build and CI package only the new launcher and checksum. Card Studio's existing fonts, artwork, MSE vendor pack, and manufacturer drivers have their own rights. The user installs and maintains them separately. No third-party code or proprietary asset was added to the branch. See [asset notices](../assets/NOTICE.md).

## Verification

The Windows x64 test host reported build 26200. Tests used Node 24.22.3, Python 3.12.14, Pillow 13.0.0, ReportLab 4.4.9 and NumPy 2.3.5 from the available runtime. Edge 158.0.4370.45 ran the browser workflow. CI is configured to use Python 3.11 with the repository's pinned Pillow. The CI workflow was prepared for the fork and has no hosted run result.

| Command | Baseline | After implementation |
| --- | --- | --- |
| `node --test --test-isolation=none studio/tests/*.test.mjs` | 179 tests, 76 passed, 103 failed | 187 tests, 84 passed, 103 failed. The same 103 existing test names failed. Frequent causes included Windows-incompatible test fixture paths, either a missing or unusable hardcoded `python3`, and the Linux generation sandbox dependency. |
| `python -m unittest discover -s tests -v` | 100 tests, 94 passed, 3 assertion failures, 3 errors | 108 tests, 101 passed, 3 assertion failures, 1 error, 3 skipped. Windows can import MSE and frame-preview tests after the lock compatibility change. Remaining failures match baseline rendering/asset assertions and a saga fixture error. MSE rendering requires its separately installed pack. |
| `node --test --test-isolation=none studio/tests/print-cut.test.mjs studio/tests/print-selection.test.mjs` | New suite | 14 passed, including 8 geometry, security, HTTP, validation and simulation tests. |
| `python -m unittest discover -s tests -p test_print_export.py -v` | 5 passed | 5 passed. |
| `node studio/tests/browser/print-cut.mjs` | New workflow | Passed using installed Edge and a disposable library. Covers the sixth-option count, impossible capacity feedback, artwork preview, saved exports, queue confirmation/simulation, restoration of Standard Printing controls and the optional saved mode. |
| `deploy/windows/Build-Launcher.ps1`, followed by `Card-Studio.exe --smoke-test` | No executable checked in | Local x64 build and localhost smoke test passed. |

The standalone PDF inspection used pypdf and Poppler. US Letter pages measured 612 × 792 points. The cutting side had five vector rectangles composing three optical marks. The reverse side had no marks. The scale rectangle measured 283.4646 points along each edge. The baseline and updated Standard Printing PDFs for the same two-sided fixture and scale page rendered byte-identical PNGs after removing PDF metadata from the comparison by rasterizing each page. This covered the fixture's media, crop mark placement, front/back transforms and visible image quality.

An eight-position Letter benchmark used 25 deterministic 315 × 440 px synthetic PNGs and one Python worker. The 100-card job planned 13 sheets in 11 ms and created a 10,478,332-byte PDF in 0.70 s with 61.6 MiB peak working set. The 1,000-card job planned 125 sheets in 7 ms and created a 10,555,745-byte PDF in 0.13 s with 65.7 MiB peak working set and 25/25 prepared-image cache hits. Export times exclude Python startup. Large sets of unique native-resolution assets can require substantially more memory and time.

The second-pass review focused on separation from Standard Printing, numerical bounds and duplex pairs, regressions, explicit origin controls, replayable exports, interrupted simulation, licensing, and packaging. It caught a validation race against changed preview settings, trim-gap rounding for explicit positions, and a launcher preference issue when using a dynamic port. Validation now compares the current preview signature, placement spacing uses the full specified gap, and the launcher keeps the default browser address fixed.

## Acceptance matrix

| Area | Status and evidence |
| --- | --- |
| Unified interface, standard defaults, six layouts, presets and custom coordinates | Implemented. Targeted Node and Windows Edge workflow checks cover mode switching, artwork preview, persistence, infeasible requests, distinct settings and queue actions. |
| Exact sheet geometry, quality settings, PDF/ZIP, front/back mapping, page ranges and historical reprints | Implemented and tested. Independently inspected MediaBox and mark operators, rendered proofs and compared representative standard front/back/calibration pages against baseline pixels. |
| Batch storage, immutable geometry, recovery and origin/token boundaries | Implemented and tested with disposable libraries, altered artifact detection and same-origin/forwarded checks. |
| Koala profiles, printer scale and manual duplex alignment | Profile editing, saved attestation and vector proofs implemented. Physical measurements and driver/media acceptance pending. |
| Cutter readiness, registration, safe job completion | Windows USB identity diagnostics and a separate simulated queue. Failed virtual registration emits no simulated cut. Native registration and motion are blocked pending bench verification. |
| Automatic capacity and dense layout | Selects the highest matching operator-validated layout. Software evaluated trial layouts through eight for Magic-size Letter and seven for A4. Nine, the actual media and glossy reliability are physically unverified. |
| Native Windows launcher and packaging | Reproducible launcher build, local Windows compilation and localhost startup/shutdown smoke test. Distribution is launcher-only and needs the updated checkout and local dependencies. |
| Windows printing | PDF and installed driver dialog supported. In-app spool submission and hardware print verification remain open. |
| Full software and physical acceptance | Targeted print regressions and browser simulation verified. Existing Windows-wide suite issues and physical validation remain open. |

See [usage, hardware validation, and rollback](print-cut.md).
