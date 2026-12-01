// Register Service Worker (subpath-friendly)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(console.error);
}

// ---------- IndexedDB, Local Settings & Direct Folder Storage ----------
const DB_NAME = 'StepSnapDB';
const DB_VERSION = 3;
const STORE_PROJECTS = 'projects';
const STORE_SETTINGS = 'settings';
const STORE_SNIPPETS = 'snippets';
const BRAND_STORAGE_KEY = 'stepsnap_branding';
const OPTIONS_STORAGE_KEY = 'stepsnap_options';
const STORAGE_MODE_KEY = 'stepsnap_storage_mode';
const LAST_BACKUP_KEY = 'stepsnap_last_backup';
const THEME_KEY = 'stepsnap_theme';

let dirHandle = null;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_SNIPPETS)) {
        db.createObjectStore(STORE_SNIPPETS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

async function getSetting(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const req = tx.objectStore(STORE_SETTINGS).get(key);
    req.onsuccess = () => resolve(req.result?.val ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function setSetting(key, val) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    tx.objectStore(STORE_SETTINGS).put({ key, val });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getAllSnippets() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNIPPETS, 'readonly');
    const req = tx.objectStore(STORE_SNIPPETS).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function saveSnippetDB(snippet) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNIPPETS, 'readwrite');
    tx.objectStore(STORE_SNIPPETS).put(snippet);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteSnippetDB(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNIPPETS, 'readwrite');
    tx.objectStore(STORE_SNIPPETS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getAllProjectsFromIDB() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).getAll();
    req.onsuccess = () => resolve(req.result.map(normalizeProject).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)));
    req.onerror = () => reject(req.error);
  });
}

async function getAllProjects() {
  if (getStorageMode() === 'folder' && dirHandle) {
    try {
      const perm = await dirHandle.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        const list = [];
        for await (const entry of dirHandle.values()) {
          if (entry.kind === 'file' && entry.name.endsWith('.stepsnap.json')) {
            try {
              const file = await entry.getFile();
              const data = JSON.parse(await file.text());
              if (data && data.id && Array.isArray(data.steps)) list.push(normalizeProject(data));
            } catch (fileErr) {
              console.warn(`Skipping corrupted project file ${entry.name}:`, fileErr);
            }
          }
        }
        return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      }
    } catch (err) {
      console.warn('Folder read fallback to IDB:', err);
    }
  }
  return getAllProjectsFromIDB();
}

async function saveProject(project) {
  project.updatedAt = Date.now();
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(project);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  if (getStorageMode() === 'folder' && dirHandle) {
    try {
      const perm = await dirHandle.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        const fh = await dirHandle.getFileHandle(`${project.id}.stepsnap.json`, { create: true });
        const writable = await fh.createWritable();
        await writable.write(JSON.stringify(project, null, 2));
        await writable.close();
      }
    } catch (err) {
      console.warn('Folder write error:', err);
    }
  }
}

async function deleteProjectDB(id) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  if (getStorageMode() === 'folder' && dirHandle) {
    try {
      await dirHandle.removeEntry(`${id}.stepsnap.json`);
    } catch {}
  }
}

function getStorageMode() {
  return localStorage.getItem(STORAGE_MODE_KEY) || 'browser';
}

function getBranding() {
  try {
    return JSON.parse(localStorage.getItem(BRAND_STORAGE_KEY)) || {
      name: '',
      color: '#2563eb',
      logoDataUrl: ''
    };
  } catch {
    return { name: '', color: '#2563eb', logoDataUrl: '' };
  }
}

function saveBranding(brand) {
  localStorage.setItem(BRAND_STORAGE_KEY, JSON.stringify(brand));
}

function getOptions() {
  try {
    return JSON.parse(localStorage.getItem(OPTIONS_STORAGE_KEY)) || {
      captureMode: 'mode1',
      printPageBreakPerStep: false,
      continuousBadges: false,
      captureQuality: 0.90,
      redactStyle: 'blur'
    };
  } catch {
    return { captureMode: 'mode1', printPageBreakPerStep: false, continuousBadges: false, captureQuality: 0.90, redactStyle: 'blur' };
  }
}

function saveOptions(opts) {
  localStorage.setItem(OPTIONS_STORAGE_KEY, JSON.stringify(opts));
}

// ---------- App State ----------
let projects = [];
let currentProject = null;
let selectedStepId = null;
let mediaStream = null;
let pipWindow = null;

// Mode 2 State
let autoDetectInterval = null;
let lastDiffData = null;
let lastAutoSnapTime = 0;
let mediaRecorder = null;
let recordedChunks = [];
let recordedUrl = null;

// Mode 3 Helper State
let helperSocket = null;

// Annotation State
let currentTool = 'badge';
let activeImage = null;
let isDrawing = false;
let dragStart = null;
let draftAnnotation = null;
let selectedAnnoIndex = -1;
let moveMode = null;
let lastMovePt = null;
let moveDirty = false;
let pendingTextPoint = null;
let editingTextAnnoIndex = -1;
let editingBadgeIndex = -1;

let draggedStepIndex = null;
let toastTimer = null;
let walkthroughIndex = 0;
let pendingBrandLogo = null;
let deferredInstallPrompt = null;

const CALLOUT_LABELS = {
  info: 'ℹ️ Info',
  tip: '💡 Tip',
  attention: '⚠️ Attention',
  danger: '🚨 Danger'
};

const CRIT_LABELS = {
  normal: '',
  optional: 'Optional',
  important: '⚠️ Important',
  critical: '🚨 Critical'
};

const MODE_LABELS = {
  mode1: 'Mode 1: Floating Snap ⚙️',
  mode2: 'Mode 2: Auto-Detect & Record ⚙️',
  mode3: 'Mode 3: Auto-Click Helper ⚙️'
};

// ---------- DOM Elements ----------
const $ = (id) => document.getElementById(id);
const projectSelect = $('projectSelect');
const captureVideo = $('captureVideo');
const streamStatus = $('streamStatus');
const sidebar = document.querySelector('.sidebar');
const stepList = $('stepList');
const stepCount = $('stepCount');
const emptyState = $('emptyState');
const sectionEditor = $('sectionEditor');
const sectionTitleInput = $('sectionTitleInput');
const stepEditor = $('stepEditor');
const stepTitleInput = $('stepTitleInput');
const stepCriticalitySelect = $('stepCriticalitySelect');
const stepDescInput = $('stepDescInput');
const calloutList = $('calloutList');
const annoColorInput = $('annoColorInput');
const annoSizeSelect = $('annoSizeSelect');
const canvasZoomSelect = $('canvasZoomSelect');
const canvas = $('annotationCanvas');
const ctx = canvas.getContext('2d');

// ---------- Capture Mode UI ----------
function applyCaptureModeUI(mode) {
  const m = mode || getOptions().captureMode || 'mode1';
  $('mode1Controls').hidden = m !== 'mode1';
  $('mode2Controls').hidden = m !== 'mode2';
  $('mode3Controls').hidden = m !== 'mode3';
  $('activeModeBadge').textContent = MODE_LABELS[m] || MODE_LABELS.mode1;
  if ($('optCaptureModeSelect')) $('optCaptureModeSelect').value = m;
}

$('activeModeBadge').addEventListener('click', () => {
  $('appOptionsBtn').click();
});

$('optCaptureModeSelect').addEventListener('change', (e) => {
  applyCaptureModeUI(e.target.value);
});

// ---------- Light / Dark Theme (in Options) ----------
function applyTheme(theme, persist = true) {
  document.documentElement.setAttribute('data-theme', theme);
  if (persist) localStorage.setItem(THEME_KEY, theme);
  if ($('optThemeSelect')) $('optThemeSelect').value = theme;
}

$('optThemeSelect').addEventListener('change', (e) => {
  applyTheme(e.target.value, false);
});

// ---------- PWA Install Prompt (in Options) ----------
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const btn = $('installAppBtn');
  btn.disabled = false;
  btn.textContent = '📲 Install App';
});

$('installAppBtn').addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  const btn = $('installAppBtn');
  btn.disabled = true;
  btn.textContent = choice.outcome === 'accepted' ? '✅ App Installed' : '📲 Install App (Dismissed)';
});

// ---------- Mode 3: In-App Local Helper Installer (.zip) & WebSocket ----------
const HELPER_PY_SOURCE = `import asyncio
import json
import os
import sys
import threading
import time
import ctypes
from ctypes import wintypes

try:
    from pynput import mouse
    import websockets
except ImportError:
    print("Missing dependencies. Run: pip install pynput websockets")
    sys.exit(1)

HOST = "127.0.0.1"
PORT = 49152
PID_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "helper.pid")

if sys.platform == "win32":
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass

    class MONITORINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("rcMonitor", wintypes.RECT),
            ("rcWork", wintypes.RECT),
            ("dwFlags", wintypes.DWORD),
        ]

    _user32 = ctypes.windll.user32
    _user32.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
    _user32.MonitorFromPoint.restype = wintypes.HMONITOR
    _user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.POINTER(MONITORINFO)]
    _user32.GetMonitorInfoW.restype = wintypes.BOOL
    _user32.WindowFromPoint.argtypes = [wintypes.POINT]
    _user32.WindowFromPoint.restype = wintypes.HWND
    _user32.GetAncestor.argtypes = [wintypes.HWND, ctypes.c_uint]
    _user32.GetAncestor.restype = wintypes.HWND
    _user32.GetForegroundWindow.argtypes = []
    _user32.GetForegroundWindow.restype = wintypes.HWND
    _user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    _user32.GetWindowTextLengthW.restype = ctypes.c_int
    _user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    _user32.GetWindowTextW.restype = ctypes.c_int
    _user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    _user32.GetWindowRect.restype = wintypes.BOOL

    try:
        _dwmapi = ctypes.windll.dwmapi
        _dwmapi.DwmGetWindowAttribute.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
        _dwmapi.DwmGetWindowAttribute.restype = ctypes.HRESULT
    except Exception:
        _dwmapi = None

clients = set()
event_loop = None
last_click_time = 0.0


def get_screen_and_window_info(x, y):
    screen_x, screen_y, screen_w, screen_h = 0, 0, 1920, 1080
    win_title, win_x, win_y, win_w, win_h = "", 0, 0, 0, 0

    if sys.platform == "win32":
        pt = wintypes.POINT(int(x), int(y))
        hmon = _user32.MonitorFromPoint(pt, 2)
        mi = MONITORINFO()
        mi.cbSize = ctypes.sizeof(MONITORINFO)
        if hmon and _user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
            rc = mi.rcMonitor
            screen_x = rc.left
            screen_y = rc.top
            screen_w = rc.right - rc.left
            screen_h = rc.bottom - rc.top
        else:
            screen_w = _user32.GetSystemMetrics(0)
            screen_h = _user32.GetSystemMetrics(1)

        hwnd = _user32.WindowFromPoint(pt)
        if hwnd:
            root = _user32.GetAncestor(hwnd, 2)
            if root:
                hwnd = root
        if not hwnd:
            hwnd = _user32.GetForegroundWindow()

        if hwnd:
            length = _user32.GetWindowTextLengthW(hwnd)
            if length > 0:
                buf = ctypes.create_unicode_buffer(length + 1)
                _user32.GetWindowTextW(hwnd, buf, length + 1)
                win_title = buf.value
            rect = wintypes.RECT()
            got_rect = False
            if _dwmapi is not None:
                try:
                    if _dwmapi.DwmGetWindowAttribute(hwnd, 9, ctypes.byref(rect), ctypes.sizeof(rect)) == 0:
                        got_rect = True
                except Exception:
                    pass
            if not got_rect:
                got_rect = bool(_user32.GetWindowRect(hwnd, ctypes.byref(rect)))
            if got_rect:
                win_x = rect.left
                win_y = rect.top
                win_w = rect.right - rect.left
                win_h = rect.bottom - rect.top

    return screen_x, screen_y, screen_w, screen_h, win_title, win_x, win_y, win_w, win_h


async def broadcast(payload: dict):
    if not clients:
        return
    msg = json.dumps(payload)
    await asyncio.gather(*(ws.send(msg) for ws in list(clients)), return_exceptions=True)


def on_click(x, y, button, pressed):
    global last_click_time
    if not pressed or not event_loop:
        return

    screen_x, screen_y, screen_w, screen_h, win_title, win_x, win_y, win_w, win_h = get_screen_and_window_info(x, y)
    if "StepSnap" in win_title:
        return

    now = time.time()
    if now - last_click_time < 0.18:
        return
    last_click_time = now

    payload = {
        "type": "click",
        "x": int(x),
        "y": int(y),
        "screenX": int(screen_x),
        "screenY": int(screen_y),
        "screenW": int(screen_w),
        "screenH": int(screen_h),
        "winTitle": win_title,
        "winX": int(win_x),
        "winY": int(win_y),
        "winW": int(win_w),
        "winH": int(win_h),
        "button": str(button).replace("Button.", "")
    }
    asyncio.run_coroutine_threadsafe(broadcast(payload), event_loop)


async def ws_handler(websocket):
    clients.add(websocket)
    print(f"[StepSnap Helper] Browser connected ({len(clients)} client)")
    try:
        await websocket.wait_closed()
    finally:
        clients.discard(websocket)
        print(f"[StepSnap Helper] Browser disconnected ({len(clients)} client)")


def start_mouse_listener():
    with mouse.Listener(on_click=on_click) as listener:
        listener.join()


async def main():
    global event_loop
    event_loop = asyncio.get_running_loop()
    threading.Thread(target=start_mouse_listener, daemon=True).start()
    print(f"[StepSnap Helper] Listening on ws://{HOST}:{PORT} ... (Press Ctrl+C to stop)")
    async with websockets.serve(ws_handler, HOST, PORT):
        await asyncio.Future()


if __name__ == "__main__":
    with open(PID_FILE, "w", encoding="utf-8") as f:
        f.write(str(os.getpid()))
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\\n[StepSnap Helper] Stopped.")
    finally:
        try:
            if os.path.exists(PID_FILE):
                os.remove(PID_FILE)
        except OSError:
            pass
`;

const HELPER_BAT_SOURCE = `@echo off
cd /d "%~dp0"
echo Checking dependencies (pynput, websockets)...
python -c "import pynput, websockets" 2>nul
if errorlevel 1 (
  echo Installing pynput and websockets...
  python -m pip install pynput websockets
)
echo Starting StepSnap Local Helper...
python stepsnap_helper.py
pause
`;

const HELPER_BG_BAT_SOURCE = `@echo off
cd /d "%~dp0"
python -c "import pynput, websockets" 2>nul
if errorlevel 1 (
  echo Installing pynput and websockets...
  python -m pip install pynput websockets
)
start "" pythonw stepsnap_helper.py
echo StepSnap Local Helper is now running in the background!
timeout /t 2 >nul
`;

const HELPER_STOP_BAT_SOURCE = `@echo off
cd /d "%~dp0"
if not exist helper.pid (
  echo No StepSnap helper PID file found.
  timeout /t 2 >nul
  exit /b 0
)
set /p HELPER_PID=<helper.pid
taskkill /PID %HELPER_PID% /F 2>nul
if errorlevel 1 (
  echo Helper process %HELPER_PID% was not running.
) else (
  echo StepSnap Local Helper ^(PID %HELPER_PID%^) stopped.
)
del /q helper.pid 2>nul
timeout /t 2 >nul
`;

const HELPER_SH_SOURCE = `#!/usr/bin/env bash
cd "$(dirname "$0")"
python3 -c "import pynput, websockets" 2>/dev/null || python3 -m pip install pynput websockets
python3 stepsnap_helper.py
`;

const HELPER_README = `StepSnap Local Desktop Helper
=============================
1. Make sure Python 3 is installed on your computer.
2. Windows:
   - Double-click run_background.bat to run silently in the background (no console window).
   - Double-click stop_helper.bat when you want to stop it.
   - (Or double-click run_stepsnap_helper.bat to see live logs in a Command Prompt window.)
   macOS/Linux:
   - Run "chmod +x run_stepsnap_helper.sh && ./run_stepsnap_helper.sh"
3. In StepSnap Options, select "Mode 3: Auto-Click Desktop Helper",
   click "Share Desktop App / Screen", and click "Connect Helper".
`;

$('downloadHelperBtn').addEventListener('click', () => {
  const enc = new TextEncoder();
  const toCrlf = (s) => s.replace(/\r?\n/g, '\r\n');
  const zipBlob = createZipBlob([
    { name: 'stepsnap_helper.py', data: enc.encode(HELPER_PY_SOURCE) },
    { name: 'run_background.bat', data: enc.encode(toCrlf(HELPER_BG_BAT_SOURCE)) },
    { name: 'stop_helper.bat', data: enc.encode(toCrlf(HELPER_STOP_BAT_SOURCE)) },
    { name: 'run_stepsnap_helper.bat', data: enc.encode(toCrlf(HELPER_BAT_SOURCE)) },
    { name: 'run_stepsnap_helper.sh', data: enc.encode(HELPER_SH_SOURCE) },
    { name: 'README.txt', data: enc.encode(HELPER_README) }
  ]);
  downloadBlob(zipBlob, 'stepsnap-local-helper.zip');
  showToast('📦 Downloaded stepsnap-local-helper.zip');
});

$('connectHelperBtn').addEventListener('click', () => {
  if (helperSocket && (helperSocket.readyState === WebSocket.OPEN || helperSocket.readyState === WebSocket.CONNECTING)) {
    helperSocket.close();
    return;
  }

  const statusEl = $('helperStatus');
  statusEl.textContent = 'Connecting...';
  const ws = new WebSocket('ws://127.0.0.1:49152');
  helperSocket = ws;

  ws.onopen = () => {
    $('connectHelperBtn').textContent = '🔌 Disconnect';
    statusEl.textContent = 'Connected';
    statusEl.classList.add('active');
    showToast('🔌 Connected to StepSnap Desktop Helper');
  };

  ws.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'click') {
        await handleHelperClick(msg);
      }
    } catch (err) {
      console.warn('Helper message error:', err);
    }
  };

  ws.onerror = () => {
    showToast('⚠️ Helper not running on 127.0.0.1:49152');
  };

  ws.onclose = () => {
    if (helperSocket === ws) helperSocket = null;
    $('connectHelperBtn').textContent = '🔌 Connect Helper';
    statusEl.textContent = 'Off';
    statusEl.classList.remove('active');
  };
});

async function handleHelperClick(msg) {
  if (!$('helperAutoToggle').checked) return;
  if (!mediaStream || !captureVideo.videoWidth) return;

  const track = mediaStream.getVideoTracks()[0];
  const surface = track?.getSettings?.().displaySurface;

  let rx, ry;
  if (surface === 'window' && msg.winW > 0 && msg.winH > 0) {
    rx = (msg.x - msg.winX) / msg.winW;
    ry = (msg.y - msg.winY) / msg.winH;
    if (rx < 0 || rx > 1 || ry < 0 || ry > 1) return;
  } else {
    rx = (msg.x - (msg.screenX || 0)) / (msg.screenW || 1920);
    ry = (msg.y - (msg.screenY || 0)) / (msg.screenH || 1080);
  }

  const cx = Math.round(Math.max(0, Math.min(1, rx)) * captureVideo.videoWidth);
  const cy = Math.round(Math.max(0, Math.min(1, ry)) * captureVideo.videoHeight);
  const frameDataUrl = grabFrameDataUrl(captureVideo);

  const num = getRealStepCount(currentProject) + 1;
  const winLabel = msg.winTitle ? msg.winTitle.split(' - ').pop().slice(0, 32) : '';
  const stepTitle = winLabel ? `Click in ${winLabel}` : `Step ${num}`;

  const step = {
    id: 'step_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
    title: stepTitle,
    description: '',
    criticality: 'normal',
    callouts: [],
    imageDataUrl: frameDataUrl,
    annotations: [
      {
        type: 'cursor',
        cx,
        cy,
        r: 24,
        color: '#facc15',
        lineWidth: 3
      }
    ]
  };

  currentProject.steps.push(step);
  selectedStepId = step.id;
  await saveProject(currentProject);
  renderProjectSelect();
  renderSteps();
  updatePipCounter();
  showToast(`🖱️ Auto-captured: ${stepTitle}`);
}

// ---------- Initialization & Storage Setup ----------
async function init() {
  applyTheme(localStorage.getItem(THEME_KEY) || 'dark');
  applyCaptureModeUI(getOptions().captureMode || 'mode1');

  const savedMode = localStorage.getItem(STORAGE_MODE_KEY);
  if (!savedMode) {
    $('storageSetupModal').hidden = false;
  }

  if (savedMode === 'folder') {
    dirHandle = await getSetting('dirHandle');
    if (dirHandle) {
      const perm = await dirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        $('folderReconnectBtn').hidden = false;
      }
    }
  }

  updateStorageModeUI();
  await loadProjectsIntoApp();
  checkBackupReminder();
  refreshPersistenceUI();

  const canDisplayCapture = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
  if (!canDisplayCapture) {
    document.querySelectorAll('.desktop-capture-group').forEach((el) => { el.hidden = true; });
    if ($('mobileCaptureGroup')) $('mobileCaptureGroup').hidden = false;
  }
}

function setSidebarOpen(open) {
  if (!sidebar) return;
  sidebar.classList.toggle('open', open);
  if ($('sidebarBackdrop')) $('sidebarBackdrop').hidden = !open;
  if ($('toggleSidebarBtn')) $('toggleSidebarBtn').setAttribute('aria-expanded', String(open));
}

$('toggleSidebarBtn')?.addEventListener('click', () => {
  setSidebarOpen(!sidebar.classList.contains('open'));
});
$('closeSidebarBtn')?.addEventListener('click', () => setSidebarOpen(false));
$('sidebarBackdrop')?.addEventListener('click', () => setSidebarOpen(false));

async function loadProjectsIntoApp() {
  projects = await getAllProjects();
  if (projects.length === 0) {
    const starter = createProjectObj('My First Guide');
    await saveProject(starter);
    projects = [starter];
  }
  currentProject = projects[0];
  selectedStepId = currentProject.steps[0]?.id || null;
  renderProjectSelect();
  renderSteps();
}

function updateStorageModeUI() {
  const mode = getStorageMode();
  const pill = $('storageModePill');
  const display = $('optStorageModeDisplay');
  if (mode === 'folder') {
    pill.textContent = dirHandle ? `📁 ${dirHandle.name}` : '📁 Local Folder';
    if (display) display.textContent = dirHandle ? `Direct Folder (${dirHandle.name})` : 'Direct Folder';
  } else {
    pill.textContent = '🌐 Browser Cache';
    if (display) display.textContent = 'Browser Cache (IndexedDB)';
  }
}

async function activateFolderMode() {
  if (!('showDirectoryPicker' in window)) {
    alert('Direct Folder Save requires Chrome or Edge on desktop. Using Browser Cache instead.');
    localStorage.setItem(STORAGE_MODE_KEY, 'browser');
    updateStorageModeUI();
    return false;
  }
  try {
    dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    await setSetting('dirHandle', dirHandle);
    localStorage.setItem(STORAGE_MODE_KEY, 'folder');
    $('folderReconnectBtn').hidden = true;
    updateStorageModeUI();

    const folderProjects = await getAllProjects();
    if (folderProjects.length === 0 && projects.length > 0) {
      for (const p of projects) await saveProject(p);
    } else if (folderProjects.length > 0) {
      projects = folderProjects;
      currentProject = projects[0];
      selectedStepId = currentProject.steps[0]?.id || null;
      renderProjectSelect();
      renderSteps();
    }
    showToast(`📁 Connected folder: ${dirHandle.name}`);
    return true;
  } catch (err) {
    if (err.name !== 'AbortError') alert('Could not open folder: ' + err.message);
    return false;
  }
}

$('chooseBrowserStorageBtn').addEventListener('click', () => {
  localStorage.setItem(STORAGE_MODE_KEY, 'browser');
  $('storageSetupModal').hidden = true;
  updateStorageModeUI();
  showToast('🌐 Using Browser Cache');
});

$('chooseFolderStorageBtn').addEventListener('click', async () => {
  const ok = await activateFolderMode();
  if (ok) $('storageSetupModal').hidden = true;
});

$('folderReconnectBtn').addEventListener('click', async () => {
  if (!dirHandle) return;
  const perm = await dirHandle.requestPermission({ mode: 'readwrite' });
  if (perm === 'granted') {
    $('folderReconnectBtn').hidden = true;
    await loadProjectsIntoApp();
    showToast(`📁 Reconnected: ${dirHandle.name}`);
  }
});

function createProjectObj(name) {
  return {
    id: 'proj_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    name,
    meta: { author: '', summary: '', prerequisites: '', includeToc: true, includeChecklist: false },
    updatedAt: Date.now(),
    steps: []
  };
}

function getRealStepCount(project) {
  return project.steps.filter((s) => s.type !== 'section').length;
}

function renderProjectSelect() {
  projectSelect.innerHTML = '';
  projects.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `${p.name} (${getRealStepCount(p)})`;
    if (p.id === currentProject.id) opt.selected = true;
    projectSelect.appendChild(opt);
  });
}

function showToast(msg) {
  const toast = $('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2400);
}

// ---------- Dropdown Menu ----------
const ioDropdownMenu = $('ioDropdownMenu');
$('ioDropdownBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  ioDropdownMenu.hidden = !ioDropdownMenu.hidden;
});
window.addEventListener('click', () => {
  ioDropdownMenu.hidden = true;
});

// ---------- Backup Reminder & Backup All Projects ----------
function checkBackupReminder() {
  const last = Number(localStorage.getItem(LAST_BACKUP_KEY) || 0);
  if (!last) {
    localStorage.setItem(LAST_BACKUP_KEY, String(Date.now()));
    return;
  }
  const days = (Date.now() - last) / (1000 * 60 * 60 * 24);
  if (days >= 30 && projects.some((p) => p.steps.length > 0)) {
    $('backupBanner').hidden = false;
  }
}

async function backupAllProjects() {
  const all = await getAllProjects();
  const enc = new TextEncoder();
  const zipFiles = all.map((p) => ({
    name: `${slugify(p.name)}-${p.id.slice(-4)}.stepsnap.json`,
    data: enc.encode(JSON.stringify(p, null, 2))
  }));
  const zipBlob = createZipBlob(zipFiles);
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadBlob(zipBlob, `stepsnap-full-backup-${dateTag}.zip`);
  localStorage.setItem(LAST_BACKUP_KEY, String(Date.now()));
  $('backupBanner').hidden = true;
  showToast(`🗄️ Backed up ${all.length} project(s)`);
}

$('backupAllBtn').addEventListener('click', backupAllProjects);
$('optionsBackupAllBtn').addEventListener('click', backupAllProjects);
$('backupBannerNowBtn').addEventListener('click', backupAllProjects);
$('dismissBackupBannerBtn').addEventListener('click', () => {
  localStorage.setItem(LAST_BACKUP_KEY, String(Date.now()));
  $('backupBanner').hidden = true;
});

// ---------- Project CRUD & Import/Export ----------
projectSelect.addEventListener('change', () => {
  currentProject = projects.find((p) => p.id === projectSelect.value);
  selectedStepId = currentProject.steps[0]?.id || null;
  renderSteps();
});

$('newProjectBtn').addEventListener('click', async () => {
  const name = prompt('Project name:', 'New Desktop Guide');
  if (!name || !name.trim()) return;
  const proj = createProjectObj(name.trim());
  await saveProject(proj);
  projects.unshift(proj);
  currentProject = proj;
  selectedStepId = null;
  renderProjectSelect();
  renderSteps();
});

$('renameProjectBtn').addEventListener('click', async () => {
  const name = prompt('Rename project:', currentProject.name);
  if (!name || !name.trim()) return;
  currentProject.name = name.trim();
  await saveProject(currentProject);
  renderProjectSelect();
});

$('deleteProjectBtn').addEventListener('click', async () => {
  if (!confirm(`Delete "${currentProject.name}"?`)) return;
  await deleteProjectDB(currentProject.id);
  projects = projects.filter((p) => p.id !== currentProject.id);
  if (projects.length === 0) {
    const starter = createProjectObj('My First Guide');
    await saveProject(starter);
    projects = [starter];
  }
  currentProject = projects[0];
  selectedStepId = currentProject.steps[0]?.id || null;
  renderProjectSelect();
  renderSteps();
});

$('exportProjectBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(currentProject, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `${slugify(currentProject.name)}.stepsnap.json`);
});

$('importProjectInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    if (!raw || !raw.name || !Array.isArray(raw.steps)) throw new Error('Invalid project file');
    const data = normalizeProject(raw);
    data.id = 'proj_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    await saveProject(data);
    projects.unshift(data);
    currentProject = data;
    selectedStepId = data.steps[0]?.id || null;
    renderProjectSelect();
    renderSteps();
    showToast(`Imported "${data.name}"`);
  } catch (err) {
    alert('Failed to import project: ' + err.message);
  }
  e.target.value = '';
});

// ---------- App Options Modal ----------
$('appOptionsBtn').addEventListener('click', () => {
  const opts = getOptions();
  $('optCaptureModeSelect').value = opts.captureMode || 'mode1';
  $('optThemeSelect').value = localStorage.getItem(THEME_KEY) || 'dark';
  $('optPrintPageBreak').checked = !!opts.printPageBreakPerStep;
  $('optContinuousBadges').checked = !!opts.continuousBadges;
  $('optCaptureQuality').value = String(opts.captureQuality || 0.90);
  $('optRedactStyle').value = opts.redactStyle || 'blur';
  updateStorageModeUI();
  refreshPersistenceUI();
  $('appOptionsModal').hidden = false;
});

$('switchToBrowserBtn').addEventListener('click', () => {
  localStorage.setItem(STORAGE_MODE_KEY, 'browser');
  $('folderReconnectBtn').hidden = true;
  updateStorageModeUI();
  showToast('🌐 Switched to Browser Cache');
});

$('switchToFolderBtn').addEventListener('click', activateFolderMode);

$('saveOptionsBtn').addEventListener('click', () => {
  const mode = $('optCaptureModeSelect').value || 'mode1';
  applyTheme($('optThemeSelect').value, true);
  applyCaptureModeUI(mode);
  saveOptions({
    captureMode: mode,
    printPageBreakPerStep: $('optPrintPageBreak').checked,
    continuousBadges: $('optContinuousBadges').checked,
    captureQuality: parseFloat($('optCaptureQuality').value) || 0.90,
    redactStyle: $('optRedactStyle').value || 'blur'
  });
  $('appOptionsModal').hidden = true;
  showToast('🛠️ Saved app options');
});

$('closeOptionsBtn').addEventListener('click', () => {
  applyTheme(localStorage.getItem(THEME_KEY) || 'dark', false);
  applyCaptureModeUI(getOptions().captureMode || 'mode1');
  $('appOptionsModal').hidden = true;
});

// ---------- Guide Metadata & Branding Modal ----------
$('guideSettingsBtn').addEventListener('click', () => {
  const meta = currentProject.meta || { author: '', summary: '', prerequisites: '', includeToc: true, includeChecklist: false };
  $('metaAuthorInput').value = meta.author || '';
  $('metaSummaryInput').value = meta.summary || '';
  $('metaPrereqsInput').value = meta.prerequisites || '';
  $('metaTocToggle').checked = meta.includeToc !== false;
  $('metaChecklistToggle').checked = !!meta.includeChecklist;

  const brand = getBranding();
  $('brandNameInput').value = brand.name || '';
  $('brandColorInput').value = brand.color || '#2563eb';
  pendingBrandLogo = brand.logoDataUrl || '';
  const preview = $('brandLogoPreview');
  if (pendingBrandLogo) {
    preview.src = pendingBrandLogo;
    preview.hidden = false;
  } else {
    preview.hidden = true;
  }
  $('guideSettingsModal').hidden = false;
});

$('brandLogoInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  pendingBrandLogo = await fileToWebPDataUrl(file);
  $('brandLogoPreview').src = pendingBrandLogo;
  $('brandLogoPreview').hidden = false;
  e.target.value = '';
});

$('clearBrandLogoBtn').addEventListener('click', () => {
  pendingBrandLogo = '';
  $('brandLogoPreview').hidden = true;
});

$('saveSettingsBtn').addEventListener('click', async () => {
  currentProject.meta = {
    author: $('metaAuthorInput').value.trim(),
    summary: $('metaSummaryInput').value.trim(),
    prerequisites: $('metaPrereqsInput').value.trim(),
    includeToc: $('metaTocToggle').checked,
    includeChecklist: $('metaChecklistToggle').checked
  };
  await saveProject(currentProject);

  saveBranding({
    name: $('brandNameInput').value.trim(),
    color: $('brandColorInput').value || '#2563eb',
    logoDataUrl: pendingBrandLogo || ''
  });

  $('guideSettingsModal').hidden = true;
  showToast('⚙️ Saved guide info & branding');
});

$('closeSettingsBtn').addEventListener('click', () => {
  $('guideSettingsModal').hidden = true;
});

// ---------- Snippets Library ----------
$('saveSnippetBtn').addEventListener('click', async () => {
  const step = getSelectedStep();
  if (!step || step.type === 'section') return;
  const snippet = JSON.parse(JSON.stringify(step));
  snippet.id = 'snip_' + Date.now();
  await saveSnippetDB(snippet);
  showToast(`📌 Saved "${snippet.title}" to Snippets`);
});

$('openSnippetsBtn').addEventListener('click', async () => {
  await renderSnippetsList();
  $('snippetsModal').hidden = false;
});

$('closeSnippetsBtn').addEventListener('click', () => {
  $('snippetsModal').hidden = true;
});

async function renderSnippetsList() {
  const listEl = $('snippetsList');
  const snippets = await getAllSnippets();
  if (snippets.length === 0) {
    listEl.innerHTML = `<p style="color:var(--muted); margin:12px 0;">No snippets saved yet. Select any step and click <strong>📌 Save Snippet</strong> to save it here.</p>`;
    return;
  }
  listEl.innerHTML = '';
  snippets.forEach((sn) => {
    const row = document.createElement('div');
    row.className = 'snippet-row';
    const thumbSrc = safeDataUrl(sn.imageDataUrl);
    row.innerHTML = `
      <img src="${thumbSrc}" alt="" />
      <div style="flex:1; min-width:0;">
        <div style="font-weight:600; font-size:0.88rem;">${escapeHtml(sn.title || 'Untitled')}</div>
        <div style="font-size:0.75rem; color:var(--muted);">${sn.description ? escapeHtml(sn.description.slice(0, 60)) : 'No description'}</div>
      </div>
      <button class="btn btn-small btn-primary" data-act="insert">➕ Insert</button>
      <button class="btn btn-small btn-danger-outline" data-act="del">🗑️</button>
    `;
    row.querySelector('[data-act="insert"]').addEventListener('click', async () => {
      const copy = JSON.parse(JSON.stringify(sn));
      copy.id = 'step_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5);
      currentProject.steps.push(copy);
      selectedStepId = copy.id;
      await saveProject(currentProject);
      renderProjectSelect();
      renderSteps();
      $('snippetsModal').hidden = true;
      showToast(`📚 Inserted "${copy.title}"`);
    });
    row.querySelector('[data-act="del"]').addEventListener('click', async () => {
      await deleteSnippetDB(sn.id);
      renderSnippetsList();
    });
    listEl.appendChild(row);
  });
}

// ---------- Offline OCR (Lazy-loaded Tesseract.js) ----------
let tesseractPromise = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractPromise) return tesseractPromise;
  tesseractPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    script.onload = () => resolve(window.Tesseract);
    script.onerror = () => {
      tesseractPromise = null;
      script.remove();
      reject(new Error('Could not load Tesseract.js (check internet connection for first-time OCR cache).'));
    };
    document.head.appendChild(script);
  });
  return tesseractPromise;
}

async function runOcrOnStep(step) {
  const Tesseract = await loadTesseract();
  const res = await Tesseract.recognize(step.imageDataUrl, 'eng');
  step.ocrText = (res.data?.text || '').replace(/\s+/g, ' ').trim();
  await saveProject(currentProject);
}

$('scanStepOcrBtn').addEventListener('click', async () => {
  const step = getSelectedStep();
  if (!step || step.type === 'section') return;
  const btn = $('scanStepOcrBtn');
  btn.disabled = true;
  btn.textContent = '⏳ OCR...';
  try {
    await runOcrOnStep(step);
    loadSelectedStep();
    showToast('🔤 OCR text indexed for search');
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '🔤 Scan OCR';
  }
});

$('ocrAllBtn').addEventListener('click', async () => {
  const realSteps = currentProject.steps.filter((s) => s.type !== 'section');
  if (!realSteps.length) return;
  const btn = $('ocrAllBtn');
  btn.disabled = true;
  showToast('🔤 Running offline OCR on all steps...');
  try {
    for (let i = 0; i < realSteps.length; i++) {
      btn.textContent = `${i + 1}/${realSteps.length}`;
      if (!realSteps[i].ocrText) await runOcrOnStep(realSteps[i]);
    }
    loadSelectedStep();
    showToast(`🔤 OCR complete on ${realSteps.length} step(s)`);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '🔤';
  }
});

$('useOcrAsTitleBtn').addEventListener('click', async () => {
  const step = getSelectedStep();
  if (!step || !step.ocrText) return;
  const snippet = step.ocrText.split(/[.!?\n]/)[0].trim().slice(0, 60);
  if (snippet) {
    step.title = snippet;
    await saveProject(currentProject);
    renderSteps();
  }
});

// ---------- Find & Replace Modal ----------
$('findReplaceBtn').addEventListener('click', () => {
  $('findInput').value = '';
  $('replaceInput').value = '';
  $('findReplaceModal').hidden = false;
  setTimeout(() => $('findInput').focus(), 20);
});

$('closeFindReplaceBtn').addEventListener('click', () => {
  $('findReplaceModal').hidden = true;
});

$('findReplaceRunBtn').addEventListener('click', async () => {
  const find = $('findInput').value;
  const repl = $('replaceInput').value;
  if (!find) return;
  let count = 0;

  currentProject.steps.forEach((s) => {
    if (s.title && s.title.includes(find)) {
      count += s.title.split(find).length - 1;
      s.title = s.title.split(find).join(repl);
    }
    if (s.description && s.description.includes(find)) {
      count += s.description.split(find).length - 1;
      s.description = s.description.split(find).join(repl);
    }
    (s.callouts || []).forEach((c) => {
      if (c.text && c.text.includes(find)) {
        count += c.text.split(find).length - 1;
        c.text = c.text.split(find).join(repl);
      }
    });
  });

  if (count > 0) {
    await saveProject(currentProject);
    renderSteps();
  }
  $('findReplaceModal').hidden = true;
  showToast(`🔎 Replaced ${count} occurrence(s)`);
});

// ---------- Interactive Walkthrough Preview ----------
$('previewGuideBtn').addEventListener('click', () => {
  const realSteps = currentProject.steps.filter((s) => s.type !== 'section');
  if (!realSteps.length) {
    alert('Add at least one step to preview.');
    return;
  }
  const idx = realSteps.findIndex((s) => s.id === selectedStepId);
  walkthroughIndex = Math.max(0, idx);
  renderWalkthroughStep();
  $('walkthroughModal').hidden = false;
});

async function renderWalkthroughStep() {
  const realSteps = currentProject.steps.filter((s) => s.type !== 'section');
  const s = realSteps[walkthroughIndex];
  if (!s) return;

  $('wtGuideTitle').textContent = currentProject.name;
  $('wtProgress').textContent = `Step ${walkthroughIndex + 1} of ${realSteps.length}`;
  $('wtPrevBtn').disabled = walkthroughIndex === 0;
  $('wtNextBtn').disabled = walkthroughIndex === realSteps.length - 1;

  const crit = safeCrit(s.criticality);
  const critHtml = crit !== 'normal'
    ? `<span class="crit-badge crit-${crit}" style="margin-left:8px;">${CRIT_LABELS[crit]}</span>`
    : '';
  const callouts = (s.callouts || [])
    .filter((c) => c.text && c.text.trim())
    .map((c) => {
      const cType = safeCalloutType(c.type);
      return `<div class="callout-item type-${cType}"><strong>${CALLOUT_LABELS[cType]}:</strong> ${escapeHtml(c.text)}</div>`;
    })
    .join('');

  const flatImg = await flattenStepImage(s);
  $('wtBody').innerHTML = `
    <h3>${walkthroughIndex + 1}. ${escapeHtml(s.title)}${critHtml}</h3>
    ${s.description ? `<p>${escapeHtml(s.description)}</p>` : ''}
    ${callouts}
    <img class="walkthrough-img" src="${safeDataUrl(flatImg.dataUrl)}" alt="" />
  `;
}

$('wtPrevBtn').addEventListener('click', () => {
  if (walkthroughIndex > 0) {
    walkthroughIndex--;
    renderWalkthroughStep();
  }
});

$('wtNextBtn').addEventListener('click', () => {
  const realCount = getRealStepCount(currentProject);
  if (walkthroughIndex < realCount - 1) {
    walkthroughIndex++;
    renderWalkthroughStep();
  }
});

$('closeWalkthroughBtn').addEventListener('click', () => {
  $('walkthroughModal').hidden = true;
});

// ---------- Batch Screenshot Importer + Drag & Drop + Clipboard Paste ----------
async function addStepsFromImageFiles(fileList, sourceLabel = 'Imported') {
  const files = Array.from(fileList)
    .filter((f) => f.type.startsWith('image/'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  if (files.length === 0) return;

  for (const file of files) {
    const dataUrl = await fileToWebPDataUrl(file);
    const cleanTitle = file.name && file.name !== 'image.png'
      ? file.name.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' ')
      : `Step ${getRealStepCount(currentProject) + 1}`;
    const step = {
      id: 'step_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      title: cleanTitle || `Step ${getRealStepCount(currentProject) + 1}`,
      description: '',
      criticality: 'normal',
      callouts: [],
      imageDataUrl: dataUrl,
      annotations: []
    };
    currentProject.steps.push(step);
    selectedStepId = step.id;
  }

  await saveProject(currentProject);
  renderProjectSelect();
  renderSteps();
  updatePipCounter();
  showToast(`📷 ${sourceLabel} ${files.length} screenshot(s)`);
}

$('batchImportImagesInput').addEventListener('change', async (e) => {
  await addStepsFromImageFiles(e.target.files, 'Imported');
  e.target.value = '';
});

$('cameraCaptureInput')?.addEventListener('change', async (e) => {
  await addStepsFromImageFiles(e.target.files, 'Captured');
  e.target.value = '';
});

$('mobileImportImagesInput')?.addEventListener('change', async (e) => {
  await addStepsFromImageFiles(e.target.files, 'Imported');
  e.target.value = '';
});

window.addEventListener('paste', async (e) => {
  const items = Array.from(e.clipboardData?.items || []);
  const imageFiles = items
    .filter((item) => item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter(Boolean);

  if (imageFiles.length > 0) {
    e.preventDefault();
    await addStepsFromImageFiles(imageFiles, 'Pasted');
  }
});

sidebar.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) {
    e.preventDefault();
    sidebar.classList.add('file-drop-active');
  }
});

sidebar.addEventListener('dragleave', (e) => {
  if (!sidebar.contains(e.relatedTarget)) {
    sidebar.classList.remove('file-drop-active');
  }
});

sidebar.addEventListener('drop', async (e) => {
  sidebar.classList.remove('file-drop-active');
  if (e.dataTransfer?.files?.length) {
    e.preventDefault();
    await addStepsFromImageFiles(e.dataTransfer.files, 'Dropped');
  }
});

function fileToWebPDataUrl(file) {
  return new Promise((resolve, reject) => {
    const quality = getOptions().captureQuality || 0.9;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const off = document.createElement('canvas');
        off.width = img.naturalWidth;
        off.height = img.naturalHeight;
        off.getContext('2d').drawImage(img, 0, 0);
        resolve(off.toDataURL('image/webp', quality));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ---------- Screen / Desktop App Sharing ----------
$('shareScreenBtn').addEventListener('click', async () => {
  if (mediaStream) {
    stopSharing();
    return;
  }
  try {
    mediaStream = await navigator.mediaDevices.getDisplayMedia({
      video: { cursor: getOptions().captureMode === 'mode3' ? 'never' : 'always' },
      audio: false
    });
    captureVideo.srcObject = mediaStream;
    await captureVideo.play();
    mediaStream.getVideoTracks()[0]?.addEventListener('ended', stopSharing);

    $('shareScreenBtn').textContent = '⏹ Stop Sharing';
    $('shareScreenBtn').classList.replace('btn-primary', 'btn-danger');
    streamStatus.textContent = 'Sharing live';
    streamStatus.classList.add('active');
    document.querySelectorAll('.needs-stream').forEach((el) => {
      el.inert = false;
      el.style.opacity = '1';
      el.style.pointerEvents = 'auto';
    });
  } catch (err) {
    if (err.name !== 'AbortError') alert('Screen capture error: ' + err.message);
  }
});

function stopSharing() {
  stopAutoDetect();
  if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
  $('recordBtn').textContent = '⏺ Record & Scrub';
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  if (pipWindow) {
    pipWindow.close();
    pipWindow = null;
  }
  $('shareScreenBtn').textContent = '🖥️ Share Desktop App / Screen';
  $('shareScreenBtn').classList.replace('btn-danger', 'btn-primary');
  streamStatus.textContent = 'Not sharing';
  streamStatus.classList.remove('active');
  document.querySelectorAll('.needs-stream').forEach((el) => {
    el.inert = true;
    el.style.opacity = '0.5';
    el.style.pointerEvents = 'none';
  });
}

// ---------- Capturing Frames ----------
function grabFrameDataUrl(videoEl = captureVideo) {
  const quality = getOptions().captureQuality || 0.9;
  const off = document.createElement('canvas');
  off.width = videoEl.videoWidth || 1280;
  off.height = videoEl.videoHeight || 720;
  off.getContext('2d').drawImage(videoEl, 0, 0, off.width, off.height);
  return off.toDataURL('image/webp', quality);
}

async function addStepFromVideo(videoEl = captureVideo, titlePrefix = 'Step') {
  if (!videoEl.videoWidth) return;
  const num = getRealStepCount(currentProject) + 1;
  const step = {
    id: 'step_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
    title: `${titlePrefix} ${num}`,
    description: '',
    criticality: 'normal',
    callouts: [],
    imageDataUrl: grabFrameDataUrl(videoEl),
    annotations: []
  };
  currentProject.steps.push(step);
  selectedStepId = step.id;
  await saveProject(currentProject);
  renderProjectSelect();
  renderSteps();
  updatePipCounter();
}

// ---------- Mode 1: Floating Snap Widget (Document PiP) ----------
$('snapNowBtn').addEventListener('click', () => addStepFromVideo());

$('openPipBtn').addEventListener('click', async () => {
  if (!('documentPictureInPicture' in window)) {
    alert('Document Picture-in-Picture is not supported in this browser. Use Chrome, Edge, or Firefox, or click "Snap Step" directly.');
    return;
  }
  if (pipWindow) {
    pipWindow.focus();
    return;
  }
  pipWindow = await window.documentPictureInPicture.requestWindow({ width: 290, height: 155 });
  pipWindow.document.body.innerHTML = `
    <style>
      body { margin:0; font-family:system-ui,sans-serif; background:#0f172a; color:#f8fafc; display:flex; flex-direction:column; justify-content:center; align-items:center; height:100vh; gap:10px; padding:12px; box-sizing:border-box; }
      .row { display:flex; gap:8px; width:100%; }
      button { flex:1; border:none; border-radius:8px; padding:12px; font-weight:700; cursor:pointer; font-size:14px; }
      #pipSnap { background:#2563eb; color:#fff; }
      #pipSnap:hover { background:#1d4ed8; }
      #pipStop { background:#334155; color:#f8fafc; flex:0 0 auto; padding:12px 14px; }
      #pipCount { font-size:12px; color:#94a3b8; }
    </style>
    <div id="pipCount">Steps captured: ${getRealStepCount(currentProject)}</div>
    <div class="row">
      <button id="pipSnap">📸 Snap Step</button>
      <button id="pipStop" title="Stop Sharing">⏹</button>
    </div>
  `;
  pipWindow.document.getElementById('pipSnap').addEventListener('click', () => addStepFromVideo());
  pipWindow.document.getElementById('pipStop').addEventListener('click', stopSharing);
  pipWindow.addEventListener('pagehide', () => { pipWindow = null; });
});

function updatePipCounter() {
  if (pipWindow && !pipWindow.closed) {
    const el = pipWindow.document.getElementById('pipCount');
    if (el) el.textContent = `Steps captured: ${getRealStepCount(currentProject)}`;
  }
}

// ---------- Mode 2A: Auto-Detect Scene Changes ----------
const sensitivityRange = $('sensitivityRange');
sensitivityRange.addEventListener('input', () => {
  $('sensitivityVal').textContent = sensitivityRange.value + '%';
});

$('autoDetectToggle').addEventListener('change', (e) => {
  if (e.target.checked) startAutoDetect();
  else stopAutoDetect();
});

function startAutoDetect() {
  if (autoDetectInterval) {
    clearInterval(autoDetectInterval);
    autoDetectInterval = null;
  }
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = 160;
  diffCanvas.height = 90;
  const dCtx = diffCanvas.getContext('2d', { willReadFrequently: true });
  lastDiffData = null;

  autoDetectInterval = setInterval(() => {
    if (!mediaStream || !captureVideo.videoWidth) return;
    dCtx.drawImage(captureVideo, 0, 0, 160, 90);
    const frame = dCtx.getImageData(0, 0, 160, 90).data;

    if (lastDiffData) {
      let changed = 0;
      const totalPixels = 160 * 90;
      for (let i = 0; i < frame.length; i += 4) {
        const diff =
          Math.abs(frame[i] - lastDiffData[i]) +
          Math.abs(frame[i + 1] - lastDiffData[i + 1]) +
          Math.abs(frame[i + 2] - lastDiffData[i + 2]);
        if (diff > 60) changed++;
      }
      const pct = (changed / totalPixels) * 100;
      const threshold = Number(sensitivityRange.value);
      const now = Date.now();
      if (pct >= threshold && now - lastAutoSnapTime > 1200) {
        lastAutoSnapTime = now;
        addStepFromVideo(captureVideo, 'Auto Step');
      }
    }
    lastDiffData = new Uint8ClampedArray(frame);
  }, 500);
}

function stopAutoDetect() {
  $('autoDetectToggle').checked = false;
  if (autoDetectInterval) {
    clearInterval(autoDetectInterval);
    autoDetectInterval = null;
  }
  lastDiffData = null;
}

// ---------- Mode 2B: Record & Scrub ----------
$('recordBtn').addEventListener('click', () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    $('recordBtn').textContent = '⏺ Record & Scrub';
    return;
  }
  if (!mediaStream) return;
  recordedChunks = [];
  const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  const mime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  mediaRecorder = mime ? new MediaRecorder(mediaStream, { mimeType: mime }) : new MediaRecorder(mediaStream);
  mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recordedChunks.push(e.data); };
  mediaRecorder.onstop = () => {
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    const blob = new Blob(recordedChunks, { type: mediaRecorder?.mimeType || mime || 'video/webm' });
    recordedUrl = URL.createObjectURL(blob);
    $('scrubVideo').src = recordedUrl;
    $('scrubberModal').hidden = false;
  };
  mediaRecorder.start(250);
  $('recordBtn').textContent = '⏹ Stop & Scrub';
});

$('grabScrubFrameBtn').addEventListener('click', async () => {
  const scrubVid = $('scrubVideo');
  if (!scrubVid.videoWidth) {
    $('scrubStatus').textContent = 'Video frame not ready yet.';
    return;
  }
  scrubVid.pause();
  await addStepFromVideo(scrubVid, 'Scrubbed Step');
  $('scrubStatus').textContent = `Added! Total steps: ${getRealStepCount(currentProject)}`;
});

$('closeScrubberBtn').addEventListener('click', () => {
  $('scrubVideo').pause();
  $('scrubberModal').hidden = true;
});

// ---------- Step List, Sections, Search/Filter & Editor ----------
$('stepSearchInput').addEventListener('input', renderSteps);
$('stepCritFilter').addEventListener('change', renderSteps);

$('addBlankStepBtn').addEventListener('click', async () => {
  const off = document.createElement('canvas');
  off.width = 960;
  off.height = 540;
  const oCtx = off.getContext('2d');
  oCtx.fillStyle = '#1e293b';
  oCtx.fillRect(0, 0, 960, 540);
  const step = {
    id: 'step_' + Date.now(),
    title: `Step ${getRealStepCount(currentProject) + 1}`,
    description: '',
    criticality: 'normal',
    callouts: [],
    imageDataUrl: off.toDataURL('image/webp'),
    annotations: []
  };
  currentProject.steps.push(step);
  selectedStepId = step.id;
  await saveProject(currentProject);
  renderProjectSelect();
  renderSteps();
});

$('addSectionBtn').addEventListener('click', async () => {
  const sec = {
    id: 'sec_' + Date.now(),
    type: 'section',
    title: 'New Section',
    collapsed: false
  };
  currentProject.steps.push(sec);
  selectedStepId = sec.id;
  await saveProject(currentProject);
  renderSteps();
});

function renderSteps() {
  stepCount.textContent = getRealStepCount(currentProject);
  stepList.innerHTML = '';

  if (currentProject.steps.length === 0) {
    emptyState.hidden = false;
    stepEditor.hidden = true;
    sectionEditor.hidden = true;
    updateStorageMeter();
    return;
  }

  if (!selectedStepId || !currentProject.steps.some((s) => s.id === selectedStepId)) {
    selectedStepId = currentProject.steps[0].id;
  }

  const query = ($('stepSearchInput').value || '').trim().toLowerCase();
  const critFilter = $('stepCritFilter').value || 'all';

  let runningStepNum = 0;
  let insideCollapsedSection = false;

  currentProject.steps.forEach((item, idx) => {
    if (item.type === 'section') {
      insideCollapsedSection = !!item.collapsed && !query && critFilter === 'all';
      const li = document.createElement('li');
      li.className = 'step-item is-section' + (item.id === selectedStepId ? ' active' : '');
      li.draggable = true;
      li.innerHTML = `
        <button class="icon-btn" data-act="toggle" title="Collapse/Expand">${item.collapsed ? '▸' : '▾'}</button>
        <div class="step-item-info">
          <div class="step-item-title">📁 ${escapeHtml(item.title)}</div>
        </div>
        <div class="step-item-actions">
          <button class="icon-btn" data-act="up" title="Move Up">↑</button>
          <button class="icon-btn" data-act="down" title="Move Down">↓</button>
          <button class="icon-btn" data-act="del" title="Delete">✕</button>
        </div>
      `;
      attachDragAndClickHandlers(li, item, idx);
      stepList.appendChild(li);
      return;
    }

    runningStepNum++;
    if (insideCollapsedSection) return;

    const crit = safeCrit(item.criticality);
    if (critFilter !== 'all' && crit !== critFilter) return;
    if (query) {
      const hay = (
        (item.title || '') + ' ' +
        (item.description || '') + ' ' +
        (item.ocrText || '') + ' ' +
        (item.callouts || []).map((c) => c.text || '').join(' ')
      ).toLowerCase();
      if (!hay.includes(query)) return;
    }

    const critHtml = crit !== 'normal'
      ? `<span class="crit-badge crit-${crit}">${CRIT_LABELS[crit]}</span>`
      : '';

    const li = document.createElement('li');
    li.className = 'step-item' + (item.id === selectedStepId ? ' active' : '');
    li.draggable = true;
    li.innerHTML = `
      <img class="step-thumb" src="${safeDataUrl(item.imageDataUrl)}" alt="" />
      <div class="step-item-info">
        <div class="step-item-title">${runningStepNum}. ${escapeHtml(item.title)}</div>
        ${critHtml}
      </div>
      <div class="step-item-actions">
        <button class="icon-btn" data-act="dup" title="Duplicate Step">⧉</button>
        <button class="icon-btn" data-act="up" title="Move Up">↑</button>
        <button class="icon-btn" data-act="down" title="Move Down">↓</button>
        <button class="icon-btn" data-act="del" title="Delete">✕</button>
      </div>
    `;
    attachDragAndClickHandlers(li, item, idx);
    stepList.appendChild(li);
  });

  loadSelectedStep();
  updateStorageMeter();
}

function attachDragAndClickHandlers(li, item, idx) {
  li.addEventListener('dragstart', (e) => {
    draggedStepIndex = idx;
    li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  li.addEventListener('dragend', () => {
    draggedStepIndex = null;
    li.classList.remove('dragging');
    stepList.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
  });
  li.addEventListener('dragover', (e) => {
    if (draggedStepIndex === null || draggedStepIndex === idx) return;
    e.preventDefault();
    li.classList.add('drag-over');
  });
  li.addEventListener('dragleave', () => li.classList.remove('drag-over'));
  li.addEventListener('drop', async (e) => {
    li.classList.remove('drag-over');
    if (draggedStepIndex === null || draggedStepIndex === idx) return;
    e.preventDefault();
    e.stopPropagation();
    const fromIdx = draggedStepIndex;
    const targetIdx = fromIdx < idx ? idx - 1 : idx;
    const [moved] = currentProject.steps.splice(fromIdx, 1);
    currentProject.steps.splice(targetIdx, 0, moved);
    draggedStepIndex = null;
    await saveProject(currentProject);
    renderSteps();
    showToast('Reordered items');
  });

  li.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act) {
      e.stopPropagation();
      handleStepAction(idx, act);
    } else {
      selectedStepId = item.id;
      renderSteps();
      if (window.innerWidth <= 900) setSidebarOpen(false);
    }
  });
}

async function handleStepAction(idx, act) {
  const arr = currentProject.steps;
  if (act === 'toggle') {
    arr[idx].collapsed = !arr[idx].collapsed;
  } else if (act === 'dup') {
    const copy = JSON.parse(JSON.stringify(arr[idx]));
    copy.id = 'step_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5);
    copy.title = copy.title + ' (Copy)';
    arr.splice(idx + 1, 0, copy);
    selectedStepId = copy.id;
    showToast('⧉ Duplicated step');
  } else if (act === 'up' && idx > 0) {
    [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
  } else if (act === 'down' && idx < arr.length - 1) {
    [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
  } else if (act === 'del') {
    arr.splice(idx, 1);
    selectedStepId = arr[Math.max(0, idx - 1)]?.id || null;
  }
  await saveProject(currentProject);
  renderProjectSelect();
  renderSteps();
}

function getSelectedStep() {
  return currentProject.steps.find((s) => s.id === selectedStepId);
}

function loadSelectedStep() {
  const step = getSelectedStep();
  if (!step) return;
  emptyState.hidden = true;

  if (step.type === 'section') {
    stepEditor.hidden = true;
    sectionEditor.hidden = false;
    sectionTitleInput.value = step.title;
    return;
  }

  sectionEditor.hidden = true;
  stepEditor.hidden = false;
  selectedAnnoIndex = -1;
  updateSelectedAnnoUI();
  stepTitleInput.value = step.title;
  stepCriticalitySelect.value = step.criticality || 'normal';
  stepDescInput.value = step.description;

  if (step.ocrText) {
    $('ocrPreviewBar').hidden = false;
    $('ocrPreviewText').textContent = step.ocrText;
  } else {
    $('ocrPreviewBar').hidden = true;
  }

  renderCallouts(step);

  const img = new Image();
  img.onload = () => {
    activeImage = img;
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    applyCanvasZoom();
    redrawCanvas();
  };
  img.src = step.imageDataUrl;
}

sectionTitleInput.addEventListener('input', () => {
  const sec = getSelectedStep();
  if (!sec || sec.type !== 'section') return;
  sec.title = sectionTitleInput.value;
  scheduleSave();
  const activeTitle = stepList.querySelector('.step-item.active .step-item-title');
  if (activeTitle) activeTitle.textContent = `📁 ${sec.title}`;
});

function applyCanvasZoom() {
  if (!activeImage) return;
  const val = canvasZoomSelect.value;
  if (val === 'fit') {
    canvas.style.maxWidth = '100%';
    canvas.style.maxHeight = '100%';
    canvas.style.width = '';
    canvas.style.height = '';
  } else {
    const scale = parseFloat(val) || 1;
    canvas.style.maxWidth = 'none';
    canvas.style.maxHeight = 'none';
    canvas.style.width = Math.round(activeImage.naturalWidth * scale) + 'px';
    canvas.style.height = Math.round(activeImage.naturalHeight * scale) + 'px';
  }
}

canvasZoomSelect.addEventListener('change', applyCanvasZoom);

stepTitleInput.addEventListener('input', () => {
  const step = getSelectedStep();
  if (!step || step.type === 'section') return;
  step.title = stepTitleInput.value;
  scheduleSave();
  let realNum = 0;
  for (const s of currentProject.steps) {
    if (s.type !== 'section') realNum++;
    if (s.id === step.id) break;
  }
  const activeTitle = stepList.querySelector('.step-item.active .step-item-title');
  if (activeTitle) activeTitle.textContent = `${realNum}. ${step.title}`;
});

stepCriticalitySelect.addEventListener('change', async () => {
  const step = getSelectedStep();
  if (!step) return;
  step.criticality = stepCriticalitySelect.value;
  await saveProject(currentProject);
  renderSteps();
});

stepDescInput.addEventListener('input', () => {
  const step = getSelectedStep();
  if (!step) return;
  step.description = stepDescInput.value;
  scheduleSave();
});

// ---------- Keyboard Shortcuts ----------
window.addEventListener('keydown', async (e) => {
  if (!$('storageSetupModal').hidden) return;

  if (!$('textAnnoModal').hidden) {
    if (e.key === 'Escape') $('cancelTextAnnoBtn').click();
    else if (e.key === 'Enter') $('confirmTextAnnoBtn').click();
    return;
  }

  if (!$('appOptionsModal').hidden) {
    if (e.key === 'Escape') $('closeOptionsBtn').click();
    return;
  }

  if (!$('snippetsModal').hidden) {
    if (e.key === 'Escape') $('closeSnippetsBtn').click();
    return;
  }

  if (!$('findReplaceModal').hidden) {
    if (e.key === 'Escape') $('closeFindReplaceBtn').click();
    return;
  }

  if (!$('scrubberModal').hidden) {
    if (e.key === 'Escape') $('closeScrubberBtn').click();
    return;
  }

  if (!$('guideSettingsModal').hidden) {
    if (e.key === 'Escape') $('closeSettingsBtn').click();
    return;
  }

  if (!$('walkthroughModal').hidden) {
    if (e.key === 'ArrowLeft') $('wtPrevBtn').click();
    else if (e.key === 'ArrowRight') $('wtNextBtn').click();
    else if (e.key === 'Escape') $('closeWalkthroughBtn').click();
    return;
  }

  if (e.key === 'Escape' && !ioDropdownMenu.hidden) {
    ioDropdownMenu.hidden = true;
    return;
  }

  if (e.key === 'Escape' && sidebar?.classList.contains('open')) {
    setSidebarOpen(false);
    return;
  }

  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    const step = getSelectedStep();
    if (step && step.type !== 'section' && step.annotations?.length > 0) {
      step.annotations.pop();
      selectedAnnoIndex = -1;
      await saveProject(currentProject);
      redrawCanvas();
      showToast('↩ Undid last annotation');
    }
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    if (!currentProject.steps.length) return;
    e.preventDefault();
    const idx = currentProject.steps.findIndex((s) => s.id === selectedStepId);
    const nextIdx = e.key === 'ArrowUp' ? Math.max(0, idx - 1) : Math.min(currentProject.steps.length - 1, idx + 1);
    if (nextIdx !== idx) {
      selectedStepId = currentProject.steps[nextIdx].id;
      renderSteps();
    }
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    const step = getSelectedStep();
    if (currentTool === 'move' && step && selectedAnnoIndex >= 0) {
      e.preventDefault();
      step.annotations.splice(selectedAnnoIndex, 1);
      selectedAnnoIndex = -1;
      updateSelectedAnnoUI();
      await saveProject(currentProject);
      redrawCanvas();
      showToast('🧽 Deleted selected annotation');
      return;
    }
    if (e.key === 'Delete') {
      const idx = currentProject.steps.findIndex((s) => s.id === selectedStepId);
      if (idx !== -1 && confirm(`Delete "${currentProject.steps[idx].title}"?`)) {
        await handleStepAction(idx, 'del');
        showToast('🗑️ Deleted item');
      }
    }
  }
});

// ---------- Step Callout Boxes ----------
function renderCallouts(step) {
  calloutList.innerHTML = '';
  const callouts = step.callouts || [];
  callouts.forEach((c, idx) => {
    const cType = safeCalloutType(c.type);
    const row = document.createElement('div');
    row.className = `callout-item type-${cType}`;
    row.innerHTML = `
      <select>
        <option value="info" ${cType === 'info' ? 'selected' : ''}>ℹ️ Info</option>
        <option value="tip" ${cType === 'tip' ? 'selected' : ''}>💡 Tip</option>
        <option value="attention" ${cType === 'attention' ? 'selected' : ''}>⚠️ Attention</option>
        <option value="danger" ${cType === 'danger' ? 'selected' : ''}>🚨 Danger</option>
      </select>
      <input type="text" value="${escapeHtml(c.text)}" placeholder="Enter ${cType} message..." />
      <button class="icon-btn" title="Remove callout">✕</button>
    `;
    const sel = row.querySelector('select');
    const inp = row.querySelector('input');
    const del = row.querySelector('button');

    sel.addEventListener('change', async () => {
      c.type = sel.value;
      row.className = `callout-item type-${c.type}`;
      await saveProject(currentProject);
    });
    inp.addEventListener('input', () => {
      c.text = inp.value;
      scheduleSave();
    });
    del.addEventListener('click', async () => {
      step.callouts.splice(idx, 1);
      await saveProject(currentProject);
      renderCallouts(step);
    });
    calloutList.appendChild(row);
  });
}

document.querySelectorAll('.callout-add-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const step = getSelectedStep();
    if (!step) return;
    if (!step.callouts) step.callouts = [];
    step.callouts.push({ id: 'c_' + Date.now(), type: btn.dataset.type, text: '' });
    await saveProject(currentProject);
    renderCallouts(step);
    const inputs = calloutList.querySelectorAll('input');
    if (inputs.length) inputs[inputs.length - 1].focus();
  });
});

// ---------- In-App Text & Badge Number Modal ----------
function openTextModal(pt, existingIndex = -1, initialText = '', badgeIdx = -1) {
  pendingTextPoint = pt;
  editingTextAnnoIndex = existingIndex;
  editingBadgeIndex = badgeIdx;
  $('textAnnoModalTitle').textContent = badgeIdx >= 0
    ? '🔴 Edit Badge Number'
    : (existingIndex >= 0 ? '💬 Edit Text Label' : '💬 Add Text Label');
  $('textAnnoInput').value = initialText;
  $('textAnnoModal').hidden = false;
  setTimeout(() => {
    $('textAnnoInput').focus();
    $('textAnnoInput').select();
  }, 20);
}

$('confirmTextAnnoBtn').addEventListener('click', async () => {
  const step = getSelectedStep();
  const text = $('textAnnoInput').value.trim();
  $('textAnnoModal').hidden = true;
  if (!step || !text) return;

  if (editingBadgeIndex >= 0 && step.annotations[editingBadgeIndex]) {
    step.annotations[editingBadgeIndex].number = text;
  } else if (editingTextAnnoIndex >= 0 && step.annotations[editingTextAnnoIndex]) {
    step.annotations[editingTextAnnoIndex].text = text;
  } else if (pendingTextPoint) {
    step.annotations.push({
      type: 'text',
      x: pendingTextPoint.x,
      y: pendingTextPoint.y,
      text,
      color: annoColorInput.value || '#38bdf8'
    });
  }
  pendingTextPoint = null;
  editingTextAnnoIndex = -1;
  editingBadgeIndex = -1;
  await saveProject(currentProject);
  redrawCanvas();
});

$('cancelTextAnnoBtn').addEventListener('click', () => {
  pendingTextPoint = null;
  editingTextAnnoIndex = -1;
  editingBadgeIndex = -1;
  $('textAnnoModal').hidden = true;
});

function updateSelectedAnnoUI() {
  const btn = $('editSelectedAnnoBtn');
  if (!btn) return;
  const step = getSelectedStep();
  const a = currentTool === 'move' && step && selectedAnnoIndex >= 0 ? step.annotations?.[selectedAnnoIndex] : null;
  btn.hidden = !(a && (a.type === 'text' || a.type === 'badge'));
}

$('editSelectedAnnoBtn')?.addEventListener('click', () => {
  const step = getSelectedStep();
  const a = step && selectedAnnoIndex >= 0 ? step.annotations?.[selectedAnnoIndex] : null;
  if (!a) return;
  if (a.type === 'text') openTextModal(null, selectedAnnoIndex, a.text, -1);
  else if (a.type === 'badge') openTextModal(null, -1, String(a.number), selectedAnnoIndex);
});

// ---------- Canvas Annotations ----------
document.querySelectorAll('.tool-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tool-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentTool = btn.dataset.tool;
    selectedAnnoIndex = -1;
    updateSelectedAnnoUI();
    canvas.style.cursor = currentTool === 'move' ? 'default' : 'crosshair';
    redrawCanvas();
  });
});

annoColorInput.addEventListener('input', async () => {
  const step = getSelectedStep();
  if (currentTool === 'move' && step && selectedAnnoIndex >= 0) {
    step.annotations[selectedAnnoIndex].color = annoColorInput.value;
    await saveProject(currentProject);
    redrawCanvas();
  }
});

annoSizeSelect.addEventListener('change', async () => {
  const step = getSelectedStep();
  if (currentTool === 'move' && step && selectedAnnoIndex >= 0) {
    step.annotations[selectedAnnoIndex].lineWidth = Number(annoSizeSelect.value);
    await saveProject(currentProject);
    redrawCanvas();
  }
});

$('undoAnnotationBtn').addEventListener('click', async () => {
  const step = getSelectedStep();
  if (!step || step.annotations.length === 0) return;
  step.annotations.pop();
  selectedAnnoIndex = -1;
  updateSelectedAnnoUI();
  await saveProject(currentProject);
  redrawCanvas();
});

$('clearAnnotationsBtn').addEventListener('click', async () => {
  const step = getSelectedStep();
  if (!step) return;
  step.annotations = [];
  selectedAnnoIndex = -1;
  updateSelectedAnnoUI();
  await saveProject(currentProject);
  redrawCanvas();
});

function getCanvasCoords(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * (canvas.width / rect.width),
    y: (e.clientY - rect.top) * (canvas.height / rect.height)
  };
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hitTestAnnotation(a, pt, pad = 0) {
  if (a.type === 'badge') return Math.hypot(pt.x - a.x, pt.y - a.y) <= 22 + pad;
  if (a.type === 'magnify' || a.type === 'cursor') return Math.hypot(pt.x - a.cx, pt.y - a.cy) <= (a.r || 24) + 6 + pad;
  if (a.type === 'rect' || a.type === 'blur') {
    const m = 8 + pad;
    return pt.x >= a.x - m && pt.x <= a.x + a.w + m && pt.y >= a.y - m && pt.y <= a.y + a.h + m;
  }
  if (a.type === 'arrow') return distToSegment(pt.x, pt.y, a.x1, a.y1, a.x2, a.y2) <= 14 + pad;
  if (a.type === 'text') {
    ctx.save();
    ctx.font = 'bold 18px system-ui, sans-serif';
    const w = ctx.measureText(a.text || '').width + 20;
    ctx.restore();
    return pt.x >= a.x - pad && pt.x <= a.x + w + pad && pt.y >= a.y - 18 - pad && pt.y <= a.y + 18 + pad;
  }
  return false;
}

function hitTestHandle(a, pt, pad = 0) {
  if (!a) return null;
  const r = 14 + pad;
  if ((a.type === 'rect' || a.type === 'blur') && Math.hypot(pt.x - (a.x + a.w), pt.y - (a.y + a.h)) <= r) {
    return 'handle-br';
  }
  if (a.type === 'arrow') {
    if (Math.hypot(pt.x - a.x1, pt.y - a.y1) <= r) return 'handle-p1';
    if (Math.hypot(pt.x - a.x2, pt.y - a.y2) <= r) return 'handle-p2';
  }
  if ((a.type === 'magnify' || a.type === 'cursor') && Math.hypot(pt.x - (a.cx + (a.r || 24)), pt.y - a.cy) <= r) {
    return 'handle-r';
  }
  return null;
}

canvas.addEventListener('dblclick', (e) => {
  if (currentTool !== 'move') return;
  const step = getSelectedStep();
  if (!step) return;
  const pt = getCanvasCoords(e);
  for (let i = step.annotations.length - 1; i >= 0; i--) {
    const a = step.annotations[i];
    if (a.type === 'text' && hitTestAnnotation(a, pt)) {
      openTextModal(null, i, a.text, -1);
      return;
    }
    if (a.type === 'badge' && hitTestAnnotation(a, pt)) {
      openTextModal(null, -1, String(a.number), i);
      return;
    }
  }
});

canvas.addEventListener('pointerdown', async (e) => {
  const step = getSelectedStep();
  if (!step || step.type === 'section') return;
  const pt = getCanvasCoords(e);
  const pad = e.pointerType === 'touch' ? 14 : 0;
  const color = annoColorInput.value || '#ef4444';
  const lineWidth = Number(annoSizeSelect.value) || 4;

  if (currentTool === 'move') {
    if (selectedAnnoIndex >= 0 && step.annotations[selectedAnnoIndex]) {
      const h = hitTestHandle(step.annotations[selectedAnnoIndex], pt, pad);
      if (h) {
        moveMode = h;
        lastMovePt = pt;
        moveDirty = false;
        try { canvas.setPointerCapture(e.pointerId); } catch {}
        return;
      }
    }

    selectedAnnoIndex = -1;
    moveMode = null;
    for (let i = step.annotations.length - 1; i >= 0; i--) {
      if (hitTestAnnotation(step.annotations[i], pt, pad)) {
        selectedAnnoIndex = i;
        moveMode = 'drag';
        lastMovePt = pt;
        moveDirty = false;
        const sel = step.annotations[i];
        if (sel.color) annoColorInput.value = sel.color;
        if (sel.lineWidth) annoSizeSelect.value = String(sel.lineWidth);
        try { canvas.setPointerCapture(e.pointerId); } catch {}
        break;
      }
    }
    updateSelectedAnnoUI();
    redrawCanvas();
    return;
  }

  if (currentTool === 'erase') {
    for (let i = step.annotations.length - 1; i >= 0; i--) {
      if (hitTestAnnotation(step.annotations[i], pt, pad)) {
        step.annotations.splice(i, 1);
        await saveProject(currentProject);
        redrawCanvas();
        showToast('🧽 Removed annotation');
        break;
      }
    }
    return;
  }

  if (currentTool === 'badge') {
    const nextNum = getNextBadgeNumber(currentProject, step);
    step.annotations.push({ type: 'badge', x: pt.x, y: pt.y, number: nextNum, color, lineWidth });
    await saveProject(currentProject);
    redrawCanvas();
    return;
  }

  if (currentTool === 'text') {
    openTextModal(pt);
    return;
  }

  isDrawing = true;
  dragStart = pt;
  draftAnnotation = null;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
});

canvas.addEventListener('pointermove', (e) => {
  const pt = getCanvasCoords(e);

  if (currentTool === 'move' && moveMode && selectedAnnoIndex >= 0) {
    const step = getSelectedStep();
    const a = step?.annotations[selectedAnnoIndex];
    if (!a) return;

    const dx = pt.x - lastMovePt.x;
    const dy = pt.y - lastMovePt.y;
    lastMovePt = pt;
    moveDirty = true;

    if (moveMode === 'drag') {
      if ('x' in a) a.x += dx;
      if ('y' in a) a.y += dy;
      if ('x1' in a) { a.x1 += dx; a.x2 += dx; }
      if ('y1' in a) { a.y1 += dy; a.y2 += dy; }
      if ('cx' in a) { a.cx += dx; a.cy += dy; }
    } else if (moveMode === 'handle-br') {
      a.w = Math.max(12, pt.x - a.x);
      a.h = Math.max(12, pt.y - a.y);
    } else if (moveMode === 'handle-p1') {
      a.x1 = pt.x;
      a.y1 = pt.y;
    } else if (moveMode === 'handle-p2') {
      a.x2 = pt.x;
      a.y2 = pt.y;
    } else if (moveMode === 'handle-r') {
      a.r = Math.max(a.type === 'cursor' ? 12 : 25, Math.hypot(pt.x - a.cx, pt.y - a.cy));
    }
    redrawCanvas();
    return;
  }

  if (!isDrawing) return;
  const color = annoColorInput.value || '#ef4444';
  const lineWidth = Number(annoSizeSelect.value) || 4;

  if (currentTool === 'rect' || currentTool === 'blur' || currentTool === 'crop') {
    draftAnnotation = {
      type: currentTool,
      x: Math.min(dragStart.x, pt.x),
      y: Math.min(dragStart.y, pt.y),
      w: Math.abs(pt.x - dragStart.x),
      h: Math.abs(pt.y - dragStart.y),
      color,
      lineWidth,
      redactStyle: currentTool === 'blur' ? (getOptions().redactStyle || 'blur') : undefined
    };
  } else if (currentTool === 'arrow') {
    draftAnnotation = { type: 'arrow', x1: dragStart.x, y1: dragStart.y, x2: pt.x, y2: pt.y, color, lineWidth };
  } else if (currentTool === 'magnify') {
    const r = Math.max(35, Math.hypot(pt.x - dragStart.x, pt.y - dragStart.y));
    draftAnnotation = { type: 'magnify', cx: dragStart.x, cy: dragStart.y, r, zoom: 2, color, lineWidth };
  }
  redrawCanvas();
});

window.addEventListener('pointerup', async () => {
  if (currentTool === 'move' && moveMode) {
    moveMode = null;
    if (moveDirty) {
      moveDirty = false;
      await saveProject(currentProject);
    }
    return;
  }

  if (!isDrawing) return;
  isDrawing = false;
  const step = getSelectedStep();
  if (!step || !draftAnnotation) {
    draftAnnotation = null;
    return;
  }

  if (draftAnnotation.type === 'crop') {
    const { x, y, w, h } = draftAnnotation;
    draftAnnotation = null;
    if (activeImage) {
      const x1 = Math.max(0, Math.round(x));
      const y1 = Math.max(0, Math.round(y));
      const x2 = Math.min(activeImage.naturalWidth, Math.round(x + w));
      const y2 = Math.min(activeImage.naturalHeight, Math.round(y + h));
      const cw = x2 - x1;
      const ch = y2 - y1;
      if (cw > 20 && ch > 20) {
        const off = document.createElement('canvas');
        off.width = cw;
        off.height = ch;
        off.getContext('2d').drawImage(activeImage, x1, y1, cw, ch, 0, 0, cw, ch);
        const quality = getOptions().captureQuality || 0.9;
        step.imageDataUrl = off.toDataURL('image/webp', quality);
        step.annotations = step.annotations.filter((a) => {
          if ('x' in a && 'w' in a) {
            a.x -= x1;
            a.y -= y1;
            return a.x + a.w > 0 && a.y + a.h > 0 && a.x < cw && a.y < ch;
          }
          if ('x' in a && 'y' in a) {
            a.x -= x1;
            a.y -= y1;
            return a.x >= -24 && a.y >= -24 && a.x <= cw + 24 && a.y <= ch + 24;
          }
          if ('x1' in a) {
            a.x1 -= x1;
            a.x2 -= x1;
            a.y1 -= y1;
            a.y2 -= y1;
            return !(Math.max(a.x1, a.x2) < 0 || Math.min(a.x1, a.x2) > cw || Math.max(a.y1, a.y2) < 0 || Math.min(a.y1, a.y2) > ch);
          }
          if ('cx' in a) {
            a.cx -= x1;
            a.cy -= y1;
            return a.cx + a.r > 0 && a.cy + a.r > 0 && a.cx - a.r < cw && a.cy - a.r < ch;
          }
          return true;
        });
        await saveProject(currentProject);
        renderSteps();
        showToast('✂️ Cropped screenshot');
      } else {
        redrawCanvas();
      }
    }
    return;
  }

  step.annotations.push(draftAnnotation);
  draftAnnotation = null;
  await saveProject(currentProject);
  redrawCanvas();
});

function redrawCanvas() {
  if (!activeImage) return;
  const selIdx = currentTool === 'move' ? selectedAnnoIndex : -1;
  renderStepToContext(ctx, activeImage, getSelectedStep()?.annotations || [], draftAnnotation, selIdx);
}

function drawHandle(targetCtx, x, y) {
  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.arc(x, y, 7, 0, Math.PI * 2);
  targetCtx.fillStyle = '#38bdf8';
  targetCtx.fill();
  targetCtx.lineWidth = 2;
  targetCtx.strokeStyle = '#0f172a';
  targetCtx.stroke();
  targetCtx.restore();
}

function renderStepToContext(targetCtx, img, annotations, draft = null, selIdx = -1) {
  targetCtx.clearRect(0, 0, img.naturalWidth, img.naturalHeight);
  targetCtx.drawImage(img, 0, 0);
  const all = draft ? [...annotations, draft] : annotations;

  all.forEach((a, idx) => {
    const color = a.color || '#ef4444';
    const lw = a.lineWidth || 4;
    targetCtx.save();

    if (a.type === 'crop') {
      targetCtx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      targetCtx.beginPath();
      targetCtx.rect(0, 0, img.naturalWidth, img.naturalHeight);
      targetCtx.rect(a.x, a.y, a.w, a.h);
      targetCtx.fill('evenodd');
      targetCtx.strokeStyle = '#38bdf8';
      targetCtx.lineWidth = 2;
      targetCtx.setLineDash([6, 4]);
      targetCtx.strokeRect(a.x, a.y, a.w, a.h);
    } else if (a.type === 'magnify') {
      targetCtx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      targetCtx.shadowBlur = 14;
      targetCtx.beginPath();
      targetCtx.arc(a.cx, a.cy, a.r, 0, Math.PI * 2);
      targetCtx.fillStyle = '#0f172a';
      targetCtx.fill();
      targetCtx.shadowBlur = 0;
      targetCtx.clip();

      targetCtx.translate(a.cx, a.cy);
      targetCtx.scale(a.zoom || 2, a.zoom || 2);
      targetCtx.drawImage(img, -a.cx, -a.cy);
      targetCtx.restore();

      targetCtx.save();
      targetCtx.beginPath();
      targetCtx.arc(a.cx, a.cy, a.r, 0, Math.PI * 2);
      targetCtx.lineWidth = lw;
      targetCtx.strokeStyle = color;
      targetCtx.stroke();
    } else if (a.type === 'blur' && a.w > 2 && a.h > 2) {
      if (a.redactStyle === 'solid') {
        targetCtx.fillStyle = '#000000';
        targetCtx.fillRect(a.x, a.y, a.w, a.h);
      } else {
        targetCtx.beginPath();
        targetCtx.rect(a.x, a.y, a.w, a.h);
        targetCtx.clip();
        targetCtx.filter = 'blur(14px)';
        targetCtx.drawImage(img, 0, 0);
        targetCtx.filter = 'none';
        targetCtx.strokeStyle = 'rgba(255,255,255,0.4)';
        targetCtx.lineWidth = 2;
        targetCtx.strokeRect(a.x, a.y, a.w, a.h);
      }
    } else if (a.type === 'rect') {
      targetCtx.strokeStyle = color;
      targetCtx.lineWidth = lw;
      targetCtx.strokeRect(a.x, a.y, a.w, a.h);
    } else if (a.type === 'arrow') {
      const headlen = 14 + lw;
      const angle = Math.atan2(a.y2 - a.y1, a.x2 - a.x1);
      targetCtx.strokeStyle = color;
      targetCtx.fillStyle = color;
      targetCtx.lineWidth = lw + 1;
      targetCtx.beginPath();
      targetCtx.moveTo(a.x1, a.y1);
      targetCtx.lineTo(a.x2, a.y2);
      targetCtx.stroke();
      targetCtx.beginPath();
      targetCtx.moveTo(a.x2, a.y2);
      targetCtx.lineTo(a.x2 - headlen * Math.cos(angle - Math.PI / 6), a.y2 - headlen * Math.sin(angle - Math.PI / 6));
      targetCtx.lineTo(a.x2 - headlen * Math.cos(angle + Math.PI / 6), a.y2 - headlen * Math.sin(angle + Math.PI / 6));
      targetCtx.closePath();
      targetCtx.fill();
    } else if (a.type === 'cursor') {
      const r = a.r || 24;
      const col = a.color || '#facc15';
      const strokeW = a.lineWidth || 3;
      targetCtx.beginPath();
      targetCtx.arc(a.cx, a.cy, r, 0, Math.PI * 2);
      targetCtx.globalAlpha = 0.35;
      targetCtx.fillStyle = col;
      targetCtx.fill();
      targetCtx.globalAlpha = 0.95;
      targetCtx.shadowColor = 'rgba(0, 0, 0, 0.35)';
      targetCtx.shadowBlur = 6;
      targetCtx.lineWidth = strokeW;
      targetCtx.strokeStyle = col;
      targetCtx.stroke();
    } else if (a.type === 'badge') {
      targetCtx.beginPath();
      targetCtx.arc(a.x, a.y, 18, 0, Math.PI * 2);
      targetCtx.fillStyle = color;
      targetCtx.fill();
      targetCtx.lineWidth = 3;
      targetCtx.strokeStyle = '#ffffff';
      targetCtx.stroke();
      targetCtx.fillStyle = '#ffffff';
      targetCtx.font = 'bold 18px system-ui, sans-serif';
      targetCtx.textAlign = 'center';
      targetCtx.textBaseline = 'middle';
      targetCtx.fillText(String(a.number), a.x, a.y + 1);
    } else if (a.type === 'text') {
      targetCtx.font = 'bold 18px system-ui, sans-serif';
      const padX = 10;
      const metrics = targetCtx.measureText(a.text);
      const boxW = metrics.width + padX * 2;
      const boxH = 32;
      targetCtx.fillStyle = '#0f172a';
      targetCtx.strokeStyle = a.color || '#38bdf8';
      targetCtx.lineWidth = 2;
      targetCtx.beginPath();
      targetCtx.roundRect(a.x, a.y - boxH / 2, boxW, boxH, 6);
      targetCtx.fill();
      targetCtx.stroke();
      targetCtx.fillStyle = '#f8fafc';
      targetCtx.textBaseline = 'middle';
      targetCtx.fillText(a.text, a.x + padX, a.y + 1);
    }
    targetCtx.restore();

    if (idx === selIdx) {
      targetCtx.save();
      targetCtx.strokeStyle = '#38bdf8';
      targetCtx.lineWidth = 2;
      targetCtx.setLineDash([5, 4]);
      if (a.type === 'rect' || a.type === 'blur') {
        targetCtx.strokeRect(a.x - 4, a.y - 4, a.w + 8, a.h + 8);
        drawHandle(targetCtx, a.x + a.w, a.y + a.h);
      } else if (a.type === 'badge') {
        targetCtx.beginPath();
        targetCtx.arc(a.x, a.y, 23, 0, Math.PI * 2);
        targetCtx.stroke();
      } else if (a.type === 'magnify' || a.type === 'cursor') {
        const r = a.r || 24;
        targetCtx.beginPath();
        targetCtx.arc(a.cx, a.cy, r + 5, 0, Math.PI * 2);
        targetCtx.stroke();
        drawHandle(targetCtx, a.cx + r, a.cy);
      } else if (a.type === 'arrow') {
        drawHandle(targetCtx, a.x1, a.y1);
        drawHandle(targetCtx, a.x2, a.y2);
      } else if (a.type === 'text') {
        targetCtx.font = 'bold 18px system-ui, sans-serif';
        const w = targetCtx.measureText(a.text || '').width + 20;
        targetCtx.strokeRect(a.x - 4, a.y - 20, w + 8, 40);
      }
      targetCtx.restore();
    }
  });
}

function flattenStepImage(step, format = 'image/webp', quality = 0.92) {
  return new Promise((resolve) => {
    const src = safeDataUrl(step.imageDataUrl);
    if (!src) {
      return resolve({ dataUrl: '', width: 1280, height: 720 });
    }
    const img = new Image();
    img.onload = () => {
      if (format === 'image/webp' && (!step.annotations || step.annotations.length === 0)) {
        return resolve({ dataUrl: src, width: img.naturalWidth, height: img.naturalHeight });
      }
      const off = document.createElement('canvas');
      off.width = img.naturalWidth;
      off.height = img.naturalHeight;
      renderStepToContext(off.getContext('2d'), img, step.annotations || [], null, -1);
      resolve({
        dataUrl: off.toDataURL(format, quality),
        width: img.naturalWidth,
        height: img.naturalHeight
      });
    };
    img.onerror = () => resolve({ dataUrl: src, width: 1280, height: 720 });
    img.src = src;
  });
}

// ---------- Guide Exports (HTML, Word .docx, PowerPoint .pptx, ZIP Markdown, Print/PDF) ----------
function renderCalloutsHtml(step) {
  return (step.callouts || [])
    .filter((c) => c.text && c.text.trim())
    .map((c) => {
      const cType = safeCalloutType(c.type);
      return `<div class="callout callout-${cType}"><strong>${CALLOUT_LABELS[cType]}:</strong> ${escapeHtml(c.text)}</div>`;
    })
    .join('');
}

function buildSopHeaderHtml(isPrint = false) {
  const brand = getBranding();
  const brandColor = safeHexColor(brand.color);
  const logoUrl = safeDataUrl(brand.logoDataUrl);
  const meta = currentProject.meta || {};
  const prereqLines = (meta.prerequisites || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const dateStr = new Date(currentProject.updatedAt || Date.now()).toLocaleDateString();

  const brandBar = (brand.name || logoUrl)
    ? `<div class="${isPrint ? 'print-brand-header' : 'brand-header'}" style="border-bottom: 3px solid ${brandColor}; display:flex; align-items:center; gap:12px; padding-bottom:10px; margin-bottom:16px;">
         ${logoUrl ? `<img src="${logoUrl}" style="max-height:40px;" />` : ''}
         ${brand.name ? `<strong style="font-size:1.1rem; color:${brandColor};">${escapeHtml(brand.name)}</strong>` : ''}
       </div>`
    : '';

  const metaLine = (meta.author || meta.summary)
    ? `<div class="${isPrint ? 'print-meta' : 'doc-meta'}">
         ${meta.summary ? `<p style="margin:4px 0 8px; font-size:1.05rem;">${escapeHtml(meta.summary)}</p>` : ''}
         <small style="color:#64748b;">${meta.author ? `Author: ${escapeHtml(meta.author)} • ` : ''}Updated: ${dateStr}</small>
       </div>`
    : '';

  const prereqHtml = prereqLines.length
    ? `<div class="${isPrint ? 'print-prereqs' : 'prereqs'}"><strong>Prerequisites:</strong><ul style="margin:6px 0 0; padding-left:20px;">${prereqLines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul></div>`
    : '';

  let tocHtml = '';
  if (meta.includeToc !== false && currentProject.steps.length > 0) {
    let n = 0;
    const items = currentProject.steps.map((s) => {
      if (s.type === 'section') {
        return `<li style="list-style:none; margin-top:8px; font-weight:700;">📁 ${escapeHtml(s.title)}</li>`;
      }
      n++;
      const sCrit = safeCrit(s.criticality);
      const crit = sCrit !== 'normal' ? ` <strong>[${CRIT_LABELS[sCrit]}]</strong>` : '';
      return `<li><a href="#step-${n}" style="color:${brandColor}; text-decoration:none;">${n}. ${escapeHtml(s.title)}</a>${crit}</li>`;
    }).join('');
    tocHtml = `<div class="${isPrint ? 'print-toc' : 'toc'}"><strong>Table of Contents</strong><ul style="margin:6px 0 0; padding-left:18px; list-style:none;">${items}</ul></div>`;
  }

  return `${brandBar}<h1>${escapeHtml(currentProject.name)}</h1>${metaLine}${prereqHtml}${tocHtml}`;
}

$('exportHtmlBtn').addEventListener('click', async () => {
  const brand = getBranding();
  const brandColor = safeHexColor(brand.color);
  const meta = currentProject.meta || {};
  const useChecklist = !!meta.includeChecklist;

  let n = 0;
  const blocks = [];
  for (const s of currentProject.steps) {
    if (s.type === 'section') {
      blocks.push(`<h2 class="section-heading" style="border-bottom:2px solid ${brandColor}; padding-bottom:6px; margin-top:36px;">📁 ${escapeHtml(s.title)}</h2>`);
      continue;
    }
    n++;
    const flat = await flattenStepImage(s);
    const crit = safeCrit(s.criticality);
    blocks.push(`
      <div class="step" id="step-${n}">
        <h2 style="border-left:4px solid ${brandColor}; padding-left:10px;">
          ${useChecklist ? `<input type="checkbox" class="step-check" data-step="${n}" />` : ''}
          ${n}. ${escapeHtml(s.title)}${crit !== 'normal' ? `<span class="crit crit-${crit}">${CRIT_LABELS[crit]}</span>` : ''}
        </h2>
        ${s.description ? `<p>${escapeHtml(s.description)}</p>` : ''}
        ${renderCalloutsHtml(s)}
        <img src="${safeDataUrl(flat.dataUrl)}" />
      </div>
    `);
  }

  const checklistKey = JSON.stringify('stepsnap_check_' + currentProject.id).replace(/</g, '\\u003c');
  const checklistScript = useChecklist ? `
  <script>
    const KEY = ${checklistKey};
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch {}
    document.querySelectorAll('.step-check').forEach(cb => {
      cb.checked = !!saved[cb.dataset.step];
      if (cb.checked) cb.closest('.step').classList.add('done');
      cb.addEventListener('change', () => {
        saved[cb.dataset.step] = cb.checked;
        try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {}
        cb.closest('.step').classList.toggle('done', cb.checked);
      });
    });
  </script>` : '';

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${escapeHtml(currentProject.name)}</title>
  <style>
    body{font-family:system-ui,sans-serif;max-width:900px;margin:40px auto;padding:0 20px;line-height:1.6;color:#1e293b}
    h1{margin-bottom:6px; color:#0f172a}
    .prereqs,.toc{background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 18px;margin:16px 0}
    .step{margin-bottom:40px;padding-bottom:24px;border-bottom:1px solid #e2e8f0; transition: opacity 0.2s}
    .step p{white-space:pre-wrap}
    .step.done{opacity:0.55}
    .step-check{width:18px;height:18px;margin-right:10px;vertical-align:middle;cursor:pointer}
    .crit{font-size:12px;font-weight:700;padding:2px 8px;border-radius:4px;margin-left:8px;vertical-align:middle}
    .crit-critical{background:#fee2e2;color:#991b1b}.crit-important{background:#fef3c7;color:#92400e}.crit-optional{background:#f1f5f9;color:#475569}
    .callout{padding:10px 14px;margin:10px 0;border-left:4px solid;border-radius:6px}
    .callout-info{border-color:#3b82f6;background:#eff6ff}.callout-tip{border-color:#10b981;background:#ecfdf5}
    .callout-attention{border-color:#f59e0b;background:#fffbeb}.callout-danger{border-color:#ef4444;background:#fef2f2}
    img{max-width:100%;border-radius:8px;border:1px solid #cbd5e1;margin-top:10px}
  </style></head>
  <body>${buildSopHeaderHtml(false)}${blocks.join('')}${checklistScript}</body></html>`;
  downloadBlob(new Blob([html], { type: 'text/html' }), `${slugify(currentProject.name)}.html`);
});

$('exportMdBtn').addEventListener('click', async () => {
  const mdAlertMap = { info: 'NOTE', tip: 'TIP', attention: 'WARNING', danger: 'CAUTION' };
  const meta = currentProject.meta || {};
  const brand = getBranding();
  const zipFiles = [];

  let header = `# ${currentProject.name}\n\n`;
  if (brand.name) header += `**Organization:** ${brand.name}  \n`;
  if (meta.author) header += `**Author:** ${meta.author}  \n`;
  if (meta.summary) header += `\n${meta.summary}\n`;
  if (meta.prerequisites) {
    header += `\n### Prerequisites\n` + meta.prerequisites.split('\n').filter((l) => l.trim()).map((l) => `- ${l.trim()}`).join('\n') + '\n';
  }
  if (meta.includeToc !== false && currentProject.steps.length) {
    let n = 0;
    header += `\n### Table of Contents\n` + currentProject.steps.map((s) => s.type === 'section' ? `- **${s.title}**` : `  ${++n}. ${s.title}`).join('\n') + '\n';
  }

  const stepBlocks = [];
  let n = 0;
  for (const s of currentProject.steps) {
    if (s.type === 'section') {
      stepBlocks.push(`# ${s.title}\n`);
      continue;
    }
    n++;
    const flat = await flattenStepImage(s);
    const ext = flat.dataUrl.startsWith('data:image/png') ? 'png' : 'webp';
    const imgPath = `images/step-${n}.${ext}`;
    if (flat.dataUrl) {
      zipFiles.push({ name: imgPath, data: dataUrlToUint8Array(flat.dataUrl) });
    }

    const sCrit = safeCrit(s.criticality);
    const crit = sCrit !== 'normal' ? ` **[${CRIT_LABELS[sCrit]}]**` : '';
    const callouts = (s.callouts || [])
      .filter((c) => c.text && c.text.trim())
      .map((c) => `> [!${mdAlertMap[safeCalloutType(c.type)] || 'NOTE'}]\n> ${c.text}\n`)
      .join('\n');

    stepBlocks.push(`## ${n}. ${s.title}${crit}\n\n${s.description ? s.description + '\n\n' : ''}${callouts ? callouts + '\n' : ''}${flat.dataUrl ? `![Step ${n}](./${imgPath})\n` : ''}`);
  }

  const mdContent = header + '\n---\n\n' + stepBlocks.join('\n');
  zipFiles.unshift({ name: 'guide.md', data: new TextEncoder().encode(mdContent) });

  const zipBlob = createZipBlob(zipFiles);
  downloadBlob(zipBlob, `${slugify(currentProject.name)}-markdown.zip`);
  showToast('📦 Exported guide.md + images/ (.zip)');
});

$('printPdfBtn').addEventListener('click', async () => {
  const container = $('printContainer');
  const opts = getOptions();
  container.classList.toggle('page-break-steps', !!opts.printPageBreakPerStep);

  let n = 0;
  const blocks = [];
  for (const s of currentProject.steps) {
    if (s.type === 'section') {
      blocks.push(`<h2 class="print-section-heading">📁 ${escapeHtml(s.title)}</h2>`);
      continue;
    }
    n++;
    const crit = safeCrit(s.criticality);
    const critHtml = crit !== 'normal'
      ? `<span class="print-crit print-crit-${crit}">${CRIT_LABELS[crit]}</span>`
      : '';
    const callouts = (s.callouts || [])
      .filter((c) => c.text && c.text.trim())
      .map((c) => {
        const cType = safeCalloutType(c.type);
        return `<div class="print-callout print-callout-${cType}"><strong>${CALLOUT_LABELS[cType]}:</strong> ${escapeHtml(c.text)}</div>`;
      })
      .join('');
    const flat = await flattenStepImage(s);
    blocks.push(`
      <div class="print-step" id="step-${n}">
        <h2>${n}. ${escapeHtml(s.title)}${critHtml}</h2>
        ${s.description ? `<p>${escapeHtml(s.description)}</p>` : ''}
        ${callouts}
        <img src="${safeDataUrl(flat.dataUrl)}" />
      </div>
    `);
  }
  container.innerHTML = buildSopHeaderHtml(true) + blocks.join('');
  window.print();
});

// ---------- Zero-Dependency Word (.docx) Exporter ----------
function xmlEsc(str) {
  return String(str || '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

$('exportDocxBtn').addEventListener('click', async () => {
  showToast('📄 Building Word (.docx)...');
  const enc = new TextEncoder();
  const meta = currentProject.meta || {};
  const brand = getBranding();
  const brandHex = safeHexColor(brand.color).replace('#', '').toUpperCase();
  const mediaFiles = [];
  const relsXml = [];
  const bodyParagraphs = [];

  const addPara = (text, opts = {}) => {
    const sz = opts.size ? `<w:sz w:val="${opts.size}"/>` : '';
    const b = opts.bold ? '<w:b/>' : '';
    const col = opts.color ? `<w:color w:val="${safeHexColor(opts.color).replace('#', '').toUpperCase()}"/>` : '';
    const space = opts.spaceAfter ?? 120;
    const runs = String(text || '')
      .split(/\r?\n/)
      .map((line) => `<w:r><w:rPr>${b}${sz}${col}</w:rPr><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r>`)
      .join('<w:r><w:br/></w:r>');
    bodyParagraphs.push(`<w:p><w:pPr><w:spacing w:after="${space}"/></w:pPr>${runs}</w:p>`);
  };

  addPara(currentProject.name, { size: 44, bold: true, color: `#${brandHex}`, spaceAfter: 160 });
  if (brand.name) addPara(`Organization: ${brand.name}`, { size: 20, bold: true, spaceAfter: 60 });
  if (meta.author) addPara(`Author: ${meta.author}`, { size: 20, spaceAfter: 60 });
  if (meta.summary) addPara(meta.summary, { size: 22, spaceAfter: 160 });
  if (meta.prerequisites) {
    addPara('Prerequisites:', { size: 24, bold: true, spaceAfter: 60 });
    meta.prerequisites.split('\n').filter((l) => l.trim()).forEach((l) => addPara(`• ${l.trim()}`, { size: 20, spaceAfter: 40 }));
  }

  let n = 0;
  let imgId = 0;
  for (const s of currentProject.steps) {
    if (s.type === 'section') {
      addPara(s.title, { size: 32, bold: true, color: `#${brandHex}`, spaceAfter: 140 });
      continue;
    }
    n++;
    const sCrit = safeCrit(s.criticality);
    const crit = sCrit !== 'normal' ? ` [${CRIT_LABELS[sCrit]}]` : '';
    addPara(`${n}. ${s.title}${crit}`, { size: 28, bold: true, spaceAfter: 80 });
    if (s.description) addPara(s.description, { size: 22, spaceAfter: 80 });
    (s.callouts || []).filter((c) => c.text && c.text.trim()).forEach((c) => {
      const cType = safeCalloutType(c.type);
      addPara(`${CALLOUT_LABELS[cType]}: ${c.text}`, { size: 20, bold: true, spaceAfter: 80 });
    });

    const flat = await flattenStepImage(s, 'image/jpeg', 0.9);
    if (!flat.dataUrl) continue;
    imgId++;
    const filename = `image${imgId}.jpg`;
    mediaFiles.push({ name: `word/media/${filename}`, data: dataUrlToUint8Array(flat.dataUrl) });
    relsXml.push(`<Relationship Id="rId${imgId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${filename}"/>`);

    const maxCx = 5943600;
    const ratio = flat.height / (flat.width || 1);
    const cx = maxCx;
    const cy = Math.round(maxCx * ratio);

    bodyParagraphs.push(`
      <w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r><w:drawing>
        <wp:inline distT="0" distB="0" distL="0" distR="0">
          <wp:extent cx="${cx}" cy="${cy}"/>
          <wp:docPr id="${imgId}" name="Step ${n}"/>
          <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
            <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:nvPicPr><pic:cNvPr id="${imgId}" name="${filename}"/><pic:cNvPicPr/></pic:nvPicPr>
                <pic:blipFill><a:blip r:embed="rId${imgId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
                <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
              </pic:pic>
            </a:graphicData>
          </a:graphic>
        </wp:inline>
      </w:drawing></w:r></w:p>
    `);
  }

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Default Extension="jpg" ContentType="image/jpeg"/>
    <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  </Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  </Relationships>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsXml.join('')}</Relationships>`;

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
    <w:body>${bodyParagraphs.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body>
  </w:document>`;

  const zipBlob = createZipBlob([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRels) },
    { name: 'word/document.xml', data: enc.encode(docXml) },
    ...mediaFiles
  ]);
  downloadBlob(zipBlob, `${slugify(currentProject.name)}.docx`);
  showToast('📄 Exported Word (.docx)');
});

// ---------- Zero-Dependency PowerPoint (.pptx) Exporter ----------
$('exportPptxBtn').addEventListener('click', async () => {
  showToast('📊 Building PowerPoint (.pptx)...');
  const enc = new TextEncoder();
  const meta = currentProject.meta || {};
  const brand = getBranding();
  const files = [];
  const slideOverrides = [];
  const presRels = [];
  const slideIds = [];

  const slideW = 12192000;
  const slideH = 6858000;

  const brandHex = safeHexColor(brand.color).replace('#', '').toUpperCase();
  const grpSpPr = '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

  const makeTextShape = (id, x, y, cx, cy, text, fontSize = 2000, bold = false, color = '1E293B') => {
    const safeCol = safeHexColor('#' + String(color || '').replace('#', ''), '#1E293B').replace('#', '').toUpperCase();
    const paras = String(text || '')
      .split(/\r?\n/)
      .map((line) => `<a:p><a:r><a:rPr lang="en-US" sz="${fontSize}" b="${bold ? '1' : '0'}"><a:solidFill><a:srgbClr val="${safeCol}"/></a:solidFill></a:rPr><a:t>${xmlEsc(line)}</a:t></a:r></a:p>`)
      .join('');
    return `
    <p:sp>
      <p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      <p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${paras}</p:txBody>
    </p:sp>`;
  };

  let slideNum = 1;
  const subtitle = [meta.summary, meta.author ? `Author: ${meta.author}` : '', brand.name].filter(Boolean).join(' • ');
  const titleSlideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
    <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${grpSpPr}
      ${makeTextShape(2, 914400, 2100000, 10363200, 1200000, currentProject.name, 4400, true, brandHex)}
      ${subtitle ? makeTextShape(3, 914400, 3400000, 10363200, 900000, subtitle, 2000, false, '475569') : ''}
    </p:spTree></p:cSld>
    <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
  </p:sld>`;

  files.push({ name: `ppt/slides/slide1.xml`, data: enc.encode(titleSlideXml) });
  files.push({ name: `ppt/slides/_rels/slide1.xml.rels`, data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`) });
  slideOverrides.push(`<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
  presRels.push(`<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>`);
  slideIds.push(`<p:sldId id="256" r:id="rId5"/>`);

  let stepNum = 0;
  let imgCount = 0;
  for (const s of currentProject.steps) {
    if (s.type === 'section') {
      slideNum++;
      const secXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${grpSpPr}
          ${makeTextShape(2, 914400, 2600000, 10363200, 1400000, s.title, 4000, true, brandHex)}
        </p:spTree></p:cSld>
        <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
      </p:sld>`;
      files.push({ name: `ppt/slides/slide${slideNum}.xml`, data: enc.encode(secXml) });
      files.push({
        name: `ppt/slides/_rels/slide${slideNum}.xml.rels`,
        data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`)
      });
      slideOverrides.push(`<Override PartName="/ppt/slides/slide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
      const rId = `rId${slideNum + 4}`;
      presRels.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slideNum}.xml"/>`);
      slideIds.push(`<p:sldId id="${255 + slideNum}" r:id="${rId}"/>`);
      continue;
    }
    stepNum++;
    slideNum++;

    const flat = await flattenStepImage(s, 'image/jpeg', 0.9);
    const hasImg = !!flat.dataUrl;
    let imgName = '';
    if (hasImg) {
      imgCount++;
      imgName = `image${imgCount}.jpg`;
      files.push({ name: `ppt/media/${imgName}`, data: dataUrlToUint8Array(flat.dataUrl) });
    }

    const maxW = 10900000;
    const maxH = 4700000;
    const scale = Math.min(maxW / (flat.width || 1280), maxH / (flat.height || 720));
    const cx = Math.round((flat.width || 1280) * scale);
    const cy = Math.round((flat.height || 720) * scale);
    const imgX = Math.round((slideW - cx) / 2);
    const imgY = 1850000;

    const sCrit = safeCrit(s.criticality);
    const crit = sCrit !== 'normal' ? ` [${CRIT_LABELS[sCrit]}]` : '';
    const notes = [s.description, ...(s.callouts || []).filter((c) => c.text && c.text.trim()).map((c) => `${CALLOUT_LABELS[safeCalloutType(c.type)]}: ${c.text}`)].filter(Boolean).join('\n');

    const picXml = hasImg ? `
        <p:pic>
          <p:nvPicPr><p:cNvPr id="4" name="${imgName}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
          <p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
          <p:spPr><a:xfrm><a:off x="${imgX}" y="${imgY}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        </p:pic>` : '';

    const sXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
      <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${grpSpPr}
        ${makeTextShape(2, 600000, 350000, 10992000, 650000, `${stepNum}. ${s.title}${crit}`, 2800, true, '0F172A')}
        ${notes ? makeTextShape(3, 600000, 1000000, 10992000, 750000, notes, 1600, false, '475569') : ''}
        ${picXml}
      </p:spTree></p:cSld>
      <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
    </p:sld>`;

    const imgRel = hasImg ? `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${imgName}"/>` : '';
    files.push({ name: `ppt/slides/slide${slideNum}.xml`, data: enc.encode(sXml) });
    files.push({
      name: `ppt/slides/_rels/slide${slideNum}.xml.rels`,
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>${imgRel}</Relationships>`)
    });
    slideOverrides.push(`<Override PartName="/ppt/slides/slide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
    const rId = `rId${slideNum + 4}`;
    presRels.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slideNum}.xml"/>`);
    slideIds.push(`<p:sldId id="${255 + slideNum}" r:id="${rId}"/>`);
  }

  const themeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="StepSnap Theme">
    <a:themeElements>
      <a:clrScheme name="StepSnap">
        <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
        <a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
        <a:dk2><a:srgbClr val="1E293B"/></a:dk2>
        <a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>
        <a:accent1><a:srgbClr val="2563EB"/></a:accent1>
        <a:accent2><a:srgbClr val="0EA5E9"/></a:accent2>
        <a:accent3><a:srgbClr val="10B981"/></a:accent3>
        <a:accent4><a:srgbClr val="F59E0B"/></a:accent4>
        <a:accent5><a:srgbClr val="EF4444"/></a:accent5>
        <a:accent6><a:srgbClr val="64748B"/></a:accent6>
        <a:hlink><a:srgbClr val="2563EB"/></a:hlink>
        <a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
      </a:clrScheme>
      <a:fontScheme name="StepSnap">
        <a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
        <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
      </a:fontScheme>
      <a:fmtScheme name="StepSnap">
        <a:fillStyleLst>
          <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
          <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
          <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        </a:fillStyleLst>
        <a:lnStyleLst>
          <a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
          <a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
          <a:ln w="28575"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
        </a:lnStyleLst>
        <a:effectStyleLst>
          <a:effectStyle><a:effectLst/></a:effectStyle>
          <a:effectStyle><a:effectLst/></a:effectStyle>
          <a:effectStyle><a:effectLst/></a:effectStyle>
        </a:effectStyleLst>
        <a:bgFillStyleLst>
          <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
          <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
          <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        </a:bgFillStyleLst>
      </a:fmtScheme>
    </a:themeElements>
  </a:theme>`;

  files.push(
    {
      name: '[Content_Types].xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slideOverrides.join('')}</Types>`)
    },
    {
      name: '_rels/.rels',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`)
    },
    {
      name: 'ppt/presentation.xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slideIds.join('')}</p:sldIdLst><p:sldSz cx="${slideW}" cy="${slideH}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle/></p:presentation>`)
    },
    {
      name: 'ppt/_rels/presentation.xml.rels',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps" Target="viewProps.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles" Target="tableStyles.xml"/>${presRels.join('')}</Relationships>`)
    },
    {
      name: 'ppt/presProps.xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentationPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`)
    },
    {
      name: 'ppt/viewProps.xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:viewPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr></p:viewPr>`)
    },
    {
      name: 'ppt/tableStyles.xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`)
    },
    {
      name: 'ppt/theme/theme1.xml',
      data: enc.encode(themeXml)
    },
    {
      name: 'ppt/slideMasters/slideMaster1.xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${grpSpPr}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`)
    },
    {
      name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`)
    },
    {
      name: 'ppt/slideLayouts/slideLayout1.xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${grpSpPr}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`)
    },
    {
      name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`)
    }
  );

  downloadBlob(createZipBlob(files), `${slugify(currentProject.name)}.pptx`);
  showToast('📊 Exported PowerPoint (.pptx)');
});

// ---------- Pure JS Zero-Dependency ZIP Builder (Store Mode) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.split(',')[1];
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function createZipBlob(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const data = file.data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    parts.push(local, data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    central.push(cd);
    offset += local.length + data.length;
  }

  const cdSize = central.reduce((sum, c) => sum + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  return new Blob([...parts, ...central, eocd], { type: 'application/zip' });
}

// ---------- Local Storage Meter & Image Compressor ----------
function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return (bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1) + ' ' + units[i];
}

async function updateStorageMeter() {
  const storageText = $('storageText');
  const projectSizeText = $('projectSizeText');
  const barFill = $('storageBarFill');
  if (!storageText || !currentProject) return;

  const projBytes = new Blob([JSON.stringify(currentProject)]).size;
  projectSizeText.textContent = `Guide: ${formatBytes(projBytes)}`;

  if (navigator.storage && navigator.storage.estimate) {
    try {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      const pct = quota > 0 ? Math.min(100, (usage / quota) * 100) : 0;
      storageText.textContent = `💾 ${formatBytes(usage)} used`;
      barFill.style.width = `${Math.max(pct, usage > 0 ? 2 : 0)}%`;
      barFill.style.background = pct > 80 ? '#ef4444' : pct > 50 ? '#f59e0b' : 'var(--accent)';
    } catch {
      storageText.textContent = '💾 Local IndexedDB';
    }
  } else {
    storageText.textContent = '💾 Local IndexedDB';
  }
}

async function refreshPersistenceUI() {
  const statusEl = $('persistStatus');
  const sidebarBtn = $('lockStorageBtn');
  const optionsBtn = $('optionsLockStorageBtn');

  if (!navigator.storage || !navigator.storage.persist || !navigator.storage.persisted) {
    if (statusEl) {
      statusEl.textContent = 'Persistence API unavailable';
      statusEl.classList.remove('locked');
    }
    if (sidebarBtn) sidebarBtn.hidden = true;
    if (optionsBtn) optionsBtn.hidden = true;
    return;
  }

  try {
    const isPersisted = await navigator.storage.persisted();
    if (statusEl) {
      statusEl.textContent = isPersisted ? '🔒 Persistent (Locked)' : '🔓 Best-Effort';
      statusEl.classList.toggle('locked', isPersisted);
    }
    if (sidebarBtn) {
      sidebarBtn.hidden = false;
      sidebarBtn.disabled = isPersisted;
      sidebarBtn.textContent = isPersisted ? '🔒 Locked' : '🔒 Lock Storage';
    }
    if (optionsBtn) {
      optionsBtn.hidden = false;
      optionsBtn.disabled = isPersisted;
      optionsBtn.textContent = isPersisted ? '🔒 Storage Locked' : '🔒 Lock Offline Storage';
    }
  } catch (err) {
    console.warn('Storage persistence check failed:', err);
  }
}

async function requestPersistentStorage() {
  if (!navigator.storage || !navigator.storage.persist) return;
  try {
    const granted = await navigator.storage.persist();
    await refreshPersistenceUI();
    if (granted) {
      showToast('🔒 Offline storage locked — browser will not auto-evict your data.');
    } else {
      showToast('⚠️ Browser kept best-effort mode. Install as a PWA, bookmark this app, or use Direct Local Folder.');
    }
  } catch (err) {
    console.warn('Storage persist request failed:', err);
    showToast('⚠️ Could not lock offline storage in this browser context.');
  }
}

$('lockStorageBtn')?.addEventListener('click', requestPersistentStorage);
$('optionsLockStorageBtn')?.addEventListener('click', requestPersistentStorage);

$('compressProjectBtn').addEventListener('click', async () => {
  const realSteps = currentProject?.steps.filter((s) => s.type !== 'section') || [];
  if (realSteps.length === 0) return;
  const quality = parseFloat($('compressQualitySelect').value) || 0.75;
  const btn = $('compressProjectBtn');
  btn.disabled = true;
  btn.textContent = '⏳...';

  const beforeBytes = new Blob([JSON.stringify(currentProject)]).size;

  for (const step of realSteps) {
    const res = await recompressDataUrl(step.imageDataUrl, quality, 1920);
    step.imageDataUrl = res.dataUrl;
    if (res.scale !== 1 && Array.isArray(step.annotations)) {
      step.annotations.forEach((a) => {
        if ('x' in a) a.x *= res.scale;
        if ('y' in a) a.y *= res.scale;
        if ('w' in a) a.w *= res.scale;
        if ('h' in a) a.h *= res.scale;
        if ('x1' in a) { a.x1 *= res.scale; a.x2 *= res.scale; }
        if ('y1' in a) { a.y1 *= res.scale; a.y2 *= res.scale; }
        if ('cx' in a) { a.cx *= res.scale; a.cy *= res.scale; }
        if ('r' in a) a.r *= res.scale;
      });
    }
  }

  await saveProject(currentProject);
  const afterBytes = new Blob([JSON.stringify(currentProject)]).size;

  renderSteps();
  await updateStorageMeter();

  btn.disabled = false;
  btn.textContent = '🗜️ Compress';
  showToast(`🗜️ Compressed: ${formatBytes(beforeBytes)} → ${formatBytes(afterBytes)}`);
});

function recompressDataUrl(dataUrl, quality = 0.75, maxWidth = 1920) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth;
      let h = img.naturalHeight;
      if (w > maxWidth) {
        h = Math.round((h * maxWidth) / w);
        w = maxWidth;
      }
      const scale = img.naturalWidth > 0 ? w / img.naturalWidth : 1;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      off.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve({ dataUrl: off.toDataURL('image/webp', quality), scale });
    };
    img.onerror = () => resolve({ dataUrl, scale: 1 });
    img.src = dataUrl;
  });
}

// ---------- Utilities ----------
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  const proj = currentProject;
  saveTimer = setTimeout(() => {
    if (proj) saveProject(proj);
  }, 300);
}

function getNextBadgeNumber(project, step) {
  const list = getOptions().continuousBadges
    ? (project?.steps || []).flatMap((s) => s.annotations || [])
    : (step?.annotations || []);
  let maxNum = 0;
  for (const a of list) {
    if (a.type === 'badge') {
      const n = Number(a.number);
      if (Number.isFinite(n) && n > maxNum) maxNum = Math.floor(n);
    }
  }
  return maxNum + 1;
}

function safeDataUrl(url) {
  return typeof url === 'string' && /^data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+$/.test(url) ? url : '';
}

function safeHexColor(color, fallback = '#2563eb') {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : fallback;
}

function safeCrit(c) {
  return Object.prototype.hasOwnProperty.call(CRIT_LABELS, c) ? c : 'normal';
}

function safeCalloutType(t) {
  return Object.prototype.hasOwnProperty.call(CALLOUT_LABELS, t) ? t : 'info';
}

function normalizeProject(data) {
  const meta = data.meta && typeof data.meta === 'object' ? data.meta : {};
  return {
    id: String(data.id || ('proj_' + Date.now())),
    name: String(data.name || 'Untitled Guide'),
    meta: {
      author: String(meta.author || ''),
      summary: String(meta.summary || ''),
      prerequisites: String(meta.prerequisites || ''),
      includeToc: meta.includeToc !== false,
      includeChecklist: !!meta.includeChecklist
    },
    updatedAt: Number(data.updatedAt) || Date.now(),
    steps: (Array.isArray(data.steps) ? data.steps : []).map((s, idx) => {
      if (s && s.type === 'section') {
        return {
          id: String(s.id || ('sec_' + idx)),
          type: 'section',
          title: String(s.title || 'Section'),
          collapsed: !!s.collapsed
        };
      }
      return {
        id: String(s?.id || ('step_' + idx)),
        title: String(s?.title || `Step ${idx + 1}`),
        description: String(s?.description || ''),
        criticality: safeCrit(s?.criticality),
        callouts: (Array.isArray(s?.callouts) ? s.callouts : []).map((c, cIdx) => ({
          id: String(c?.id || ('c_' + cIdx)),
          type: safeCalloutType(c?.type),
          text: String(c?.text || '')
        })),
        imageDataUrl: safeDataUrl(s?.imageDataUrl),
        ocrText: s?.ocrText ? String(s.ocrText) : undefined,
        annotations: Array.isArray(s?.annotations) ? s.annotations : []
      };
    })
  };
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function slugify(str) {
  return str.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'guide';
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

init();