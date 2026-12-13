# Quantitative comparison of two speed-3 reverse-order trials

The same reverse order (7 → 6 → 5 → 4 → 3 → 2 → 1), proof geometry, blade settings and cutting surface retained all seven cards on both sheets. The latest repeat used the restored historical build and USB helper. The same two row transitions account for most of the horizontal drift. Cutter error also changes along individual edges. A sheet-wide translation or affine calibration would leave appreciable error.

## Method and limits

- The previous trial has matched before/after scans. The repeat has only the intact after-cut scan, which is sufficient for direct offsets where the dark printed stroke and the lighter cut line are separately visible. It does not give a second independent record of uncut ink, print shape or absolute printer margins.
- The original embedded JPEGs were extracted without rendering or resizing. They are tagged 600 dpi. The previous pair is 5008 × 6184 and 5016 × 6168 px. The repeat is 5008 × 6064 px and was rotated 180° to make the black square upper left. The prior calibrated scanner scales were reused, **23.631 px/mm horizontally and 23.637 px/mm vertically**. Those calibrations inherit the ruler's small bend and local scale uncertainty.
- The seven printed crosses register the sampling grid between scans. Maximum cross registration residuals were 0.32 px (~0.014 mm) on the old pair and 0.97 px (~0.041 mm) on the new repeat against the old print reference. Offsets are measured from each sheet's visible ink centreline. The cross fit assists search and corrects scan placement. It does not force the cut to match the nominal geometry.
- Five samples span the central 80% of each straight edge. The strongest continuous cut trace was checked against the edge strips, excluding neighboring card lines, rounded corners, and isolated retaining artefacts. Where cut and ink merge, only a near-ink estimate is possible. Signed extremes are the largest observed sampled deviations. They are not guaranteed maxima over the entire contour.
- Allow about **±0.15 mm** for separated edge picks, **±0.20–0.25 mm** where they merge, about **±0.25–0.30 mm** for dimensions and roughly **±0.2–0.35°** for angle estimates. The nominal stroke is about 0.123 mm and its half-width is about 0.06 mm. The tables retain two decimal places to show comparisons, not to claim hundredth-millimetre accuracy. Dimensions are inferred at the edge midpoints of intact cards and are not direct caliper measurements.
- The prior analysis is documented in [matless qualification](print-cut-matless-qualification.md#reverse-order-hardware-result). Its rounded ranges may differ slightly from the five-window reanalysis. The latest scan's original PDF SHA-256 is `0cf971056bd459783b731f6fb55e63e01c502f27157971708f63441c596d6a39`.

## Per-card measurements

Each paired value is **prior reverse → latest repeat**. Dimensions are across-sheet × along-feed. On landscape slots 4–7 the nominal dimensions on those axes are 88 × 63 mm. Centre shifts compare the cut with the printed trim on each sheet. Negative means left or toward the leading edge. Inward and outward columns list positive magnitudes.

| Cut step · card | Estimated cut size (mm) | Centre shift X (mm) | Centre shift Y (mm) | Max sampled inward (mm) | Max sampled outward (mm) |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 · 7 | 87.96 × 62.68 → 88.28 × 62.53 | −0.36 → −0.19 | −0.26 → −0.32 | 0.72 → 0.76 | 0.42 → 0.42 |
| 2 · 6 | 88.18 × 62.63 → 88.14 × 62.48 | −0.30 → −0.29 | +0.12 → +0.13 | 0.55 → 0.59 | 0.51 → 0.47 |
| 3 · 5 | 88.03 × 62.73 → 88.22 × 62.70 | −0.71 → −0.64 | −0.47 → −0.49 | 0.93 → 0.97 | 0.85 → 0.85 |
| 4 · 4 | 88.11 × 62.57 → 88.27 × 62.55 | −0.57 → −0.55 | +0.27 → +0.46 | 0.80 → 0.97 | 0.76 → 0.85 |
| 5 · 3 | 63.06 × 87.28 → 63.09 × 87.29 | −1.46 → −1.38 | −1.10 → −1.01 | 1.90 → 1.82 | 1.78 → 1.74 |
| 6 · 2 | 63.21 × 87.38 → 63.33 × 87.31 | −1.30 → −1.32 | −0.17 → −0.05 | 1.48 → 1.40 | 1.74 → 1.74 |
| 7 · 1 | 63.13 × 87.37 → 63.10 × 87.34 | −1.17 → −1.29 | +0.66 → +0.99 | 1.40 → 1.73 | 1.69 → 1.82 |

The measured ink on both sheets was near nominal or slightly long in feed. Across both sheets the three portrait prints were approximately 88.1–88.2 mm long and the landscape prints were approximately 63.0–63.2 mm long. The cut outlines were consistently shorter along feed than their printed outlines. Estimated feed lengths were roughly 87.3–87.4 mm for portrait cards and 62.5–62.7 mm for landscape cards. That points to a cut-stage length or tracking effect on this setup. Scanner uncertainty cannot pin down the mechanism.

## Angular distortion and taper

Angles below are of the cut relative to the ink for each straight edge, in degrees. Negative means counterclockwise in sheet orientation. A trailing asterisk marks an estimate involving partially merged traces. A dash means no independent slope could be resolved. Taper is the greatest observed change in cut-to-ink separation between the first and fifth samples of a resolvable edge on that card. It describes the change along an edge, rather than its mean error.

| Card | Left angle | Right angle | Leading angle | Trailing angle | Largest sampled taper (mm) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 7 | −0.10 → −0.12 | +0.10 → — | — → — | −0.36 → −0.28 | 0.38 → 0.25 |
| 6 | −0.31 → −0.29 | −0.05* → 0.00* | −0.31 → −0.26 | −0.26* → −0.22* | 0.30 → 0.25 |
| 5 | −0.43 → −0.36 | −0.24 → −0.24 | −0.41* → −0.45* | −0.62 → −0.62 | 0.59 → 0.59 |
| 4 | −0.48 → −0.60 | −0.31 → −0.34 | −0.55 → −0.58 | −0.48* → −0.45* | 0.55 → 0.59 |
| 3 | −0.52 → −0.64 | −0.50 → −0.53 | −0.58 → −0.63 | −0.89 → −0.94 | 0.63 → 0.64 |
| 2 | −0.67 → −0.65 | −0.52 → −0.46 | −0.75* → −0.67* | −0.94 → −0.96* | 0.68 → 0.64 |
| 1 | −0.83 → −0.93 | −0.64 → −0.64 | −0.99 → −0.94 | −0.65* → −0.79 | 0.85 → 0.93 |

The 6 → 5 transition adds approximately 0.41 mm of leftward centre shift on the prior sheet and 0.35 mm on the repeat. The 4 → 3 transition adds 0.89 and 0.83 mm, respectively. Shifts within each row are smaller, and the top row does not get progressively worse as the carriage goes from 3 to 2 to 1. Feed-direction centres vary by slot and sign. Card 3 repeatedly pulls inward at its trailing edge, while card 1 has a leading-edge shortfall and an outward trailing portion. The angles likewise vary across and within cards. That is inconsistent with one constant translation or one rigid rotation.

## Compensation and bleed

Over the same sampled points, the two sheets differ by about **0.15 mm RMS**, about **0.34 mm at the 95th percentile** and up to **0.38 mm**. Some of this difference can come from ink/cut trace selection rather than changes in the cutter. A separate best-fit affine correction for each sheet would still leave about 1 mm of worst sampled residual. Fitting one sheet and applying it to the other leaves about 0.96–1.06 mm. These are offline fits to signed edge errors. Even a flexible slot-and-edge correction based on averaging both sheets leaves nearly 0.19 mm on the sampled points by construction, before measurement uncertainty, corner behaviour, or independent repeatability. The repeated pattern is real enough to investigate. These data do not establish a correction that will achieve 0.25 mm or that will remain valid with different material, job order, partial sheets or duplex.

The sampled outward maxima were about **1.78 mm** on the prior reverse sheet and **1.82 mm** on the repeat. Card 3's left edge set the prior requirement and card 1's left edge set the latest one. Thus the sheet would have needed about **1.8 mm of usable printed artwork** beyond trim at the worst measured spots, or approximately **2.0 mm** allowing for measurement uncertainty. That is approximately **1.5 mm beyond the current 0.5 mm bleed**. On the nearest sides of these layouts, nominal trim-to-trim gaps are only 2 mm (two 0.5 mm nominal bleeds plus 1 mm empty gap). Independent 2 mm bleeds on both facing sides cannot both fit. Uniform black borders might share a dark waste region. Contrasting artwork needs explicit ownership of the gap or more spacing. Bleed can cover outward white edges and cannot recover an inward cut, physical size or a balanced border.

## Ranked next steps

1. **Keep the restored speed-3 reverse program as the mechanical baseline.** Retention is reproducible in these two runs, and alignment remains outside target on both. Preserve the current settings and retain the intact scans and exact draw stream. No additional sheet is needed to establish that the row pattern repeats.
2. **The next diagnostic, if authorized, should separate feed and carriage on the existing mechanism.** Prefer a single controlled witness test or non-cutting observation that measures sheet position across the two long feed reversals while holding the other axis fixed, then compares a short carriage-only move. Track motion relative to a fixed reference on the hard surface. This tests whether error accumulates under the rollers. Changing cut order, speed or registration together would obscure the distinction. Keep the existing confirmed cutting profile available.
3. **Evaluate a mat-based reference if the feed observation leaves the mechanism uncertain.** A supported mat with its own verified profile can test the importance of unsupported glossy cardstock motion. Keep the same printed shape and evaluate signed errors rather than treating a successful separation as an alignment result.
4. **Consider bounded artwork bleed only after evaluating accuracy and use case.** It may be an interim option for compatible borders or a wider-spacing layout. Defer stored compensation until a physical cause or a correction can be independently validated on repeated sheets and enough of each edge and corner can be reliably measured.

No software, tool settings, or hardware gates changed during this analysis.
