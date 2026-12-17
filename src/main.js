import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getVersion } from "@tauri-apps/api/app";

let images = [];
let currentIndex = -1;
let toastTimer = null;
let deletedFiles = []; // Stack of [path, name] tuples

const photo = document.getElementById("photo");
const filenameEl = document.getElementById("filename");
const counterEl = document.getElementById("counter");
const undoLink = document.getElementById("undo-link");
const versionEl = document.getElementById("version");
const noImageEl = document.getElementById("no-image");
const toastEl = document.getElementById("toast");
const container = document.getElementById("image-container");
const zoomControls = document.getElementById("zoom-controls");
const zoomSlider = document.getElementById("zoom-slider");
const zoomLabel = document.getElementById("zoom-label");
const zoomInBtn = document.getElementById("zoom-in");
const zoomOutBtn = document.getElementById("zoom-out");
const video = document.getElementById("video");
const flashEl = document.getElementById("flash");
const videoControls = document.getElementById("video-controls");
const playBtn = document.getElementById("play-btn");
const seekSlider = document.getElementById("seek-slider");
const timeLabel = document.getElementById("time-label");
const speedBtn = document.getElementById("speed-btn");
const speedLabel = document.getElementById("speed-label");
const speedMenu = document.getElementById("speed-menu");
const shotBtn = document.getElementById("shot-btn");
const printBtn = document.getElementById("print-btn");
const printImage = document.getElementById("print-image");
const printPageStyle = document.getElementById("print-page-style");

// The element currently on screen (the <img> or the <video>); zoom and pan
// apply to whichever it is.
let media = photo;

// Zoom state. `scale` is relative to the image's natural pixel size; `tx`/`ty`
// is the image's top-left corner in container coordinates.
const MAX_ZOOM_FACTOR = 10; // max zoom as a multiple of the fit-to-window scale
const ZOOM_STEP = 1.25;
let natW = 0;
let natH = 0;
let scale = 1;
let tx = 0;
let ty = 0;
let fitted = true; // track window resizes while showing the whole photo

function showToast(message, duration = 2000) {
  if (toastTimer) clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.classList.add("show");
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), duration);
}

function getBasename(filePath) {
  return filePath.replace(/\\/g, "/").split("/").pop();
}

function getFolder(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  return normalized.substring(0, normalized.lastIndexOf("/"));
}

const FADE_MS = 150;
let loadToken = 0; // lets a newer navigation cancel an older, still-loading one

function removeGhosts() {
  container.querySelectorAll(".ghost").forEach((g) => g.remove());
}

function isVideo(filePath) {
  return /\.mp4$/i.test(filePath);
}

// Leave a copy of the outgoing photo fading out underneath whatever comes next.
function fadeOutPhoto() {
  removeGhosts();
  if (!photo.classList.contains("loaded")) return;
  const ghost = photo.cloneNode(false);
  ghost.removeAttribute("id");
  ghost.classList.add("ghost");
  container.insertBefore(ghost, photo);
  ghost
    .animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, fill: "forwards" })
    .finished.then(() => ghost.remove(), () => {});
}

function hidePhoto() {
  photo.classList.remove("loaded");
  photo.removeAttribute("src");
}

// Stop playback and let go of the file (so it can be trashed, for instance).
function stopVideo() {
  closeSpeedMenu();
  if (!video.classList.contains("loaded") && !video.getAttribute("src")) return;
  video.pause();
  video.classList.remove("loaded");
  video.removeAttribute("src");
  video.load();
  videoControls.classList.add("hidden");
}

function showFileInfo(filePath) {
  const name = getBasename(filePath);
  filenameEl.textContent = name;
  counterEl.textContent = `${currentIndex + 1} / ${images.length}`;
  document.title = `${name} — Rove PhotoViewer`;
}

function showNothing() {
  loadToken++;
  removeGhosts();
  stopVideo();
  hidePhoto();
  natW = 0;
  zoomControls.classList.add("hidden");
  filenameEl.textContent = "";
  counterEl.textContent = "";
  noImageEl.style.display = "block";
  document.title = "Rove PhotoViewer";
}

async function displayMedia(filePath) {
  if (isVideo(filePath)) {
    await displayVideo(filePath);
  } else {
    await displayImage(filePath);
  }
}

// Settles on the next loaded or failed video. If a newer load replaces this
// one, it settles with that one instead and the caller's token check bails out.
function waitForVideo() {
  return new Promise((resolve, reject) => {
    const done = (fn) => (arg) => {
      video.removeEventListener("loadeddata", onLoad);
      video.removeEventListener("error", onError);
      fn(arg);
    };
    const onLoad = done(resolve);
    const onError = done(() => {
      const err = video.error;
      reject(
        new Error(
          err && err.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
            ? "Can't play this video (its codec isn't supported)"
            : "Failed to load video"
        )
      );
    });
    video.addEventListener("loadeddata", onLoad);
    video.addEventListener("error", onError);
  });
}

async function displayVideo(filePath) {
  const token = ++loadToken;
  closeSpeedMenu();
  video.pause();
  video.classList.remove("loaded");
  video.src = convertFileSrc(filePath);
  await waitForVideo();
  if (token !== loadToken) return;
  applySpeed();

  fadeOutPhoto();
  hidePhoto();

  media = video;
  natW = video.videoWidth;
  natH = video.videoHeight;
  video.style.width = `${natW}px`;
  video.style.height = `${natH}px`;
  resetZoom();
  video.classList.add("loaded");
  video.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS });
  zoomControls.classList.add("hidden");
  videoControls.classList.remove("hidden");
  noImageEl.style.display = "none";
  seekSlider.max = String(video.duration || 0);
  updateVideoUi();
  showFileInfo(filePath);

  video.play().catch(() => updateVideoUi());
}

async function displayImage(filePath) {
  const token = ++loadToken;
  const displayPath = await invoke("get_display_path", { filePath });
  if (token !== loadToken) return;
  const url = convertFileSrc(displayPath);

  // Decode off-screen first so the outgoing photo stays up while loading
  // and a failed load leaves it untouched.
  const preload = new Image();
  preload.src = url;
  await preload.decode();
  if (token !== loadToken) return;

  // Crossfade: a copy of the outgoing photo fades out underneath while the
  // new one fades in on top.
  fadeOutPhoto();
  stopVideo();
  media = photo;

  photo.style.opacity = "0";
  photo.src = url;
  try {
    await photo.decode();
  } finally {
    if (token === loadToken) photo.style.opacity = "";
  }
  if (token !== loadToken) return;

  natW = photo.naturalWidth;
  natH = photo.naturalHeight;
  photo.style.width = `${natW}px`;
  photo.style.height = `${natH}px`;
  resetZoom();
  photo.classList.add("loaded");
  photo.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS });
  zoomControls.classList.remove("hidden");
  noImageEl.style.display = "none";
  showFileInfo(filePath);
}

// --- Video playback ---

// Fastest to slowest, as listed in the menu
const SPEEDS = [2, 1.5, 1, 0.75, 0.5, 0.25, 0.1];
const FRAME_STEP = 1 / 30; // the real frame rate isn't exposed to the page
let playbackRate = 1; // kept across videos, so a whole folder can be reviewed slowed down
let scrubbing = false;
let resumeAfterScrub = false;

function formatTime(t) {
  if (!Number.isFinite(t)) t = 0;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = (t % 60).toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function formatSpeed(rate) {
  return `${rate}\u00d7`;
}

function menuLabel(rate) {
  return rate === 1 ? "1\u00d7 Normal" : formatSpeed(rate);
}

function updateVideoUi() {
  if (!scrubbing) seekSlider.value = String(video.currentTime);
  timeLabel.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
  videoControls.classList.toggle("playing", !video.paused);
  speedLabel.textContent = formatSpeed(playbackRate);
  speedBtn.classList.toggle("changed", playbackRate !== 1);
}

// Keep the slider and time moving smoothly while playing (timeupdate alone
// only fires a few times a second).
function tick() {
  if (video.paused || !video.classList.contains("loaded")) return;
  updateVideoUi();
  requestAnimationFrame(tick);
}

video.addEventListener("play", () => {
  updateVideoUi();
  requestAnimationFrame(tick);
});
for (const type of ["pause", "ended", "seeked", "timeupdate", "durationchange"]) {
  video.addEventListener(type, () => {
    if (type === "durationchange") seekSlider.max = String(video.duration || 0);
    if (video.classList.contains("loaded")) updateVideoUi();
  });
}

function togglePlay() {
  if (media !== video) return;
  if (video.paused) {
    video.play().catch(() => {});
  } else {
    video.pause();
  }
}

function stepFrame(direction) {
  if (media !== video) return;
  video.pause();
  video.currentTime = Math.min(
    video.duration || 0,
    Math.max(0, video.currentTime + direction * FRAME_STEP)
  );
}

// Slowed-down audio is just a drawn-out drone, so slow playback is silent.
function applySpeed() {
  video.playbackRate = playbackRate;
  video.muted = playbackRate < 1;
}

function setSpeed(rate) {
  playbackRate = rate;
  applySpeed();
  updateVideoUi();
}

function stepSpeed(direction) {
  // SPEEDS runs fastest to slowest
  const i = SPEEDS.indexOf(playbackRate);
  const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, i - direction))];
  setSpeed(next);
  showToast(`Speed ${formatSpeed(next)}`, 800);
}

for (const rate of SPEEDS) {
  if (rate === 1) speedMenu.appendChild(document.createElement("hr"));
  const item = document.createElement("button");
  item.type = "button";
  item.textContent = menuLabel(rate);
  item.dataset.rate = String(rate);
  item.addEventListener("click", () => {
    setSpeed(rate);
    closeSpeedMenu();
  });
  speedMenu.appendChild(item);
}

function closeSpeedMenu() {
  speedMenu.classList.add("hidden");
  speedBtn.classList.remove("open");
}

speedBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  speedBtn.blur();
  const opening = speedMenu.classList.contains("hidden");
  speedMenu.classList.toggle("hidden");
  speedBtn.classList.toggle("open", opening);
  if (opening) {
    for (const item of speedMenu.querySelectorAll("button")) {
      item.classList.toggle("current", Number(item.dataset.rate) === playbackRate);
    }
  }
});
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#speed-wrap")) closeSpeedMenu();
});

playBtn.addEventListener("click", () => {
  togglePlay();
  playBtn.blur();
});

// Pause while dragging the slider, then pick up again where it was released.
seekSlider.addEventListener("pointerdown", () => {
  scrubbing = true;
  resumeAfterScrub = !video.paused;
  video.pause();
});
seekSlider.addEventListener("input", () => {
  video.currentTime = Number(seekSlider.value);
  timeLabel.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
});
function endScrub() {
  seekSlider.blur(); // leave the arrow keys for navigation
  if (!scrubbing) return;
  scrubbing = false;
  if (resumeAfterScrub) video.play().catch(() => {});
  resumeAfterScrub = false;
}
seekSlider.addEventListener("change", endScrub);
seekSlider.addEventListener("pointerup", endScrub);
seekSlider.addEventListener("pointercancel", endScrub);

function hexEncode(text) {
  return Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");
}

let savingShot = false;

// Save the current frame, at the video's full resolution, as a PNG next to the video.
async function saveScreenshot() {
  if (media !== video || savingShot || !video.videoWidth) return;
  const videoPath = images[currentIndex];
  savingShot = true;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    flashEl.animate([{ opacity: 0.6 }, { opacity: 0 }], { duration: 250, easing: "ease-out" });

    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encoding failed"))), "image/png")
    );
    const data = new Uint8Array(await blob.arrayBuffer());
    const savedPath = await invoke("save_screenshot", data, {
      headers: {
        "x-video-path": hexEncode(videoPath),
        "x-time-ms": String(Math.round(video.currentTime * 1000)),
      },
    });
    showToast(`Saved ${getBasename(savedPath)}`);

    // Pick the new file up in the folder list without moving off the video.
    if (images[currentIndex] === videoPath) {
      images = await invoke("get_images_in_folder", { folder: getFolder(videoPath) });
      const i = images.indexOf(videoPath);
      if (i !== -1) currentIndex = i;
      counterEl.textContent = `${currentIndex + 1} / ${images.length}`;
    }
  } catch (err) {
    showToast(`Could not save screenshot: ${err}`);
  } finally {
    savingShot = false;
  }
}

shotBtn.addEventListener("click", () => {
  shotBtn.blur();
  saveScreenshot();
});

// --- Printing ---

// Print the whole photo (whatever the zoom), fitted to the page, with the page
// turned to match the photo's shape. Opens WebView2's print preview dialog.
async function printPhoto() {
  if (media !== photo || !photo.classList.contains("loaded")) return;
  printImage.src = photo.src;
  try {
    await printImage.decode();
  } catch {
    showToast("Could not prepare the photo for printing");
    return;
  }
  const orientation = natW > natH ? "landscape" : "portrait";
  printPageStyle.textContent = `@page { size: ${orientation}; margin: 0.5in; }`;
  window.print();
}

printBtn.addEventListener("click", () => {
  printBtn.blur();
  printPhoto();
});

// --- Zoom & pan ---

// The smallest allowed scale is the one where the whole photo just fits, so
// there's never blank space on both axes at once.
function minScale() {
  if (!natW || !natH) return 1;
  return Math.max(1e-3, Math.min(container.clientWidth / natW, container.clientHeight / natH));
}

function maxScale() {
  return Math.max(minScale() * MAX_ZOOM_FACTOR, 4);
}

// Center the photo on any axis where it's smaller than the window; otherwise
// keep its edges from pulling inside the window.
function clampPan() {
  const cw = container.clientWidth;
  const ch = container.clientHeight;
  const w = natW * scale;
  const h = natH * scale;
  tx = w <= cw ? (cw - w) / 2 : Math.min(0, Math.max(cw - w, tx));
  ty = h <= ch ? (ch - h) / 2 : Math.min(0, Math.max(ch - h, ty));
}

function applyTransform() {
  clampPan();
  media.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;

  const lo = minScale();
  const hi = maxScale();
  zoomSlider.value = String(Math.round((Math.log(scale / lo) / Math.log(hi / lo)) * 1000));
  zoomLabel.textContent = `${Math.round(scale * 100)}%`;

  const pannable =
    natW * scale > container.clientWidth + 0.5 || natH * scale > container.clientHeight + 0.5;
  container.classList.toggle("pannable", pannable);
}

function resetZoom() {
  scale = minScale();
  fitted = true;
  applyTransform();
}

// Zoom to `newScale`, keeping the point (cx, cy) in container coordinates fixed.
function zoomTo(newScale, cx = container.clientWidth / 2, cy = container.clientHeight / 2) {
  if (!natW) return;
  newScale = Math.min(maxScale(), Math.max(minScale(), newScale));
  const px = (cx - tx) / scale;
  const py = (cy - ty) / scale;
  scale = newScale;
  tx = cx - px * scale;
  ty = cy - py * scale;
  fitted = scale <= minScale() + 1e-9;
  applyTransform();
}

function containerPoint(e) {
  const rect = container.getBoundingClientRect();
  return [e.clientX - rect.left, e.clientY - rect.top];
}

zoomSlider.addEventListener("input", () => {
  const lo = minScale();
  const hi = maxScale();
  zoomTo(lo * Math.pow(hi / lo, Number(zoomSlider.value) / 1000));
});
// Don't let the focused slider swallow arrow keys meant for navigation
zoomSlider.addEventListener("change", () => zoomSlider.blur());

zoomInBtn.addEventListener("click", () => {
  zoomTo(scale * ZOOM_STEP);
  zoomInBtn.blur();
});
zoomOutBtn.addEventListener("click", () => {
  zoomTo(scale / ZOOM_STEP);
  zoomOutBtn.blur();
});

// Touchpad pinch arrives as a ctrl+wheel event; plain wheel/two-finger
// scroll pans when zoomed in. Listening on window (not just the container)
// and always preventing default keeps WebView2's built-in page zoom — which
// has to be enabled (zoomHotkeysEnabled) for pinch events to reach us — from
// ever kicking in.
window.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (!natW) return;
    if (e.ctrlKey) {
      const [cx, cy] = containerPoint(e);
      zoomTo(scale * Math.exp(-e.deltaY * 0.01), cx, cy);
    } else {
      tx -= e.deltaX;
      ty -= e.deltaY;
      applyTransform();
    }
  },
  { passive: false }
);

// Drag to pan with one pointer; pinch with two (touchscreen).
const pointers = new Map();
let lastPinchDist = 0;

function pinchInfo() {
  const [a, b] = [...pointers.values()];
  return {
    dist: Math.hypot(a.x - b.x, a.y - b.y),
    mid: [(a.x + b.x) / 2, (a.y + b.y) / 2],
  };
}

container.addEventListener("pointerdown", (e) => {
  if (!natW || (e.pointerType === "mouse" && e.button !== 0)) return;
  const [x, y] = containerPoint(e);
  pointers.set(e.pointerId, { x, y });
  container.setPointerCapture(e.pointerId);
  if (pointers.size === 2) lastPinchDist = pinchInfo().dist;
  if (container.classList.contains("pannable")) container.classList.add("panning");
});

container.addEventListener("pointermove", (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  const [x, y] = containerPoint(e);

  if (pointers.size === 1) {
    tx += x - prev.x;
    ty += y - prev.y;
    pointers.set(e.pointerId, { x, y });
    applyTransform();
  } else if (pointers.size === 2) {
    pointers.set(e.pointerId, { x, y });
    const { dist, mid } = pinchInfo();
    if (lastPinchDist > 0) zoomTo(scale * (dist / lastPinchDist), mid[0], mid[1]);
    lastPinchDist = dist;
  }
});

function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) lastPinchDist = 0;
  if (pointers.size === 0) container.classList.remove("panning");
}
container.addEventListener("pointerup", endPointer);
container.addEventListener("pointercancel", endPointer);

// Double-click toggles between fit-to-window and actual size (or 2x fit for
// small photos) centered on the cursor.
container.addEventListener("dblclick", (e) => {
  if (!natW) return;
  if (fitted) {
    const [cx, cy] = containerPoint(e);
    zoomTo(Math.max(1, minScale() * 2), cx, cy);
  } else {
    resetZoom();
  }
});

window.addEventListener("resize", () => {
  if (!natW) return;
  if (fitted) {
    resetZoom();
  } else {
    zoomTo(scale);
  }
});

const PREFETCH_COUNT = 10;

function updateUndoLinkVisibility() {
  if (deletedFiles.length > 0) {
    undoLink.classList.remove("hidden");
  } else {
    undoLink.classList.add("hidden");
  }
}

function prefetchUpcoming() {
  if (images.length === 0) return;
  const upcoming = [];
  for (let i = 1; i <= Math.min(PREFETCH_COUNT, images.length - 1); i++) {
    upcoming.push(images[(currentIndex + i) % images.length]);
  }
  if (upcoming.length > 0) {
    invoke("prefetch_display_paths", { filePaths: upcoming }).catch(() => {});
  }
}

async function navigate(delta) {
  if (images.length === 0) return;
  currentIndex = ((currentIndex + delta) % images.length + images.length) % images.length;
  try {
    await displayMedia(images[currentIndex]);
    prefetchUpcoming();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Failed to load file");
  }
}

async function trashCurrent() {
  if (images.length === 0 || currentIndex === -1) return;

  const pathToDelete = images[currentIndex];
  const name = getBasename(pathToDelete);

  images.splice(currentIndex, 1);

  // A playing video keeps reading its file; release it first.
  const wasVideo = media === video;
  if (wasVideo) stopVideo();
  const putBack = (message) => {
    images.splice(currentIndex, 0, pathToDelete);
    showToast(message);
    if (wasVideo) displayMedia(pathToDelete).catch(() => {});
  };

  try {
    // Backup the file before trashing
    await invoke("backup_file", { path: pathToDelete });
  } catch (err) {
    putBack(`Could not backup file: ${err}`);
    return;
  }

  try {
    await invoke("trash_file", { path: pathToDelete });
  } catch (err) {
    putBack(`Could not delete: ${err}`);
    return;
  }

  // Add to undo stack
  deletedFiles.push([pathToDelete, name]);
  updateUndoLinkVisibility();

  showToast(`Moved to trash: ${name}`);

  if (images.length === 0) {
    showNothing();
    currentIndex = -1;
    return;
  }

  if (currentIndex >= images.length) {
    currentIndex = images.length - 1;
  }

  try {
    await displayMedia(images[currentIndex]);
    prefetchUpcoming();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Failed to load next file");
  }
}

async function undo() {
  if (deletedFiles.length === 0) return;

  const [pathToRestore, name] = deletedFiles.pop();

  try {
    await invoke("restore_file", { path: pathToRestore });
    
    // Re-read the folder to update images list
    const folder = getFolder(pathToRestore);
    images = await invoke("get_images_in_folder", { folder });

    // Find the restored file in the new list
    const restoredIndex = images.findIndex(
      (img) => img.replace(/\\/g, "/").toLowerCase() === pathToRestore.replace(/\\/g, "/").toLowerCase()
    );
    
    if (restoredIndex !== -1) {
      currentIndex = restoredIndex;
      await displayMedia(images[currentIndex]);
      prefetchUpcoming();
      showToast(`Restored: ${name}`);
    } else {
      showToast("Failed to find restored image");
    }
  } catch (err) {
    // Put it back in the stack if restore fails
    deletedFiles.push([pathToRestore, name]);
    showToast(`Failed to restore: ${err}`);
  }

  updateUndoLinkVisibility();
}

document.addEventListener("keydown", async (e) => {
  // Block WebView2's Ctrl+/Ctrl-/Ctrl+0 page zoom; our own zoom handles these keys
  if ((e.ctrlKey || e.metaKey) && ["+", "=", "-", "_", "0"].includes(e.key)) {
    e.preventDefault();
  }
  // Frame stepping repeats while the key is held
  if (e.key === "," || e.key === ".") {
    stepFrame(e.key === "," ? -1 : 1);
    return;
  }
  if (e.repeat) return;
  switch (e.key) {
    case " ":
      e.preventDefault();
      togglePlay();
      break;
    case "[":
      if (media === video) stepSpeed(-1);
      break;
    case "]":
      if (media === video) stepSpeed(1);
      break;
    case "s":
    case "S":
      if (!e.ctrlKey && !e.metaKey) saveScreenshot();
      break;
    case "ArrowRight":
    case "ArrowDown":
      e.preventDefault();
      await navigate(1);
      break;
    case "ArrowLeft":
    case "ArrowUp":
      e.preventDefault();
      await navigate(-1);
      break;
    case "Delete":
      await trashCurrent();
      break;
    case "+":
    case "=":
      zoomTo(scale * ZOOM_STEP);
      break;
    case "-":
      zoomTo(scale / ZOOM_STEP);
      break;
    case "0":
      if (natW) resetZoom();
      break;
    case "p":
    case "P":
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault(); // replace WebView2's own print-the-page with ours
        await printPhoto();
      }
      break;
    case "z":
    case "Z":
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        await undo();
      }
      break;
    case "Escape":
      if (!speedMenu.classList.contains("hidden")) {
        closeSpeedMenu();
        break;
      }
      invoke("cleanup_temp_files").catch(() => {});
      await getCurrentWindow().close();
      break;
  }
});

undoLink.addEventListener("click", (e) => {
  e.preventDefault();
  undo();
});

async function initialize() {
  // Load and display version
  try {
    const version = await getVersion();
    versionEl.textContent = `v${version.split(".")[0]}`;
  } catch {
    versionEl.textContent = "";
  }

  const initialFile = await invoke("get_initial_file");

  if (!initialFile) {
    noImageEl.style.display = "block";
    return;
  }

  const folder = getFolder(initialFile);
  images = await invoke("get_images_in_folder", { folder });

  if (images.length === 0) {
    noImageEl.style.display = "block";
    return;
  }

  const normalizedInitial = initialFile.replace(/\\/g, "/").toLowerCase();
  currentIndex = images.findIndex(
    (img) => img.replace(/\\/g, "/").toLowerCase() === normalizedInitial
  );
  if (currentIndex === -1) currentIndex = 0;

  try {
    await displayMedia(images[currentIndex]);
    prefetchUpcoming();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Failed to load file");
  }
}

initialize();
