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

async function displayImage(filePath) {
  photo.classList.remove("loaded");
  const displayPath = await invoke("get_display_path", { filePath });
  const url = convertFileSrc(displayPath);

  await new Promise((resolve, reject) => {
    photo.onload = resolve;
    photo.onerror = reject;
    photo.src = url;
  });

  photo.classList.add("loaded");
  noImageEl.style.display = "none";

  const name = getBasename(filePath);
  filenameEl.textContent = name;
  counterEl.textContent = `${currentIndex + 1} / ${images.length}`;
  document.title = `${name} — Photo Viewer`;
}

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
    await displayImage(images[currentIndex]);
    prefetchUpcoming();
  } catch {
    showToast("Failed to load image");
  }
}

async function trashCurrent() {
  if (images.length === 0 || currentIndex === -1) return;

  const pathToDelete = images[currentIndex];
  const name = getBasename(pathToDelete);

  images.splice(currentIndex, 1);

  try {
    // Backup the file before trashing
    await invoke("backup_file", { path: pathToDelete });
  } catch (err) {
    images.splice(currentIndex, 0, pathToDelete);
    showToast(`Could not backup file: ${err}`);
    return;
  }

  try {
    await invoke("trash_file", { path: pathToDelete });
  } catch (err) {
    images.splice(currentIndex, 0, pathToDelete);
    showToast(`Could not delete: ${err}`);
    return;
  }

  // Add to undo stack
  deletedFiles.push([pathToDelete, name]);
  updateUndoLinkVisibility();

  showToast(`Moved to trash: ${name}`);

  if (images.length === 0) {
    photo.classList.remove("loaded");
    photo.src = "";
    filenameEl.textContent = "";
    counterEl.textContent = "";
    noImageEl.style.display = "block";
    document.title = "Photo Viewer";
    currentIndex = -1;
    return;
  }

  if (currentIndex >= images.length) {
    currentIndex = images.length - 1;
  }

  try {
    await displayImage(images[currentIndex]);
    prefetchUpcoming();
  } catch {
    showToast("Failed to load next image");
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
      await displayImage(images[currentIndex]);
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
  if (e.repeat) return;
  switch (e.key) {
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
    case "z":
    case "Z":
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        await undo();
      }
      break;
    case "Escape":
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
    versionEl.textContent = `v${version}`;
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
    await displayImage(images[currentIndex]);
    prefetchUpcoming();
  } catch {
    showToast("Failed to load image");
  }
}

initialize();
