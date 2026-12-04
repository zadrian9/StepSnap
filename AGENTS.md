# StepSnap — Agent Guide

## Scope & Architecture
- **What it is:** 100% local, offline-first step-by-step guide builder and screenshot annotator (PWA) with zero runtime or build dependencies.
- **Files:**
  - `index.html`: App shell, capture bar (desktop Modes 1–3 + mobile camera fallback), sidebar, annotation canvas, modals.
  - `styles.css`: Dark/light theme CSS variables, responsive drawer (`<= 900px`), coarse-pointer touch targets, `@media print`.
  - `app.js`: IndexedDB & File System Access API storage (`navigator.storage.persist()` support), capture modes, embedded Mode 3 Python desktop helper ZIP generator, HTML5 canvas annotation engine, lazy Tesseract.js OCR, and zero-dependency exporters (HTML, `.docx`, `.pptx`, Markdown+images `.zip`, print/PDF, `.stepsnap.json`).
  - `sw.js` & `manifest.webmanifest`: Offline Service Worker cache (`CACHE_NAME = 'stepsnap-v13'`) and PWA manifest.
  - `.nojekyll`: Static GitHub Pages bypass (`https://zadrian9.github.io/StepSnap/`).

## Key Invariants & Gotchas
- **CSS `[hidden]` override:** Keep `[hidden] { display: none !important; }` in `styles.css` so `.btn` (`inline-flex`) and `.step-editor` (`flex`) do not stay visible when `hidden`.
- **Service Worker versioning:** Bump `CACHE_NAME` in `sw.js` (`stepsnap-vN`) whenever modifying `index.html`, `styles.css`, `app.js`, or `manifest.webmanifest`.
- **PowerPoint (`.pptx`) exporter (`exportPptxBtn`):** Microsoft PowerPoint requires `ppt/theme/theme1.xml` linked via `slideMaster1.xml.rels` (`rId2`), plus `presProps.xml`, `viewProps.xml`, `tableStyles.xml`, `<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>`, `<p:txStyles>`, and `<a:xfrm>` inside `<p:grpSpPr>`. Keep `rId` numbering in `presentation.xml.rels` (`rId1`–`rId4` reserved; slides start at `rId5`) synchronized with `<p:sldId>`.
- **Mode 3 Desktop Helper (`HELPER_PY_SOURCE`):**
  - Use `MonitorFromPoint` + `GetMonitorInfoW` (per-monitor bounds, not `GetSystemMetrics(76..79)` virtual desktop bounds).
  - Use `WindowFromPoint` + `GetAncestor(hwnd, GA_ROOT)` (falling back to `GetForegroundWindow()`) and `DwmGetWindowAttribute` (`DWMWA_EXTENDED_FRAME_BOUNDS = 9`, falling back to `GetWindowRect`), with explicit 64-bit `ctypes` `argtypes`/`restype`.
  - Check `"StepSnap" in win_title` **before** updating `last_click_time` (`0.18s` debounce) so switching out of StepSnap does not drop the first target click.
  - `stop_helper.bat` kills only the PID recorded in `helper.pid` (never all `pythonw.exe` processes), and `.bat` files in the generated ZIP must use CRLF (`\r\n`).
- **Annotations & Coordinates:** Mode 3 auto-clicks create yellow `cursor` highlight circles (`cx, cy, r`) while preserving the numbered `badge` tool. `compressProjectBtn` and the Crop tool must scale/shift/prune all annotation types (`x/y/w/h`, `x1/y1/x2/y2`, `cx/cy/r`).
- **XSS / Import Safety:** Route imported project/snippet fields and colors through `normalizeProject`, `safeDataUrl`, `safeHexColor`, `safeCrit`, `safeCalloutType`, and `escapeHtml`.

## Dev & Verification Commands
- **Local static server:** `python -m http.server 8080`
- **Syntax check (Windows PowerShell sandbox-safe):**
  ```powershell
  node -e "const fs=require('fs'), vm=require('vm'); new vm.Script(fs.readFileSync('app.js','utf8'),{filename:'app.js'}); new vm.Script(fs.readFileSync('sw.js','utf8'),{filename:'sw.js'}); JSON.parse(fs.readFileSync('manifest.webmanifest','utf8')); console.log('OK')"
  ```
  *(Note: `node --check` probes parent `package.json` outside the workspace sandbox on Windows; `vm.Script` avoids this.)*
- **Git in sandbox:** If `git add`/`git commit` hits `.git/index.lock: Permission denied` in the sandbox, run the git command with `BypassSandbox: true`.
