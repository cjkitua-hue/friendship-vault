// Remove the 'let supabase;' line entirely. 
// We will attach it directly to the browser's global window object.

const SUPABASE_URL = 'https://sqwsfvrpddltmnkktqlm.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNxd3NmdnJwZGRsdG1ua2t0cWxtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkyNjk1MzgsImV4cCI6MjA5NDg0NTUzOH0.lycpEoDZlRcmrGF1h4EF3vpFNZiK6ReZ0TgAzQVPmHI';

if (!window.supabaseClient) {
  try {
    // We attach it to window so it is available everywhere, 
    // but only if it doesn't already exist.
    window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  } catch (err) {
    console.error("Supabase failed:", err);
  }
}

// Now, instead of using 'supabase' in your code, use 'window.supabaseClient'
// e.g., in your functions: await window.supabaseClient.from('memories')...

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
// ---------- IndexedDB helper (Blobs + JSON) ----------
const DB_NAME = "friendship_vault_db";
const DB_VERSION = 1;

function openDB(){
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if(!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if(!db.objectStoreNames.contains("media")) db.createObjectStore("media");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kvSet(key, value){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function kvGet(key){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readonly");
    const req = tx.objectStore("kv").get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ---------- Media store (Blob only, so memory modal keeps working) ----------
async function mediaPut(blob){
  const id = crypto.randomUUID();
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("media", "readwrite");
    tx.objectStore("media").put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return id;
}
// ---------- Media Import / Export Helpers ----------
async function mediaPutWithId(blob, id){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("media", "readwrite");
    tx.objectStore("media").put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
function dataURItoBlob(dataURI) {
  const byteString = atob(dataURI.split(',')[1]);
  const mimeString = dataURI.split(',')[0].split(':')[1].split(';')[0];
  const ab = new ArrayBuffer(byteString.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < byteString.length; i++) {
    ia[i] = byteString.charCodeAt(i);
  }
  return new Blob([ab], { type: mimeString });
}
// ---------- Missing Database Helpers (Restored & Cleaned) ----------
async function mediaGet(id){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("media", "readonly");
    const req = tx.objectStore("media").get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function mediaGetAllKeys(){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("media", "readonly");
    const store = tx.objectStore("media");
    const req = store.getAllKeys();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(tx.error);
  });
}
// ---------- Media metadata (consistent key usage) ----------
const MEDIA_META_PREFIX = "fv_media_meta_v1:";
function mediaMetaKey(id){ return MEDIA_META_PREFIX + id; }

function kindFromMime(mime){
  if(!mime) return "file";
  const m = mime.toLowerCase();
  if(m.startsWith("image/")) return "image";
  if(m.startsWith("video/")) return "video";
  if(m.startsWith("audio/")) return "audio";
  return "file";
}

async function mediaMetaSet(id, meta){
  await kvSet(mediaMetaKey(id), meta);
}

async function mediaMetaGet(id){
  return await kvGet(mediaMetaKey(id));
}


async function mediaDelete(id){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["media","kv"], "readwrite");
    tx.objectStore("media").delete(id);
    tx.objectStore("kv").delete(mediaMetaKey(id));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---------- Shared helpers ----------
let currentUser = null;
const sb = () => window.supabaseClient;

// Local calendar date (toISOString() is UTC, which is the wrong day for part of the night)
function localDate(d = new Date()){
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
}
function isSealed(m){ return !!m.unlockDate && m.unlockDate > localDate(); }

function flash(el, msg, ms = 2500){
  if(!el) return;
  clearTimeout(el._timer);
  el.textContent = msg;
  if(ms) el._timer = setTimeout(() => (el.textContent = ""), ms);
}

// Runs a database/storage call and always returns { data, error }, even when offline
async function safe(promise){
  try { return await promise; }
  catch(error){ return { data: null, error }; }
}

// ---------- Cloud media (Supabase Storage + "media" table) ----------
const MEDIA_BUCKET = "vault-media";
const MAX_FILE_MB = 50; // Supabase free-plan limit per file
const URL_TTL = 3600;

async function sha256Hex(blob){
  if(!crypto.subtle) return null;
  const buf = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
}

async function fetchCloudMedia(){
  const { data, error } = await safe(sb().from("media").select("*").order("created_at", { ascending: false }));
  if(error) console.error("Media list failed:", error);
  return { items: data || [], error };
}

async function signedUrl(path){
  const { data, error } = await safe(sb().storage.from(MEDIA_BUCKET).createSignedUrl(path, URL_TTL));
  if(error) console.warn("Could not open file:", path, error);
  return data?.signedUrl || null;
}

// The file is kept on this device until the cloud confirms it, so a failed upload is never lost.
// keepLocal = true for files saved by the old version of the app: the original copy is left in place.
async function uploadMedia(file, opts = {}){
  const mime = (file.type || "application/octet-stream").split(";")[0];
  const title = opts.title || file.name || "Untitled";
  if(file.size > MAX_FILE_MB * 1024 * 1024){
    return { ok: false, tooBig: true, error: `"${title}" is larger than ${MAX_FILE_MB} MB.` };
  }
  const sha256 = await sha256Hex(file);

  // Same bytes already in this account: reuse them instead of uploading twice
  if(!opts.id && sha256){
    const { data } = await safe(sb().from("media").select("*").eq("sha256", sha256));
    if(data && data.length) return { ok: true, id: data[0].id, duplicate: true };
  }

  const id = opts.id || crypto.randomUUID();
  const meta = {
    id, kind: kindFromMime(mime), mime, title,
    createdAt: opts.createdAt || Date.now(),
    tags: opts.tags || [], source: opts.source || "standalone",
    owner: currentUser.id
  };
  if(!opts.keepLocal){
    try {
      await mediaPutWithId(file, id);
      await mediaMetaSet(id, { ...meta, pending: true });
    } catch(e){ console.warn("Could not keep a local safety copy:", e); }
  }

  const path = `${currentUser.id}/${id}`;
  const up = await safe(sb().storage.from(MEDIA_BUCKET).upload(path, file, { contentType: mime, upsert: false }));
  const alreadyThere = up.error && /exists|duplicate/i.test(up.error.message || "");
  if(up.error && !alreadyThere) return { ok: false, id, error: up.error.message };

  const ins = await safe(sb().from("media").insert([{
    id, user_id: currentUser.id, path, kind: meta.kind, mime, title,
    tags: meta.tags, source: meta.source, size: file.size, sha256,
    created_at: new Date(meta.createdAt).toISOString()
  }]));
  if(ins.error && ins.error.code !== "23505") return { ok: false, id, error: ins.error.message };

  try {
    if(opts.keepLocal) await mediaMetaSet(id, { ...(await mediaMetaGet(id)), owner: currentUser.id });
    else await mediaDelete(id);
  } catch(e){ console.warn("Local cleanup failed:", e); }
  return { ok: true, id };
}

// Files that exist only on this device: failed uploads, or files saved by the old version
async function localOnlyMedia(){
  const { items, error } = await fetchCloudMedia();
  if(error) return { pending: [], legacy: [] };
  const inCloud = new Set(items.map(i => i.id));
  const pending = [], legacy = [];
  for(const id of await mediaGetAllKeys()){
    if(inCloud.has(id)) continue;
    const meta = await mediaMetaGet(id);
    if(!meta) continue;
    if(meta.owner === currentUser.id) pending.push(meta);
    else if(!meta.owner) legacy.push(meta);
  }
  return { pending, legacy };
}

async function renderSyncBanner(message = ""){
  const banner = $("#syncBanner");
  if(!banner) return;
  const { pending, legacy } = await localOnlyMedia();
  const count = pending.length + legacy.length;
  banner.hidden = !count && !message;
  banner.innerHTML = "";
  if(banner.hidden) return;

  const text = document.createElement("div");
  text.textContent = message || [
    legacy.length ? `${legacy.length} file(s) are saved only on this device and can't be seen elsewhere yet.` : "",
    pending.length ? `${pending.length} upload(s) did not finish.` : ""
  ].filter(Boolean).join(" ");
  banner.appendChild(text);
  if(!count) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "syncNowBtn";
  btn.className = "primary";
  btn.textContent = `Upload ${count} to my account`;
  btn.addEventListener("click", async () => {
    if(legacy.length && !confirm(`Upload ${legacy.length} file(s) found on this device into the account ${currentUser.email}? Only continue if they are yours.`)) return;
    btn.disabled = true;
    let failed = 0, lastError = "", n = 0;
    for(const meta of [...legacy, ...pending]){
      text.textContent = `Uploading ${++n} of ${count}…`;
      const blob = await mediaGet(meta.id);
      if(!blob) continue;
      const res = await uploadMedia(blob, { ...meta, keepLocal: !meta.pending });
      if(!res.ok){ failed++; lastError = res.error; }
    }
    await renderSyncBanner(failed ? `${failed} upload(s) failed: ${lastError}. The files are still on this device.` : "All files are now in your account.");
    renderGallery();
    renderAudioList();
  });
  banner.appendChild(btn);
}

// Uploads a list of chosen files and reports progress; returns what happened
async function uploadFiles(files, source, onProgress){
  const done = [], errors = [];
  let n = 0;
  for(const f of files){
    onProgress(`Uploading ${++n} of ${files.length}…`);
    const res = await uploadMedia(f, { source });
    if(res.id && !res.tooBig) done.push({ id: res.id, type: f.type, name: f.name });
    if(!res.ok) errors.push(res.error);
  }
  await renderSyncBanner();
  return { done, errors };
}

// ---------- Memories storage ----------
function parseList(v){
  if(!v) return [];
  try {
    const x = typeof v === "string" ? JSON.parse(v) : v;
    return Array.isArray(x) ? x : [];
  } catch { return []; }
}

// ---------- Welcome memory (one per account, system_key = "welcome") ----------
const WELCOME_KEY = "welcome";
const isWelcome = (m) => m.system_key === WELCOME_KEY;
let welcomeReady = null;

// Shared by every caller, so it runs once at a time; a failed attempt is retried later
function ensureWelcomeMemory(){
  welcomeReady ||= createWelcomeMemory().then(ok => { if(!ok) welcomeReady = null; });
  return welcomeReady;
}

async function createWelcomeMemory(){
  const found = await safe(sb().from("memories").select("id")
    .eq("user_id", currentUser.id).eq("system_key", WELCOME_KEY));
  if(found.error){ console.warn("Welcome memory check failed:", found.error); return false; }
  if(found.data.length) return true;
  if(!currentUser.created_at) return false; // never guess the registration date

  const { error } = await safe(sb().from("memories").insert([{
    user_id: currentUser.id,
    system_key: WELCOME_KEY,
    date: localDate(new Date(currentUser.created_at)), // signup instant as a local calendar day
    title: WELCOME_MEMORY.title,
    story: WELCOME_MEMORY.story,
    tags: JSON.stringify(WELCOME_MEMORY.tags),
    media: "[]",
    locked: true
  }]));
  // 23505 = another tab or device created it first (unique index), which is fine
  if(error && error.code !== "23505"){ console.warn("Welcome memory not created:", error); return false; }
  return true;
}

async function fetchCloudMemories(){
  if(!sb()) return { list: [], error: new Error("Database client offline.") };
  const { data, error } = await safe(sb().from("memories").select("*").order("date", { ascending: false }));
  if(error || !Array.isArray(data)){
    console.error("Supabase data fetch failed or table layout missing:", error);
    return { list: [], error: error || new Error("No data") };
  }
  return { list: data.map(m => ({ ...m, tags: parseList(m.tags), media: parseList(m.media) })), error: null };
}

async function getAllMemories(){
  const { list } = await fetchCloudMemories();
  return list;
}

// Changes one memory only if nobody else has changed it since it was loaded
async function updateMemory(m, changes){
  const { data, error } = await safe(sb().from("memories").update(changes)
    .eq("id", m.id).eq("version", m.version).select());
  if(error) return { error: error.message };
  if(!data || !data.length) return { error: "This memory was changed on another device. It has been reloaded." };
  return { row: data[0] };
}

async function refreshMemoryViews(){
  await renderTagOptions();
  await filterMemories();
}
// ---------- UI helpers ----------
function initThemeToggle() {
  const btn = document.getElementById('themeToggle');
  if (!btn) return;

  // Check if they previously saved a preference
  const savedTheme = localStorage.getItem('fv_theme');
  if (savedTheme === 'dark') {
    document.body.classList.add('dark-theme');
    btn.textContent = '☀️ Light Mode';
  }

  // Listen for the click
  btn.addEventListener('click', () => {
    document.body.classList.toggle('dark-theme');
    const isDark = document.body.classList.contains('dark-theme');

    if (isDark) {
      localStorage.setItem('fv_theme', 'dark');
      btn.textContent = '☀️ Light Mode';
    } else {
      localStorage.setItem('fv_theme', 'light');
      btn.textContent = '🌙 Dark Mode';
    }
  });
}
function setActiveSection(id){
  // 1. Clear active highlights from all nav buttons, then highlight the current one
  $$(".nav-btn").forEach(b => b.classList.remove("active"));
  $(`.nav-btn[data-section="${id}"]`)?.classList.add("active");
  
  // 2. Use the robust showSection tool to handle explicit inline display switching
  showSection(id);
  
  // 3. Smooth scroll back to the top of the newly revealed section
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function escapeHtml(str){
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function uniqueTags(memories){
  const set = new Set();
  for(const m of memories){
    (m.tags || []).forEach(t => set.add(t));
  }
  return Array.from(set).sort((a,b) => a.localeCompare(b));
}

async function renderTagOptions(){
  const sel = $("#tagSelect");
  if(!sel) return;

  const all = await getAllMemories();
  const tags = uniqueTags(all.filter(m => !isSealed(m)));
  const chosen = sel.value;

  // reset, keep "All tags"
  sel.innerHTML = `<option value="">All tags</option>`;
  for(const t of tags){
    const opt = document.createElement("option");
    opt.value = t;
    opt.textContent = t;
    sel.appendChild(opt);
  }
  sel.value = tags.includes(chosen) ? chosen : "";
}

function sortMemories(memories, dir){
  return [...memories].sort((a,b) => {
    const da = new Date(a.date);
    const db = new Date(b.date);
    return dir === "asc" ? da - db : db - da;
  });
}

// ---------- Memories rendering ----------
async function filterMemories(){
  const q = ($("#searchInput")?.value || "").trim().toLowerCase();
  const tag = $("#tagSelect")?.value || "";
  const dir = $("#sortSelect")?.value || "desc";

  const { list: cloud, error } = await fetchCloudMemories();
  // hide future memories
  let list = cloud.filter(m => !isSealed(m));

  if(tag){
    list = list.filter(m => (m.tags || []).includes(tag));
  }
  if(q){
    list = list.filter(m => {
      const blob = `${m.title} ${m.story} ${(m.tags||[]).join(" ")}`.toLowerCase();
      return blob.includes(q);
    });
  }

  list = sortMemories(list, dir);
  list.sort((a,b) => isWelcome(b) - isWelcome(a)); // welcome guide stays first
  renderMemories(list);
  if(error) $("#memoriesList")?.insertAdjacentHTML("afterbegin",
    `<div class="card"><div class="muted">Could not load your saved memories. Check the connection and open this tab again.</div></div>`);
}

function renderMemories(memories){
  const wrap = $("#memoriesList");
  if(!wrap) return;

  wrap.innerHTML = "";

  if(memories.length === 0){
    wrap.innerHTML = `<div class="card"><div class="muted">No matches. Try a different search/tag.</div></div>`;
    return;
  }

  for(const m of memories){
    const el = document.createElement("article");
    el.className = "card mem-card";
    el.innerHTML = `
      <div class="top">
        <div>
          <h3 class="mem-title">${escapeHtml(m.title)}</h3>
          <div class="muted small">${escapeHtml(m.story)}</div>
        </div>
        <div class="mem-date">${isWelcome(m) ? `<span class="tag">✦ Welcome</span> ` : m.locked ? "🔒 " : ""}${escapeHtml(m.date)}</div>
      </div>
      <div class="tags">
        ${(m.tags||[]).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join("")}
      </div>
    `;
    el.style.cursor = "pointer";
    el.addEventListener("click", () => openMemoryModal(m));
    wrap.appendChild(el);
  }
}

// ---------- Modal (supports image + video) ----------
function openModal({ kind, src, caption }){
  const img = $("#modalImg");
  const vid = $("#modalVideo");
  const cap = $("#modalCaption");

  if(img){ img.style.display = "none"; img.src = ""; }
  if(vid){ vid.style.display = "none"; vid.pause?.(); vid.src = ""; }
  if(cap) cap.textContent = caption || "";

  if(kind === "video"){
    if(vid){
      vid.src = src;
      vid.style.display = "block";
    }
  } else {
    if(img){
      img.src = src;
      img.alt = caption || "Media";
      img.style.display = "block";
    }
  }

  $("#modal").classList.add("show");
  $("#modal").setAttribute("aria-hidden", "false");
}

function closeModal(){
  $("#modal").classList.remove("show");
  $("#modal").setAttribute("aria-hidden", "true");

  const img = $("#modalImg");
  const vid = $("#modalVideo");

  if(img){ img.src = ""; img.style.display = "none"; }
  if(vid){ vid.pause?.(); vid.src = ""; vid.style.display = "none"; }

  $("#modalCaption").textContent = "";
}

// ---------- Memory modal (media buttons, edit, lock) ----------
async function openMemoryModal(m){
  // Start with no image shown until user picks media
  const modalImg = $("#modalImg");
  if(modalImg){
    modalImg.src = "";
    modalImg.style.display = "none";
  }
  const modalVid = $("#modalVideo");
  if(modalVid){
    modalVid.pause?.();
    modalVid.src = "";
    modalVid.style.display = "none";
  }

  const tagsHtml = (m.tags || []).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join("");

  const mediaButtons = (m.media || []).map((x, i) => {
    const label =
      x.type?.startsWith("image/") ? `Photo ${i+1}` :
      x.type?.startsWith("video/") ? `Video ${i+1}` :
      x.type?.startsWith("audio/") ? `Audio ${i+1}` :
      `Media ${i+1}`;

    return `<button class="media-btn" data-media-id="${escapeHtml(x.id)}" data-media-type="${escapeHtml(x.type)}">
      ${label}
    </button>`;
  }).join("");

  const actions = isWelcome(m)
    ? `<div class="muted small" style="margin-top:14px;">✦ Welcome guide · read-only</div>`
    : `<div class="mem-modal-media">
        ${m.locked ? "" : `<button type="button" class="media-btn" id="memEditBtn">Edit</button>`}
        <button type="button" class="media-btn" id="memLockBtn">${m.locked ? "Unlock" : "Lock"}</button>
        <div id="memStatus" class="muted small" role="status">${m.locked ? "🔒 Locked: protected from changes." : ""}</div>
      </div>`;

  $("#modalCaption").innerHTML = `
    <div class="mem-modal-title">${escapeHtml(m.title)}</div>
    <div class="mem-modal-date">${escapeHtml(m.date)}</div>
    <div class="mem-modal-story">${escapeHtml(m.story)}</div>
    <div class="mem-modal-tags">${tagsHtml}</div>
    ${mediaButtons ? `<div class="mem-modal-media">${mediaButtons}</div>` : `<div class="muted small" style="margin-top:12px;">No media attached.</div>`}
    <div id="memMediaSlot" style="margin-top:14px;"></div>
    ${actions}
  `;

  $("#modal").classList.add("show");
  $("#modal").setAttribute("aria-hidden", "false");
  $("#modal .modal-inner").scrollTop = 0; // long stories always open at the top

  $("#memEditBtn")?.addEventListener("click", () => { closeModal(); startMemoryEdit(m); });
  $("#memLockBtn")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    const res = await updateMemory(m, { locked: !m.locked });
    await filterMemories();
    if(res.error){
      flash($("#memStatus"), res.error, 0);
      e.target.disabled = false;
      return;
    }
    const fresh = { ...res.row, tags: parseList(res.row.tags), media: parseList(res.row.media) };
    await openMemoryModal(fresh);
    flash($("#memStatus"), fresh.locked ? "🔒 Memory locked." : "Memory unlocked. You can edit it now.", 0);
  });

  $$("#modalCaption [data-media-id]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();

      const id = btn.getAttribute("data-media-id");
      const type = btn.getAttribute("data-media-type") || "";
      const slot = $("#memMediaSlot");

      // Clear previous
      if(slot) slot.innerHTML = `<div class="muted small">Loading…</div>`;
      if(modalImg){ modalImg.style.display = "none"; modalImg.src = ""; }
      if(modalVid){ modalVid.pause?.(); modalVid.style.display = "none"; modalVid.src = ""; }

      const { data } = await safe(sb().from("media").select("*").eq("id", id));
      let url = data?.[0] ? await signedUrl(data[0].path) : null;
      if(!url){
        const blob = await mediaGet(id); // not uploaded yet, but present on this device
        if(blob) url = URL.createObjectURL(blob);
      }
      if(!slot) return;
      if(!url){
        slot.innerHTML = `<div class="muted small">This file could not be loaded. If it was added with the old version, open the app on that device and upload it.</div>`;
        return;
      }
      slot.innerHTML = "";

      if(type.startsWith("image/")){
        if(modalImg){
          modalImg.src = url;
          modalImg.style.display = "block";
        }
      } else if(type.startsWith("video/")){
        if(modalVid){
          modalVid.src = url;
          modalVid.style.display = "block";
        }
      } else if(type.startsWith("audio/")){
        slot.innerHTML = `<audio src="${escapeHtml(url)}" controls style="width:100%;"></audio>`;
      } else {
        slot.innerHTML = `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">Open file</a>`;
      }
    });
  });
}

// ---------- Quotes ----------
function initQuotes(){
  if(!Array.isArray(QUOTES) || !QUOTES.length) return;
  const q = QUOTES[Math.floor(Math.random() * QUOTES.length)];
  $("#quoteText").textContent = q;
}

// ---------- Gallery (cloud-backed) ----------
function initGalleryUI(){
  const addBtn = $("#galleryAddBtn");
  const fileInput = $("#galleryFileInput");
  const status = $("#galleryStatus");

  if(!addBtn || !fileInput) return;

  addBtn.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || [])
      .filter(f => ["image","video"].includes(kindFromMime(f.type)));
    fileInput.value = "";
    if(!files.length){ flash(status, "No valid image/video selected."); return; }

    addBtn.disabled = true;
    const { errors } = await uploadFiles(files, "standalone", msg => flash(status, msg, 0));
    addBtn.disabled = false;

    if(errors.length) flash(status, `Upload failed: ${errors[0]}`, 8000);
    else flash(status, `Added ${files.length} file(s).`);
    renderGallery();
  });

  $("#gallerySearchInput")?.addEventListener("input", () => renderGallery());
  $("#galleryFilterSelect")?.addEventListener("change", () => renderGallery());
}

// Media attached only to a still-sealed time capsule stays hidden
async function mediaVisibility(){
  const { list } = await fetchCloudMemories();
  const sealed = new Set(), open = new Set();
  for(const m of list){
    for(const x of m.media) (isSealed(m) ? sealed : open).add(x.id);
  }
  return {
    inMemory: (it) => it.source === "memory" || open.has(it.id),
    hidden: (it) => it.source === "memory" && sealed.has(it.id) && !open.has(it.id)
  };
}

function matchesSearch(it, q){
  return !q || `${it.title || ""} ${(it.tags||[]).join(" ")}`.toLowerCase().includes(q);
}

let galleryRun = 0;
async function renderGallery(){
  const grid = $("#galleryGrid");
  if(!grid) return;
  const run = ++galleryRun; // a newer render cancels an older one (no duplicate tiles)
  if(!grid.children.length) grid.innerHTML = `<div class="card"><div class="muted">Loading…</div></div>`;

  const q = ($("#gallerySearchInput")?.value || "").trim().toLowerCase();
  const filter = ($("#galleryFilterSelect")?.value || "all");

  const [{ items: all, error }, vis] = await Promise.all([fetchCloudMedia(), mediaVisibility()]);
  if(run !== galleryRun) return;
  if(error){
    grid.innerHTML = `<div class="card"><div class="muted">Could not load the gallery. Open this tab again to retry.</div></div>`;
    return;
  }

  const items = all.filter(it =>
    (it.kind === "image" || it.kind === "video") && !vis.hidden(it) && matchesSearch(it, q) &&
    !(filter === "fromMemories" && !vis.inMemory(it)) &&
    !(filter === "standalone" && vis.inMemory(it)));

  if(items.length === 0){
    grid.innerHTML = `<div class="card"><div class="muted">
      No gallery media yet. Use <b>+ Add photos/videos</b> or attach media to a memory.
    </div></div>`;
    return;
  }

  const signed = await safe(sb().storage.from(MEDIA_BUCKET).createSignedUrls(items.map(i => i.path), URL_TTL));
  if(run !== galleryRun) return;
  const urls = new Map((signed.data || []).filter(s => !s.error).map(s => [s.path, s.signedUrl]));

  grid.innerHTML = "";
  for(const it of items){
    const url = urls.get(it.path);
    const caption = it.title || "";

    const box = document.createElement("div");
    box.className = "thumb";
    const missing = () => { box.innerHTML = `<div class="cap">File unavailable: ${escapeHtml(caption)}</div>`; };

    if(!url){
      missing();
    } else {
      box.innerHTML = it.kind === "video"
        ? `<video src="${escapeHtml(url)}" preload="metadata" muted></video>
           <div class="cap">${escapeHtml(caption)}</div>`
        : `<img src="${escapeHtml(url)}" alt="${escapeHtml(caption || "Photo")}" loading="lazy" />
           <div class="cap">${escapeHtml(caption)}</div>`;
      box.querySelector("img,video").addEventListener("error", missing);
      box.addEventListener("click", async () => {
        const fresh = await signedUrl(it.path); // links expire after an hour
        if(fresh) openModal({ kind: it.kind, src: fresh, caption });
      });
    }

    grid.appendChild(box);
  }
}

// ---------- Audio (cloud-backed) ----------
let audioRun = 0;
async function renderAudioList(){
  const list = $("#audioList");
  if(!list) return;
  const run = ++audioRun;
  if(!list.children.length) list.innerHTML = `<div class="card"><div class="muted">Loading…</div></div>`;

  const q = ($("#audioSearchInput")?.value || "").trim().toLowerCase();
  const [{ items: all, error }, vis] = await Promise.all([fetchCloudMedia(), mediaVisibility()]);
  if(run !== audioRun) return;
  if(error){
    list.innerHTML = `<div class="card"><div class="muted">Could not load audio. Open this tab again to retry.</div></div>`;
    return;
  }

  const items = all.filter(it => it.kind === "audio" && !vis.hidden(it) && matchesSearch(it, q));

  if(items.length === 0){
    list.innerHTML = `<div class="card"><div class="muted">No audio yet. Use <b>+ Add audio</b>.</div></div>`;
    return;
  }

  list.innerHTML = "";

  for(const it of items){
    const row = document.createElement("div");
    row.className = "card";
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.justifyContent = "space-between";
    row.style.gap = "12px";

    row.innerHTML = `
      <div>
        <div style="font-weight:800;">${escapeHtml(it.title || "Audio")}</div>
        <div class="muted small">${localDate(new Date(it.created_at || Date.now()))}</div>
      </div>
      <button class="ghost" type="button" data-play="${escapeHtml(it.id)}">Play</button>
    `;

    row.querySelector("[data-play]").addEventListener("click", async () => {
      const url = await signedUrl(it.path);
      if(!url){ flash($("#audioStatus"), "This file could not be loaded.", 5000); return; }
      const player = $("#audioPlayer");
      player.src = url;
      player.play?.()?.catch(() => flash($("#audioStatus"), "This browser could not play that recording.", 5000));
    });

    list.appendChild(row);
  }
}

function initAudioUI(){
  const addBtn = $("#audioAddBtn");
  const fileInput = $("#audioFileInput");
  const status = $("#audioStatus");

  if(!addBtn || !fileInput) return;

  addBtn.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []).filter(f => kindFromMime(f.type) === "audio");
    fileInput.value = "";
    if(!files.length){ flash(status, "No valid audio selected."); return; }

    const { errors } = await uploadFiles(files, "standalone", msg => flash(status, msg, 0));
    if(errors.length) flash(status, `Upload failed: ${errors[0]}`, 8000);
    else flash(status, `Added ${files.length} audio file(s).`);
    renderAudioList();
  });

  $("#audioSearchInput")?.addEventListener("input", () => renderAudioList());
}

// ---------- Voice recording ----------
let activeRecorder = null;

function initVoiceRecorder(){
  const btn = $("#audioRecordBtn");
  const status = $("#audioStatus");
  if(!btn) return;
  const idleLabel = btn.textContent;
  let timer = null;

  btn.addEventListener("click", async () => {
    if(activeRecorder){ activeRecorder.stop(); return; }

    if(!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder){
      flash(status, "Voice recording needs a newer browser and an https:// address.", 8000);
      return;
    }
    btn.disabled = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // MP4 first: it plays on the widest range of phones and computers
      const mime = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/ogg;codecs=opus"]
        .find(t => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, { ...(mime && { mimeType: mime }), audioBitsPerSecond: 64000 });
      const chunks = [];
      const started = Date.now();

      rec.ondataavailable = (e) => { if(e.data.size) chunks.push(e.data); };
      rec.onstop = async () => {
        clearInterval(timer);
        stream.getTracks().forEach(t => t.stop());
        activeRecorder = null;
        btn.textContent = idleLabel;
        btn.setAttribute("aria-pressed", "false");

        const type = (rec.mimeType || mime || "audio/webm").split(";")[0];
        const blob = new Blob(chunks, { type });
        if(!blob.size){ flash(status, "Nothing was recorded.", 5000); return; }

        btn.disabled = true;
        flash(status, "Uploading recording…", 0);
        const now = new Date();
        const res = await uploadMedia(blob, { title: `Voice note ${localDate(now)} ${now.toTimeString().slice(0,5)}` });
        btn.disabled = false;
        flash(status, res.ok ? "Voice note saved." : `Not uploaded: ${res.error}. It is kept on this device.`, res.ok ? 2500 : 0);
        await renderSyncBanner();
        renderAudioList();
      };

      rec.start(1000);
      activeRecorder = rec;
      btn.setAttribute("aria-pressed", "true");
      const tick = () => {
        const s = Math.floor((Date.now() - started) / 1000);
        btn.textContent = `■ Stop (${Math.floor(s/60)}:${String(s%60).padStart(2,"0")})`;
        if(s >= 3600) rec.stop();
      };
      tick();
      timer = setInterval(tick, 500);
      flash(status, "Recording…", 0);
    } catch(err){
      stream?.getTracks().forEach(t => t.stop());
      console.error("Recording failed:", err);
      flash(status, err.name === "NotAllowedError" ? "Microphone permission was denied. Allow it in your browser settings."
        : err.name === "NotFoundError" ? "No microphone was found." : "Recording could not start.", 8000);
    } finally {
      btn.disabled = false;
    }
  });
}

// ---------- Notes ----------
const SEEDED_NOTE_TEXT = ["Start writing here...", "Welcome to your vault notes!"]; // old fake placeholders
const notesCacheKey = () => `fv_notes_v2:${currentUser.id}`; // one cache per account

// Note content is HTML, so strip anything that could run code
function cleanHtml(html){
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  doc.querySelectorAll("script,style,iframe,object,embed,link,meta,form,base,svg,math").forEach(n => n.remove());
  doc.body.querySelectorAll("*").forEach(el => {
    for(const a of Array.from(el.attributes)){
      if(a.name.startsWith("on") || /^\s*(javascript|data|vbscript):/i.test(a.value)) el.removeAttribute(a.name);
    }
  });
  return doc.body.innerHTML;
}

function noteFromRow(row){
  const content = SEEDED_NOTE_TEXT.includes(row.content) ? "" : cleanHtml(row.content);
  return {
    id: row.id, title: row.title || "Untitled Note", content, tags: parseList(row.tags),
    updatedAt: row.updated_at, locked: !!row.locked, version: row.version ?? 1, dirty: false
  };
}

const newNote = (title, extra = {}) => ({
  id: crypto.randomUUID(), title, content: "", tags: [], updatedAt: new Date().toISOString(),
  locked: false, version: null, dirty: false, ...extra
});

let notesApi = null;

async function initNotes() {
  const notesBox = document.getElementById('notesBox');
  const saveNotesBtn = document.getElementById('saveNotesBtn');
  const editBtn = document.getElementById('editNotesBtn');
  const clearBtn = document.getElementById('clearNotesBtn');
  const saveStatus = document.getElementById('saveStatus');

  if (!notesBox) return;

  // 1. CLEAN ELEMENT FINDERS (Using explicit IDs)
  const pageSelect = document.getElementById('notesPageSelect');
  const newBtn = document.getElementById('notesNewBtn');
  const renameBtn = document.getElementById('notesRenameBtn');
  const deleteBtn = document.getElementById('notesDeleteBtn');
  const indexBtn = document.getElementById('notesIndexBtn');
  const searchInput = document.getElementById('notesSearch');
  const tagInput = document.getElementById('notesTagInput');
  const tagList = document.getElementById('notesTagList');

  let localPages = [];
  let currentPageId = null;
  let queue = Promise.resolve(); // saves run one at a time

  const current = () => localPages.find(p => p.id === currentPageId);

  function writeCache(){
    try { localStorage.setItem(notesCacheKey(), JSON.stringify(localPages)); }
    catch(e){ console.warn("Note cache is full:", e); }
  }
  function readCache(){
    try { return JSON.parse(localStorage.getItem(notesCacheKey())) || []; } catch { return []; }
  }

  // 2. Cloud is the source of truth; unsaved edits on this device are laid on top
  async function loadPages(){
    const { data, error } = await safe(window.supabaseClient
      .from('notes').select('*').eq('user_id', currentUser.id));
    const known = localPages.length ? localPages : readCache();

    if(error){
      console.error("Fetching cloud notes failed:", error);
      localPages = known;
      flash(saveStatus, "Offline: showing the copy on this device.", 0);
      return;
    }
    const cloud = (data || []).map(noteFromRow);
    for(const draft of known.filter(p => p.dirty)){
      const i = cloud.findIndex(p => p.id === draft.id);
      if(i === -1) cloud.push({ ...draft, version: null, locked: false });
      else if(cloud[i].version === draft.version) cloud[i] = draft;
      else if(cloud[i].content !== draft.content){
        cloud.push(newNote(`${draft.title} (unsaved copy)`, { content: draft.content, tags: draft.tags, dirty: true }));
      }
    }
    // a brand-new blank page that was never saved
    for(const p of known){
      if(p.version === null && !p.dirty && !cloud.length) cloud.push(p);
    }
    localPages = cloud.length ? cloud : [newNote('My First Note')];
    writeCache();
  }

  // 3. Saving: insert new pages, update existing ones only if unchanged elsewhere
  function savePage(page, extra = {}){
    const run = queue.then(async () => {
      const snapshot = { title: page.title, content: page.content, tags: JSON.stringify(page.tags || []) };
      const row = { ...snapshot, ...extra, updated_at: new Date().toISOString() };
      const table = () => window.supabaseClient.from('notes');
      const res = page.version === null
        ? await safe(table().insert([{ id: page.id, user_id: currentUser.id, ...row }]).select())
        : await safe(table().update(row).eq('id', page.id).eq('version', page.version).select());

      if(res.error) return { error: res.error.message };
      if(!res.data || !res.data.length) return { conflict: true };
      const saved = res.data[0];
      page.version = saved.version ?? 1;
      page.locked = !!saved.locked;
      page.updatedAt = saved.updated_at;
      page.dirty = page.content !== snapshot.content || page.title !== snapshot.title ||
                   JSON.stringify(page.tags || []) !== snapshot.tags;
      writeCache();
      return { ok: true };
    });
    queue = run.catch(() => {});
    return run;
  }

  async function handleConflict(){
    await loadPages();
    renderPageList(searchInput?.value || "");
    flash(saveStatus, "This note changed on another device. The latest version is loaded; any unsaved text of yours is in a separate copy.", 0);
  }

  // Saves every page with unsaved changes
  async function syncDirty(){
    for(const page of localPages.filter(p => p.dirty && !p.locked)){
      const res = await savePage(page);
      if(res.conflict) return handleConflict();
      if(res.error){ flash(saveStatus, "❌ Not synced yet. Your text is kept on this device.", 0); return; }
    }
  }

  // 4. Rendering
  function renderPageList(filterQuery = "") {
    if (!pageSelect) return;
    pageSelect.innerHTML = "";

    const term = filterQuery.toLowerCase();
    const filtered = localPages.filter(p => !term ||
      (p.title || "").toLowerCase().includes(term) ||
      (p.content || "").toLowerCase().includes(term) ||
      (p.tags || []).some(t => t.toLowerCase().includes(term)));

    filtered.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = (p.locked ? '🔒 ' : '') + p.title + (p.tags && p.tags.length ? ` [${p.tags.join(', ')}]` : '');
      pageSelect.appendChild(opt);
    });

    if (!filtered.some(p => p.id === currentPageId) && filtered.length) currentPageId = filtered[0].id;
    else if (!localPages.some(p => p.id === currentPageId)) currentPageId = null;
    if (currentPageId) pageSelect.value = currentPageId;

    loadPageIntoDashboard();
  }

  function loadPageIntoDashboard() {
    const page = current();
    const html = page?.content || "";
    if(notesBox.innerHTML !== html) notesBox.innerHTML = html; // keeps the cursor where it is
    applyLockState();
    renderTags();
  }

  function applyLockState(){
    const page = current();
    const locked = !!page?.locked;
    const editable = !!page && !locked;
    notesBox.contentEditable = String(editable);
    notesBox.classList.toggle("locked", locked);
    notesBox.setAttribute("aria-readonly", String(!editable));
    [renameBtn, deleteBtn, clearBtn, tagInput, saveNotesBtn, ...$$(".small-tool-btn")]
      .forEach(el => el && (el.disabled = !editable));
    if(editBtn) editBtn.disabled = !locked;
  }

  function renderTags(){
    if(!tagList) return;
    tagList.innerHTML = "";
    const page = current();
    for(const t of page?.tags || []){
      const chip = document.createElement("span");
      chip.className = "notes-tag";
      chip.textContent = t;
      if(!page.locked){
        const x = document.createElement("button");
        x.type = "button";
        x.textContent = "×";
        x.setAttribute("aria-label", `Remove tag ${t}`);
        x.addEventListener("click", () => {
          page.tags = page.tags.filter(v => v !== t);
          changed(page);
        });
        chip.appendChild(x);
      }
      tagList.appendChild(chip);
    }
  }

  function changed(page){
    page.dirty = true;
    writeCache();
    renderPageList(searchInput?.value || "");
    syncDirty();
  }

  // 5. EVENT HANDLERS
  notesBox.addEventListener('input', () => {
    const page = current();
    if(!page || page.locked) return;
    // browsers leave a stray <br> behind, which would hide the placeholder
    if(/^(<br>|<div><br><\/div>)$/.test(notesBox.innerHTML)) notesBox.innerHTML = "";
    page.content = notesBox.innerHTML;
    page.dirty = true;
    writeCache();
    flash(saveStatus, "Unsaved changes", 0);
  });

  // Paste as plain text so foreign markup never enters a note
  notesBox.addEventListener('paste', (e) => {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });

  pageSelect?.addEventListener('change', (e) => {
    currentPageId = e.target.value;
    flash(saveStatus, "", 0);
    loadPageIntoDashboard();
    syncDirty();
  });

  newBtn?.addEventListener('click', () => {
    const title = prompt("Enter a title for your new note page:");
    if (!title || !title.trim()) return;

    const page = newNote(title.trim());
    localPages.push(page);
    currentPageId = page.id;
    if(searchInput) searchInput.value = "";
    changed(page);
    notesBox.focus();
  });

  renameBtn?.addEventListener('click', () => {
    const page = current();
    if (!page || page.locked) return;

    const newTitle = prompt("Enter new title for this page:", page.title);
    if (!newTitle || !newTitle.trim()) return;

    page.title = newTitle.trim();
    changed(page);
  });

  deleteBtn?.addEventListener('click', async () => {
    const page = current();
    if (!page || page.locked) return;

    if (!confirm(`Are you sure you want to completely delete "${page.title}"?`)) return;
    await queue;

    if (page.version !== null) {
      const { data, error } = await safe(window.supabaseClient.from('notes').delete()
        .eq('id', page.id).eq('version', page.version).select());
      if (error) { flash(saveStatus, `❌ Not deleted: ${error.message}`, 0); return; }
      if (!data.length) { page.dirty = false; return handleConflict(); }
    }

    localPages = localPages.filter(p => p.id !== page.id);
    if(!localPages.length) localPages = [newNote('My First Note')];
    currentPageId = localPages[0].id;
    writeCache();
    renderPageList(searchInput?.value || "");
    flash(saveStatus, "Note deleted.");
  });

  clearBtn?.addEventListener('click', () => {
    const page = current();
    if(!page || page.locked || !page.content) return;
    if(!confirm(`Clear all text on "${page.title}"? Nothing changes in the cloud until you save.`)) return;
    notesBox.innerHTML = "";
    notesBox.dispatchEvent(new Event('input'));
  });

  // Save & Lock
  saveNotesBtn?.addEventListener('click', async () => {
    const page = current();
    if(!page || page.locked) return;
    saveNotesBtn.disabled = true;
    notesBox.contentEditable = "false"; // nothing can change while it is being locked
    flash(saveStatus, "Saving…", 0);
    const res = await savePage(page, { locked: true });
    if(res.conflict) return handleConflict();
    renderPageList(searchInput?.value || "");
    if(res.error) flash(saveStatus, `❌ Not saved to the cloud (${res.error}). Your text is kept on this device.`, 0);
    else {
      flash(saveStatus, "🔒 Saved and locked.", 4000);
      syncDirty();
    }
  });

  // Edit = unlock
  editBtn?.addEventListener('click', async () => {
    const page = current();
    if(!page || !page.locked) return;
    editBtn.disabled = true;
    const { data, error } = await safe(window.supabaseClient.from('notes')
      .update({ locked: false }).eq('id', page.id).eq('version', page.version).select());
    if(error){ applyLockState(); flash(saveStatus, `❌ Could not unlock: ${error.message}`, 0); return; }
    if(!data.length) return handleConflict();
    Object.assign(page, noteFromRow(data[0]));
    writeCache();
    renderPageList(searchInput?.value || "");
    notesBox.focus();
    flash(saveStatus, "Unlocked. You can edit now.");
  });

  indexBtn?.addEventListener('click', () => {
    const registry = localPages.map((p, idx) => `${idx + 1}. ${p.locked ? '🔒 ' : ''}${p.title} ${p.tags?.length ? `[${p.tags.join(', ')}]` : ''}`).join('\n');
    alert(registry ? "📚 Your Notebook Index:\n\n" + registry : "Your notebook is currently empty.");
  });

  searchInput?.addEventListener('input', (e) => {
    renderPageList(e.target.value);
  });

  tagInput?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const page = current();
    const tagValue = tagInput.value.trim();
    if (!page || page.locked || !tagValue) return;
    if (!page.tags.includes(tagValue)) {
      page.tags.push(tagValue);
      tagInput.value = "";
      changed(page);
    }
  });

  // Pick up changes made on other devices
  async function refresh(){
    await queue;
    await loadPages();
    renderPageList(searchInput?.value || "");
    await syncDirty();
  }
  window.addEventListener('focus', refresh);
  window.addEventListener('online', refresh);

  notesApi = {
    refresh,
    hasUnsaved: () => localPages.some(p => p.dirty),
    pages: () => localPages,
    clearCache: () => { if(!localPages.some(p => p.dirty)) localStorage.removeItem(notesCacheKey()); }
  };

  flash(saveStatus, "Loading cloud records...", 0);
  applyLockState();
  await loadPages();
  if (saveStatus?.textContent === "Loading cloud records...") flash(saveStatus, "", 0);
  renderPageList();
  await importOldDeviceNotes();

  // Notes saved by the old version under a shared key: offer once, never delete the original
  async function importOldDeviceNotes(){
    const flag = `fv_notes_v1_checked:${currentUser.id}`;
    if(localStorage.getItem(flag)) return;
    let old = [];
    try { old = JSON.parse(localStorage.getItem("fv_notes_pages_v1")) || []; } catch {}
    const missing = old.filter(o => {
      const text = SEEDED_NOTE_TEXT.includes(o.content) ? "" : cleanHtml(o.content);
      return text && !localPages.some(p => p.id === o.id || p.content === text);
    });
    if(missing.length && confirm(`${missing.length} older note(s) exist only on this device. Add them to ${currentUser.email}? Only continue if they are yours.`)){
      for(const o of missing) localPages.push(newNote(o.title || "Recovered note", { content: cleanHtml(o.content), tags: parseList(o.tags), dirty: true }));
      writeCache();
      renderPageList();
      await syncDirty();
    }
    localStorage.setItem(flag, "1");
  }
}

// ---------- Add / edit memory ----------
let editingMemory = null;

function resetMemoryForm(){
  editingMemory = null;
  ["#newDate", "#newTitle", "#newStory", "#newTags", "#newMedia", "#newUnlockDate"]
    .forEach(s => { if($(s)) $(s).value = ""; });
  $("#newTitle").placeholder = "Title";
  delete $("#newTitle").dataset.fallback;
  $("#unlockDateWrapper").style.display = "none";
  $("#addMemoryHeading").textContent = "Add a memory";
  $("#addMemoryBtn").textContent = "Add";
  $("#cancelEditBtn").hidden = true;
}

function openMemoryForm(){
  $("#addMemoryBody")?.classList.remove("collapsed");
  const label = $("#toggleAddMemory .small");
  if(label) label.textContent = "tap to collapse";
  $("#addMemoryBody")?.scrollIntoView({ behavior: 'smooth' });
}

function startMemoryEdit(m){
  if(isWelcome(m)) return;
  setActiveSection("memories");
  resetMemoryForm();
  editingMemory = m;
  $("#newDate").value = m.date || "";
  $("#newTitle").value = m.title || "";
  $("#newStory").value = m.story || "";
  $("#newTags").value = (m.tags || []).join(", ");
  if(m.unlockDate){
    $("#newUnlockDate").value = m.unlockDate;
    $("#unlockDateWrapper").style.display = "block";
  }
  $("#addMemoryHeading").textContent = "Edit memory";
  $("#addMemoryBtn").textContent = "Save changes";
  $("#cancelEditBtn").hidden = false;
  openMemoryForm();
}

async function initAddMemory(){
  const status = $("#addStatus");
  const btn = $("#addMemoryBtn");
  if(!btn) return;

  $("#cancelEditBtn")?.addEventListener("click", resetMemoryForm);

  btn.addEventListener("click", async () => {
    const date = ($("#newDate").value || "").trim() || localDate();
    const title = ($("#newTitle").value || "").trim() || $("#newTitle").dataset.fallback || "";
    const story = ($("#newStory").value || "").trim();
    const tags = ($("#newTags").value || "")
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);

    // Grab the unlock date from the form
    const unlockDate = $("#newUnlockDate")?.value || null;

    if(!title || !story){
      flash(status, "Title and story are required.", 4000);
      return;
    }
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))){
      flash(status, "Date must look like YYYY-MM-DD.", 4000);
      return;
    }
    if (!window.supabaseClient) {
      flash(status, "Error: Database disconnected.", 5000);
      return;
    }

    btn.disabled = true;
    try {
      const files = Array.from($("#newMedia")?.files || []);
      const { done, errors } = await uploadFiles(files, "memory", msg => flash(status, msg, 0));
      if(errors.length && done.length < files.length){
        flash(status, `Not saved: ${errors[0]}`, 8000);
        return;
      }

      const media = [...(editingMemory?.media || []), ...done]
        .filter((x, i, all) => all.findIndex(y => y.id === x.id) === i);
      // Convert arrays to text strings so they fit in our database columns
      const row = {
        date, title, story,
        tags: JSON.stringify(tags),
        media: JSON.stringify(media),
        "unlockDate": unlockDate
      };

      const wasEdit = !!editingMemory;
      const error = wasEdit
        ? (await updateMemory(editingMemory, row)).error
        : (await safe(window.supabaseClient.from('memories').insert([row]))).error?.message;

      if (error) {
        console.error("Failed to save to cloud:", error);
        flash(status, `Error saving to cloud: ${error}`, 8000);
        if(wasEdit) await refreshMemoryViews();
        return;
      }

      resetMemoryForm();
      const waiting = errors.length ? " Some files are still waiting to upload." : "";
      flash(status, (wasEdit ? "Changes saved." : unlockDate > localDate() ? `Sealed until ${unlockDate}.` : "Added.") + waiting, 4000);
      await refreshMemoryViews();

      // refresh Gallery/Audio because memory attachments should appear there
      renderGallery();
      renderAudioList();
    } finally {
      btn.disabled = false;
    }
  });
}
 // ---------- Backup ----------
async function initBackup() {
  if (!window.supabaseClient) {
    console.warn("Supabase is offline: Backup sync features are disabled.");
    return;
  }
  const exportBtn = $("#exportBtn");
  const importBtn = $("#importBtn");
  const importFile = $("#importFile");
  exportBtn?.addEventListener("click", async () => {
    exportBtn.textContent = "Exporting... (Please wait)";
    exportBtn.disabled = true;
    try {
      // Everything is read from the account, so the backup is the same on every device
      const mem = await fetchCloudMemories();
      const med = await fetchCloudMedia();
      if(mem.error || med.error) throw new Error("Could not read your data.");
      await notesApi?.refresh();

      const mediaMeta = [];
      const mediaData = {};
      let missing = 0;
      for (const it of med.items) {
        const { data } = await safe(sb().storage.from(MEDIA_BUCKET).download(it.path));
        if (!data) { missing++; continue; }
        mediaMeta.push({ id: it.id, kind: it.kind, mime: it.mime, title: it.title,
          createdAt: Date.parse(it.created_at), tags: it.tags, source: it.source });
        mediaData[it.id] = await blobToBase64(data.type ? data : new Blob([data], { type: it.mime }));
      }
      // Assemble everything into a single V2 Backup Object
      const backup = {
        version: 2,
        memories: mem.list.filter(m => !isWelcome(m)), // every account has its own
        notes: notesApi?.pages() || [],
        mediaMeta,
        mediaData
      };
      const outBlob = new Blob([JSON.stringify(backup)], { type: "application/json" });
      const url = URL.createObjectURL(outBlob);

      const a = document.createElement("a");
      a.href = url;
      a.download = `my-vault-backup-${localDate()}.json`;
      a.click();

      setTimeout(() => URL.revokeObjectURL(url), 10000);
      if(missing) alert(`${missing} file(s) could not be downloaded and are NOT in this backup.`);
    } catch (err) {
      console.error("Export failed", err);
      alert("Export failed: " + err.message);
    } finally {
      exportBtn.textContent = "Export backup (JSON)";
      exportBtn.disabled = false;
    }
  });

  importBtn?.addEventListener("click", async () => {
    const file = importFile?.files?.[0];

    if(!file) {
      alert("Please select a .json backup file first.");
      return;
    }

    importBtn.textContent = "Importing...";
    importBtn.disabled = true;

    try {
      const data = JSON.parse(await file.text());
      const v1 = Array.isArray(data);
      if (!v1 && data.version !== 2) throw new Error("Unknown backup format.");
      const failures = [];

      // Media first. Existing items are never overwritten.
      for (const meta of data.mediaMeta || []) {
        const b64 = data.mediaData?.[meta.id];
        if (!b64) continue;
        const res = await uploadMedia(dataURItoBlob(b64), { ...meta });
        if (!res.ok) failures.push(res.error);
      }

      // Memories: add only the ones that are not already there
      const have = await fetchCloudMemories();
      if (have.error) throw new Error("Could not read your existing memories.");
      const keyOf = (m) => JSON.stringify([m.date, m.title, m.story]);
      const seen = new Set(have.list.map(keyOf));
      for (const m of (v1 ? data : data.memories) || []) {
        if (isWelcome(m) || (m.title === WELCOME_MEMORY.title && m.story === WELCOME_MEMORY.story)) continue;
        if (seen.has(keyOf(m))) continue;
        seen.add(keyOf(m));
        const { error } = await safe(sb().from("memories").insert([{
          date: m.date, title: m.title, story: m.story,
          tags: JSON.stringify(parseList(m.tags)), media: JSON.stringify(parseList(m.media)),
          "unlockDate": m.unlockDate || null, locked: !!m.locked
        }]));
        if (error) failures.push(error.message);
      }

      // Notes: add missing pages only
      await notesApi?.refresh();
      for (const n of (!v1 && data.notes) || []) {
        const content = cleanHtml(n.content);
        if (notesApi?.pages().some(p => p.id === n.id || (p.title === n.title && p.content === content))) continue;
        const row = { id: n.id, user_id: currentUser.id, title: n.title, content,
          tags: JSON.stringify(parseList(n.tags)), locked: !!n.locked, updated_at: n.updatedAt || new Date().toISOString() };
        let { error } = await safe(sb().from("notes").insert([row]));
        if (error?.code === "23505") ({ error } = await safe(sb().from("notes").insert([{ ...row, id: crypto.randomUUID() }])));
        if (error) failures.push(error.message);
      }

      // Refresh UI components
      await refreshMemoryViews();
      await notesApi?.refresh();
      await renderSyncBanner();
      renderGallery();
      renderAudioList();

      alert(failures.length ? `Import finished with ${failures.length} problem(s): ${failures[0]}` : "Import complete.");
    } catch (err) {
      console.error("Import failed", err);
      alert("Import failed: " + err.message);
    } finally {
      importBtn.textContent = "Import backup";
      importBtn.disabled = false;
      importFile.value = "";
    }
  });
}
// ---------- Nav / Filters / Modal ----------
// Re-read from the cloud whenever a tab is opened, so other devices' changes appear
function refreshSection(id){
  if(!currentUser) return;
  if(id === "memories") ensureWelcomeMemory().then(refreshMemoryViews);
  if(id === "gallery") renderGallery();
  if(id === "audio") renderAudioList();
  if(id === "notes") notesApi?.refresh();
}

function initNav(){
  $$(".nav-btn[data-section]").forEach(btn => {
    btn.addEventListener("click", () => {
      setActiveSection(btn.dataset.section);
      refreshSection(btn.dataset.section);
    });
  });

  $("#scrollToMemoriesBtn")?.addEventListener("click", () => setActiveSection("memories"));

  $("#signOutBtn")?.addEventListener("click", async () => {
    if(activeRecorder){ alert("Stop the recording before signing out."); return; }
    if(notesApi?.hasUnsaved() && !confirm("Some notes are not synced yet. They stay on this device for your next sign-in. Sign out?")) return;
    notesApi?.clearCache();
    await sb().auth.signOut();
    location.reload();
  });

  window.addEventListener("beforeunload", (e) => {
    if(activeRecorder) e.preventDefault();
  });
}

function initAddMemoryToggle(){
  const body = $("#addMemoryBody");
  const btn = $("#toggleAddMemory");
  if(!body || !btn) return;

  body.classList.add("collapsed");

  btn.addEventListener("click", () => {
    body.classList.toggle("collapsed");
    btn.querySelector(".small").textContent = body.classList.contains("collapsed")
      ? "tap to expand"
      : "tap to collapse";
  });
}

function initFilters(){
  $("#searchInput")?.addEventListener("input", filterMemories);
  $("#tagSelect")?.addEventListener("change", filterMemories);
  $("#sortSelect")?.addEventListener("change", filterMemories);
}
function initModal(){
  $("#closeModal")?.addEventListener("click", closeModal);
  $("#modal")?.addEventListener("click", (e) => {
    if(e.target.id === "modal") closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if(e.key === "Escape") closeModal();
  });
}
async function initVaultRemembers() {
  const container = $("#vaultRememberContent");
  const btn = $("#btnAnotherRemembered");
  if (!container || !btn) return;

  async function showRandomMemory() {
    const allMemories = await getAllMemories();
    
    // THE SECURITY FILTER: Hide time capsules!
    const validMemories = allMemories.filter(m => !isSealed(m));

    // Fallback if the user has no memories added yet
    if (validMemories.length === 0) {
      container.innerHTML = `
        <p class="memory-quote">“A memory will appear here once your vault grows.”</p>
        <p class="memory-meta">— waiting for your story</p>
      `;
      return;
    }
    
    // Pick a random index
    const randomIndex = Math.floor(Math.random() * validMemories.length);
    const m = validMemories[randomIndex];

    // Build the memory preview snippet safely
    container.innerHTML = `
      <p class="memory-quote" style="font-style: italic; font-weight: 600;">
        “${escapeHtml(m.title)}”
      </p>
      <p class="muted small" style="margin-top: 6px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">
        ${escapeHtml(m.story)}
      </p>
      <p class="memory-meta" style="color: var(--olive); font-size: 12px; margin-top: 8px; font-weight: 700;">
        — ${escapeHtml(m.date)}
      </p>
    `;
  }

  // Run once immediately when home loads
  await showRandomMemory();

  // Wire up the button click
  btn.addEventListener("click", async (e) => {
    e.preventDefault();
    await showRandomMemory();
  });
}
// ---------- Home Page Shortcuts ----------
function initHomeShortcuts() {
  const btnNew = $("#btnAddMemory");
  const btnLetter = $("#btnFutureLetter");
  const btnCapsule = $("#btnTimeCapsule");

  const setupMemoriesForm = (titleText, isFutureItem) => {
    // 1. Switch to the Memories tab
    setActiveSection("memories");
    resetMemoryForm();

    // 2. Suggest the title as a placeholder (used if left empty), not as typed text
    if (titleText) {
      $("#newTitle").placeholder = titleText;
      $("#newTitle").dataset.fallback = titleText;
    }

    // 3. Show/Hide Unlock Date logic
    $("#unlockDateWrapper").style.display = isFutureItem ? "block" : "none";

    // 4. Uncollapse the form and scroll to it
    openMemoryForm();
  };

  // Add click listeners
  btnNew?.addEventListener("click", () => setupMemoriesForm("", false));
  btnLetter?.addEventListener("click", () => setupMemoriesForm("Letter to Future Self", true));
  btnCapsule?.addEventListener("click", () => setupMemoriesForm("Time Capsule", true));
}

// ---------- Supabase Authentication Controller ----------
let isSignUpMode = false;

function initAuth() {
  const authSection = $("#auth-section");
  const mainNav = $(".nav");
  const authForm = $("#auth-form");
  const toggleBtn = $("#auth-toggle-btn");
  const statusDiv = $("#auth-status");

  if (!authForm) return;

  // Toggle between Sign In and Sign Up configurations
  toggleBtn?.addEventListener("click", () => {
    isSignUpMode = !isSignUpMode;
    $("#auth-title").textContent = isSignUpMode ? "Create Your Vault Account" : "Welcome to The Vault";
    $("#auth-primary-btn").textContent = isSignUpMode ? "Register Account" : "Sign In";
    toggleBtn.textContent = isSignUpMode ? "Already have an account? Sign In" : "Don't have an account? Sign Up";
  });

  // Handle Form Submission
// Handle Form Submission inside initAuth()
  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!window.supabaseClient) {
      statusDiv.textContent = "Database client offline.";
      return;
    }

    const email = $("#auth-email").value.trim();
    const password = $("#auth-password").value;
    statusDiv.textContent = "Processing... Please wait.";

    if (isSignUpMode) {
      // 1. Sign Up a brand new user account
      const { data, error } = await window.supabaseClient.auth.signUp({ email, password });
      if (error) {
        statusDiv.textContent = `Sign Up Failed: ${error.message}`;
      } else {
        statusDiv.textContent = "Registration successful! Check your email inbox for a verification link.";
      }
    } else {
      // 2. Sign In an existing user account
      const { data, error } = await window.supabaseClient.auth.signInWithPassword({ email, password });
      if (error) {
        statusDiv.textContent = `Login Failed: ${error.message}`;
      } else {
        statusDiv.textContent = "Logged in successfully!";
        
        // Securely evaluate session data state
        await checkUserSession(); // starts the app and opens Home
      }
    }
  });
}
// ---------- Supabase Session Gatekeeper ----------
let appStarted = null;

async function checkUserSession() {
  if (!window.supabaseClient) return false;

  const { data: { session } } = await window.supabaseClient.auth.getSession();
  if (!session) {
    showSection("auth-section");
    return false;
  }
  currentUser = session.user;
  appStarted ||= startApp();   // start once, whether signed in now or earlier
  await appStarted;
  return true;
}

// Utility function to cleanly handle switching between panels
function showSection(sectionId) {
  const sections = document.querySelectorAll(".section");
  sections.forEach(sec => {
    if (sec.id === `${sectionId}-section` || sec.id === sectionId) {
      sec.style.display = "block";
      sec.classList.add("active");
    } else {
      sec.style.display = "none";
      sec.classList.remove("active");
    }
  });

  const mainNav = document.getElementById("main-nav");
  if (mainNav) {
    // Hide navigation options when looking at the login panel
    mainNav.style.display = (sectionId === "auth-section" || sectionId === "auth") ? "none" : "flex";
  }
}

// ---------- Application start (runs once, after sign-in) ----------
async function startApp(){
  setActiveSection("home");

  // Wrapped separately so an error in one module doesn't freeze the app.
  // Buttons are wired first; data loads afterwards.
  const step = (name, fn) => {
    try { return Promise.resolve(fn()).catch(e => console.error(`${name} error:`, e)); }
    catch(e) { console.error(`${name} error:`, e); }
  };
  step("Home shortcuts", initHomeShortcuts);
  step("Filters", initFilters);
  step("Toggle UI", initAddMemoryToggle);
  step("Add Memory", initAddMemory);
  step("Gallery UI", initGalleryUI);
  step("Audio UI", initAudioUI);
  step("Voice recorder", initVoiceRecorder);
  step("Backup", initBackup);
  // the welcome memory must exist before memories are first listed
  step("Welcome memory", ensureWelcomeMemory).then(() => {
    step("Vault Remembers", initVaultRemembers);
    step("Memories", refreshMemoryViews);
  });
  step("Gallery", renderGallery);
  step("Audio", renderAudioList);
  step("Sync banner", () => renderSyncBanner());
  step("Notes", initNotes);
}

(async function boot(){
  try {
    initAuth();
    initNav();
    initThemeToggle();
    initModal();
    initQuotes();

    // Reload on sign-out or account switch so no data from the previous account stays on screen
    window.supabaseClient?.auth.onAuthStateChange((_event, session) => {
      if(currentUser && session?.user.id !== currentUser.id) location.reload();
    });

    await checkUserSession();
  } catch (globalError) {
    console.error("Critical error during app boot sequence:", globalError);
    showSection("auth-section");
  }
})();
