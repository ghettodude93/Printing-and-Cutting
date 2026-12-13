# Koala glossy production profiles

New guided Print & Cut jobs default to Koala 260 GSM single-sided glossy. The one-time preference migration preserves the shared Epson driver preset and cutter identity. Use Settings → General → Production material to switch to the original Koala 300 GSM double-sided glossy. Advanced artwork settings can override the material default from 0 to 3 mm in 0.1 mm increments. Saved jobs retain their PDF and cutting profile.

The 260 GSM profile uses the successful reverse Pop Out drawing with AutoBlade 5, force 12, speed 3 and one pass. Selected sheet-top and sheet-left straight sections are 4 mm. The other sections and corner transitions are 3 mm. Full-sheet drawing SHA-256 is `092ec98372fc10b916a7547cbfcff347e0dcc7e1b1fff24848fa31be878a6561`. Partial sheets use the same contours and bridge placement for occupied slots. Automatic artwork extension is capped at 0.5 mm by default, including shared black regions. Artwork enlargement is off.

The Windows build is staged at `C:\Users\Adria\Documents\Codex\Card-Studio-Koala-260-Production\Card-Studio.exe`. It uses the existing library. The previous release remains available for rollback. The diagnostic cut succeeded. Actual artwork on 260 GSM and the new 0.5 mm default still require a supervised physical check.
