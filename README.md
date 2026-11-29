# StepSnap — 100% Local Guide Builder

**StepSnap** is an offline-first, zero-dependency Progressive Web App (PWA) for capturing screenshots, annotating workflows, and exporting polished step-by-step guides (SOPs, tutorials, and documentation) completely locally on your device.

> **100% Local & Private:** All projects, screenshots, annotations, and exports are processed locally in your browser (or saved directly to a local folder on disk). No account, cloud upload, or backend server is required.

---

## Features

### 3 Flexible Capture Modes
Switch capture modes anytime in **Options**:

1. **Mode 1: Floating Snap Widget (Pure Browser)**
   - Share any desktop app window, browser tab, or monitor via `getDisplayMedia`.
   - Open an always-on-top **Document Picture-in-Picture** floating widget (`Open Floating Widget`) to snap steps while working in another app, or click **Snap Step** directly.
2. **Mode 2: Auto-Detect & Record/Scrub (Pure Browser)**
   - **Auto-Detect:** Automatically captures a new step when screen pixel changes exceed your configurable sensitivity threshold (`3%–35%`).
   - **Record & Scrub:** Record a video stream (`WebM` / `MP4`), scrub frame-by-frame in the built-in player, and extract exact frames as steps.
3. **Mode 3: Auto-Click Desktop Helper (OS Click Hook)**
   - Download the bundled `stepsnap-local-helper.zip` directly from **Options**.
   - Runs a lightweight local Python WebSocket server (`ws://127.0.0.1:49152`) using `pynput` and `websockets` to automatically snap a screenshot and drop a numbered badge at the exact OS click coordinates in any desktop application (with multi-monitor support).

### Additional Ways to Add Steps
- **Batch Image Import:** Select multiple image files (auto-sorted naturally).
- **Drag & Drop:** Drag screenshots directly onto the sidebar.
- **Clipboard Paste:** Press `Ctrl+V` / `Cmd+V` anywhere in the editor to paste an image.
- **Blank Steps & Sections:** Add blank canvas steps or collapsible **Section / Chapter Headers**.
- **Mobile & Tablet Support:** Responsive slide-out Steps drawer (`≤ 900px`), touch/stylus canvas drawing (`touch-action: none`, expanded hit targets, tap-friendly **Edit** button), and native **Take Photo** camera capture on mobile devices without `getDisplayMedia`.

---

### Canvas Annotation & Editing Tools
Every step screenshot can be annotated non-destructively (except **Crop**, which crops the underlying image and adjusts existing annotations):

- **Move / Adjust:** Drag annotations, resize boxes/redactions/magnifiers/arrows via handles, double-click text labels or badges to edit, or delete selected annotations with `Delete`/`Backspace`.
- **Badge:** Click to place numbered step badges (per-step or continuous numbering across the entire guide).
- **Box:** Highlight UI elements with customizable color and stroke width.
- **Arrow:** Point to buttons, menus, or fields.
- **Text Label:** Add high-contrast floating text callouts.
- **Magnify:** 2× circular loupe to zoom in on small UI details.
- **Redact:** Hide sensitive data with either **Blur (14px)** or **Solid Black Box** (configurable in Options).
- **Crop:** Drag to crop the screenshot and automatically shift/prune annotations.
- **Erase / Undo / Clear:** Click any annotation to erase it, press `Ctrl+Z` / `Cmd+Z` to undo, or clear all annotations on the step.
- **Canvas Zoom:** `Fit`, `100%`, or `150%`.

---

### Guide Authoring & Organization
- **Sections / Chapters:** Group steps under collapsible headers that also appear in exported Tables of Contents and PowerPoint divider slides.
- **Criticality Levels:** Tag steps as `Normal`, `Optional`, `Important`, or `Critical`.
- **Callout Boxes:** Attach `Info`, `Tip`, `Attention`, or `Danger` callouts to any step.
- **Reusable Step Snippets:** Save frequently used steps (with annotations and callouts) to a local Snippets library and insert them into any guide.
- **Find & Replace:** Bulk replace text across step titles, descriptions, and callouts.
- **Offline OCR Search:** Lazy-loads `Tesseract.js` on demand to extract text from screenshots so you can search across screenshot text or turn the first recognized line into a step title.
- **Interactive Walkthrough Preview:** Step through your guide in a clean modal with `←` / `→` keyboard navigation.
- **Custom Branding & Guide Info:** Set Author, Summary, Prerequisites, Table of Contents toggle, interactive HTML checklist toggle, Organization name, Accent color, and custom Logo.
- **Dark & Light Themes:** Switch editor appearance in Options.

---

### Local Storage, Compression & Backup
- **Browser Cache (IndexedDB):** Zero-setup offline storage inside your browser.
- **Direct Local Folder (Chrome / Edge):** Save each project as a `.stepsnap.json` file directly in a chosen folder on your PC (e.g., Documents or OneDrive) via the File System Access API.
- **Storage Meter & WebP Compressor:** Monitor storage usage and batch-recompress screenshots (`75%`, `60%`, `45%` WebP, downscaling wide images while automatically scaling annotation coordinates).
- **Lock Offline Storage (`navigator.storage.persist()`):** Request persistent browser storage from the sidebar footer or Options modal so the browser will not auto-evict cached IndexedDB data under low-disk pressure.
- **Full Backup:** Export all projects into a single `stepsnap-full-backup-YYYY-MM-DD.zip` archive (with an automatic 30-day backup reminder).

---

### Zero-Dependency Exports
All exporters are built directly into `app.js` with zero third-party export libraries (including a pure-JS ZIP builder):

- **HTML Guide (`.html`):** Self-contained single-file HTML guide with embedded images, optional Table of Contents, branding, and optional `localStorage`-persisted step checkboxes.
- **Word Document (`.docx`):** Native OOXML Word document with headings, callouts, multi-line descriptions, and embedded JPEG screenshots.
- **PowerPoint Deck (`.pptx`):** Native 16:9 presentation with title slide, section divider slides, step titles/notes, and scaled screenshots.
- **Markdown + Images (`.zip`):** `guide.md` with GitHub-flavored alerts (`[!NOTE]`, `[!TIP]`, `[!WARNING]`, `[!CAUTION]`) and an `images/` folder.
- **Print / Save as PDF:** Clean print stylesheet with optional page-break-per-step mode.
- **Project File (`.stepsnap.json`):** Portable JSON backup for importing/sharing editable StepSnap projects.

---

## Getting Started

Because StepSnap uses a Service Worker (`sw.js`), Web App Manifest (`manifest.webmanifest`), and modern browser APIs (`getDisplayMedia`, IndexedDB, File System Access API), serve the folder over HTTPS or `localhost` (rather than `file://`).

### Run Locally
Using Python 3:
```bash
python -m http.server 8080
```
Or using Node.js:
```bash
npx serve .
```
Then open `http://localhost:8080` in Chrome, Edge, or another modern browser. You can also install it as a standalone desktop app via **Options → Install App** (or your browser's install icon).

### Mode 3 Desktop Helper Setup (Optional)
1. Open **Options** (`🛠️ Options`) in StepSnap and click **Download Helper (.zip)**.
2. Extract the archive (requires **Python 3**; `pynput` and `websockets` are auto-installed on first run if missing):
   - **Windows (silent background):** Double-click `run_background.bat` (use `stop_helper.bat` to stop it).
   - **Windows (console logs):** Double-click `run_stepsnap_helper.bat`.
   - **macOS / Linux:**
     ```bash
     chmod +x run_stepsnap_helper.sh
     ./run_stepsnap_helper.sh
     ```
3. Select **Mode 3** in Options, click **Share Desktop App / Screen**, and click **Connect Helper**.

---

## Project Structure

| File | Description |
| :--- | :--- |
| `index.html` | Application shell, capture bar, sidebar, annotation editor, and modals |
| `styles.css` | Dark/light theme variables, responsive layout, and `@media print` styles |
| `app.js` | IndexedDB & Folder storage, capture modes, Mode 3 helper ZIP generator, canvas annotation engine, OCR, and native HTML/DOCX/PPTX/Markdown/ZIP exporters |
| `sw.js` | Service Worker for offline caching and navigation fallback |
| `manifest.webmanifest` | PWA manifest and vector app icon |
| `LICENSE` | GNU Affero General Public License v3.0 (AGPLv3) |

---

## License

Licensed under the [GNU Affero General Public License v3.0 (GNU AGPLv3)](./LICENSE).
