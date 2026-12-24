/**
 * Server client for the Calth campaign API.
 * Approach notes: https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-frontend.md
 */

export const STORAGE_KEY = "calth-campaign.v1";

function headers(extra = {}) {
  return { "X-SH-Request": "1", ...extra };
}

async function readError(res) {
  const data = await res.json().catch(() => ({}));
  const error = new Error(messageFor(res.status, data));
  error.status = res.status;
  error.missing_photos = Array.isArray(data.missing_photos) ? data.missing_photos : [];
  error.data = data;
  return error;
}

export function messageFor(status, data = {}) {
  if (status === 401) return "Sign in as the campaign admin to open this tracker.";
  if (status === 403) return "This tracker is only for the campaign admin.";
  if (status === 409 && Array.isArray(data.missing_photos) && data.missing_photos.length) {
    return "Some photographs are missing: " + data.missing_photos.join(", ") + ".";
  }
  if (status === 409) return data.error || "The campaign could not be saved because of a conflict.";
  if (status === 413) return data.error || "That file is too large.";
  if (status >= 500) return data.error || "The server could not complete that request.";
  return data.error || "The request failed.";
}

async function request(pathname, options = {}) {
  const res = await fetch(pathname, {
    credentials: "include",
    cache: "no-store",
    ...options,
    headers: headers(options.headers || {})
  });
  if (!res.ok) throw await readError(res);
  return res;
}

export async function loadState() {
  const res = await request("/api/calth/state");
  return res.json();
}

export async function saveState(state) {
  const res = await request("/api/calth/state", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(state)
  });
  return res.json();
}

export async function uploadPhoto(bytes, mime) {
  const res = await request("/api/calth/photos", {
    method: "POST",
    headers: { "Content-Type": mime || "application/octet-stream" },
    body: bytes
  });
  return res.json();
}

export async function loadPhoto(id) {
  const res = await request("/api/calth/photos/" + encodeURIComponent(id));
  return res.blob();
}

export async function deletePhotoFile(id) {
  const res = await request("/api/calth/photos/" + encodeURIComponent(id), { method: "DELETE" });
  return res.json();
}

export async function downloadExport() {
  const res = await request("/api/calth/export");
  const blob = await res.blob();
  const type = res.headers.get("content-type") || "";
  const disposition = res.headers.get("content-disposition") || "";
  const match = /filename="([^"]+)"/.exec(disposition);
  return {
    blob,
    filename: match ? match[1] : type.includes("zip") ? "calth-campaign.zip" : "calth-campaign.json"
  };
}

export async function previewImport(file) {
  const buf = await file.arrayBuffer();
  const name = String(file.name || "").toLowerCase();
  const zip = name.endsWith(".zip") || file.type === "application/zip" || file.type === "application/x-zip-compressed";
  const res = await request("/api/calth/import?preview=1", {
    method: "POST",
    headers: { "Content-Type": zip ? "application/zip" : "application/json" },
    body: buf
  });
  return res.json();
}

export async function confirmImport(token) {
  const res = await request("/api/calth/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: "IMPORT", import_token: token })
  });
  return res.json();
}

export function readBrowserBackup() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return raw;
  } catch {
    return null;
  }
}

export function clearBrowserBackup() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* the banner can still be dismissed for this page view */
  }
}
