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
// ... rest of your code continues below ...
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

// ---------- Memories storage ----------
const STORAGE_KEY_MEMS = "fv_memories_v1";
async function getAllMemories(){
  // 1. Guard against uninitialized Supabase using the global client object
  if (!window.supabaseClient) {
    console.warn("Supabase is offline: Falling back to local data.");
    return Array.isArray(MEMORIES) ? [...MEMORIES] : [];
  }
  try {
    // 2. Fetch using window.supabaseClient instead of the old variable
    const { data, error } = await window.supabaseClient
      .from('memories')
      .select('*')
      .order('date', { ascending: false });
      
    // 3. If Supabase returns a table error, log it and return local data safely
    if (error || !data || !Array.isArray(data)) {
      console.error("Supabase data fetch failed or table layout missing:", error);
      return Array.isArray(MEMORIES) ? [...MEMORIES] : [];
    }
    // 4. Process the rows safely with individual try/catches inside the loop
    const cloudMemories = [];
    for (const m of data) {
      try {
        let parsedTags = [];
        let parsedMedia = [];

        // Safely parse tags if they exist and are strings
        if (m.tags) {
          parsedTags = typeof m.tags === 'string' ? JSON.parse(m.tags) : m.tags;
        }
        // Safely parse media if they exist and are strings
        if (m.media) {
          parsedMedia = typeof m.media === 'string' ? JSON.parse(m.media) : m.media;
        }
        cloudMemories.push({
          ...m,
          tags: Array.isArray(parsedTags) ? parsedTags : [],
          media: Array.isArray(parsedMedia) ? parsedMedia : []
        });
      } catch (rowError) {
        console.warn("Skipping a malformed memory row from cloud:", rowError, m);
      }
    }
    // 5. Combine cloud memories and local fallback data safely
    const fallback = Array.isArray(MEMORIES) ? MEMORIES : [];
    return [...cloudMemories, ...fallback];
  } catch (err) {
    console.error("Unexpected critical error in getAllMemories:", err);
    return Array.isArray(MEMORIES) ? [...MEMORIES] : [];
  }
}
// ---------- Backup Save Helper ----------
async function saveMemories(memoriesArray) {
  // Save the imported memories to your local browser database
  await kvSet(STORAGE_KEY_MEMS, memoriesArray);
  
  // Attempt to sync the imported memories to the cloud
  if (window.supabaseClient) {
    console.log("Syncing imported memories to Supabase...");
    for (const mem of memoriesArray) {
      // Using upsert prevents duplicates if the memory already exists
      await window.supabaseClient.from('memories').upsert([mem]);
    }
  }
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

  // reset, keep "All tags"
  sel.innerHTML = `<option value="">All tags</option>`;

  const all = await getAllMemories();
  const tags = uniqueTags(all);

  for(const t of tags){
    const opt = document.createElement("option");
    opt.value = t;
    opt.textContent = t;
    sel.appendChild(opt);
  }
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

  let list = await getAllMemories();
  // ADD THESE LINES to hide future memories
  const today = new Date().toISOString().slice(0, 10);
  list = list.filter(m => {
    // If there is no unlock date, or the unlock date is today or earlier, show it!
    if (!m.unlockDate) return true;
    return m.unlockDate <= today;
  });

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
  renderMemories(list);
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
        <div class="mem-date">${escapeHtml(m.date)}</div>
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

// ---------- Memory modal (media buttons) ----------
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

  $("#modalCaption").innerHTML = `
    <div class="mem-modal-title">${escapeHtml(m.title)}</div>
    <div class="mem-modal-date">${escapeHtml(m.date)}</div>
    <div class="mem-modal-story">${escapeHtml(m.story)}</div>
    <div class="mem-modal-tags">${tagsHtml}</div>
    ${mediaButtons ? `<div class="mem-modal-media">${mediaButtons}</div>` : `<div class="muted small" style="margin-top:12px;">No media attached.</div>`}
    <div id="memMediaSlot" style="margin-top:14px;"></div>
  `;

  $("#modal").classList.add("show");
  $("#modal").setAttribute("aria-hidden", "false");

  $$("#modalCaption [data-media-id]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();

      const id = btn.getAttribute("data-media-id");
      const type = btn.getAttribute("data-media-type") || "";
      const blob = await mediaGet(id);
      if(!blob) return;

      const url = URL.createObjectURL(blob);
      const slot = $("#memMediaSlot");

      // Clear previous
      if(slot) slot.innerHTML = "";
      if(modalImg){ modalImg.style.display = "none"; modalImg.src = ""; }
      if(modalVid){ modalVid.pause?.(); modalVid.style.display = "none"; modalVid.src = ""; }

      if(type.startsWith("image/")){
        if(modalImg){
          modalImg.src = url;
          modalImg.style.display = "block";
        }
      } else if(type.startsWith("video/")){
        // Prefer modalVideo if present
        if(modalVid){
          modalVid.src = url;
          modalVid.style.display = "block";
        } else if(slot){
          slot.innerHTML = `<video src="${url}" controls style="width:100%; border-radius:14px; max-height:60vh;"></video>`;
        }
      } else if(type.startsWith("audio/")){
        if(slot){
          slot.innerHTML = `<audio src="${url}" controls style="width:100%;"></audio>`;
        }
      } else {
        if(slot){
          slot.innerHTML = `<a href="${url}" target="_blank" rel="noopener">Open file</a>`;
        }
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

// ---------- Gallery (IndexedDB-backed) ----------
function initGalleryUI(){
  const addBtn = $("#galleryAddBtn");
  const fileInput = $("#galleryFileInput");
  const status = $("#galleryStatus");

  if(!addBtn || !fileInput) return;

  function setStatus(msg){
    if(!status) return;
    status.textContent = msg;
    setTimeout(()=> status.textContent = "", 1800);
  }

  addBtn.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if(files.length === 0) return;

    let added = 0;

    for(const f of files){
      const kind = kindFromMime(f.type);
      if(kind !== "image" && kind !== "video") continue;

      const id = await mediaPut(f);

      await mediaMetaSet(id, {
        id,
        kind,
        mime: f.type,
        title: f.name,
        createdAt: Date.now(),
        tags: [],
        source: "standalone"
      });

      added++;
    }

    fileInput.value = "";
    setStatus(added ? `Added ${added} file(s).` : "No valid image/video selected.");
    renderGallery();
  });

  $("#gallerySearchInput")?.addEventListener("input", () => renderGallery());
  $("#galleryFilterSelect")?.addEventListener("change", () => renderGallery());
}

async function renderGallery(){
  const grid = $("#galleryGrid");
  if(!grid) return;
  grid.innerHTML = "";

  const q = ($("#gallerySearchInput")?.value || "").trim().toLowerCase();
  const filter = ($("#galleryFilterSelect")?.value || "all");

  const keys = await mediaGetAllKeys();

  const items = [];
  for(const id of keys){
    const meta = await mediaMetaGet(id);
    if(!meta) continue;

    const kind = meta.kind || kindFromMime(meta.mime || "");
    if(kind !== "image" && kind !== "video") continue;

    if(filter === "fromMemories" && meta.source !== "memory") continue;
    if(filter === "standalone" && meta.source !== "standalone") continue;

    if(q){
      const blob = `${meta.title || ""} ${(meta.tags||[]).join(" ")}`.toLowerCase();
      if(!blob.includes(q)) continue;
    }

    items.push({ id, meta, kind });
  }

  items.sort((a,b) => (b.meta.createdAt || 0) - (a.meta.createdAt || 0));

  if(items.length === 0){
    grid.innerHTML = `<div class="card"><div class="muted">
      No gallery media yet. Use <b>+ Add photos/videos</b> or attach media to a memory.
    </div></div>`;
    return;
  }

  for(const it of items){
    const blob = await mediaGet(it.id);
    if(!blob) continue;

    const url = URL.createObjectURL(blob);
    const caption = it.meta.title || "";

    const box = document.createElement("div");
    box.className = "thumb";

    if(it.kind === "video"){
      box.innerHTML = `
        <video src="${url}" preload="metadata" muted></video>
        <div class="cap">${escapeHtml(caption)}</div>
      `;
      box.addEventListener("click", () => openModal({ kind: "video", src: url, caption }));
    } else {
      box.innerHTML = `
        <img src="${url}" alt="${escapeHtml(caption || "Photo")}" loading="lazy" />
        <div class="cap">${escapeHtml(caption)}</div>
      `;
      box.addEventListener("click", () => openModal({ kind: "image", src: url, caption }));
    }

    grid.appendChild(box);
  }
}

// ---------- Audio (IndexedDB-backed) ----------
async function renderAudioList(){
  const list = $("#audioList");
  if(!list) return;

  const q = ($("#audioSearchInput")?.value || "").trim().toLowerCase();

  const keys = await mediaGetAllKeys();

  const items = [];
  for(const id of keys){
    const meta = await mediaMetaGet(id);
    if(!meta) continue;

    const kind = meta.kind || kindFromMime(meta.mime || "");
    if(kind !== "audio") continue;

    if(q){
      const blob = `${meta.title || ""} ${(meta.tags||[]).join(" ")}`.toLowerCase();
      if(!blob.includes(q)) continue;
    }

    items.push({ id, meta });
  }

  items.sort((a,b) => (b.meta.createdAt || 0) - (a.meta.createdAt || 0));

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
        <div style="font-weight:800;">${escapeHtml(it.meta.title || "Audio")}</div>
        <div class="muted small">${new Date(it.meta.createdAt || Date.now()).toISOString().slice(0,10)}</div>
      </div>
      <button class="ghost" type="button" data-play="${escapeHtml(it.id)}">Play</button>
    `;

    row.querySelector("[data-play]").addEventListener("click", async () => {
      const blob = await mediaGet(it.id);
      if(!blob) return;
      const url = URL.createObjectURL(blob);
      const player = $("#audioPlayer");
      player.src = url;
      player.play?.();
    });

    list.appendChild(row);
  }
}

function initAudioUI(){
  const addBtn = $("#audioAddBtn");
  const fileInput = $("#audioFileInput");
  const status = $("#audioStatus");

  if(!addBtn || !fileInput) return;

  function setStatus(msg){
    if(!status) return;
    status.textContent = msg;
    setTimeout(()=> status.textContent = "", 1800);
  }

  addBtn.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if(files.length === 0) return;

    let added = 0;

    for(const f of files){
      const kind = kindFromMime(f.type);
      if(kind !== "audio") continue;

      const id = await mediaPut(f);

      await mediaMetaSet(id, {
        id,
        kind: "audio",
        mime: f.type,
        title: f.name,
        createdAt: Date.now(),
        tags: [],
        source: "standalone"
      });

      added++;
    }

    fileInput.value = "";
    setStatus(added ? `Added ${added} audio file(s).` : "No valid audio selected.");
    renderAudioList();
  });

  $("#audioSearchInput")?.addEventListener("input", () => renderAudioList());
}

async function initNotes() {
  const notesBox = document.getElementById('notesBox');
  const saveNotesBtn = document.getElementById('saveNotesBtn');
  const saveStatus = document.getElementById('saveStatus');

  if (!notesBox) return;

  // 1. SMART ELEMENT FINDERS (Finds your toolbar buttons by text contents dynamically)
  const allSelects = Array.from(document.querySelectorAll('select'));
  const pageSelect = allSelects.find(s => s.id === 'pageSelect' || s.parentNode.textContent.includes('Page')) || document.querySelector('.section select');

  const allButtons = Array.from(document.querySelectorAll('button'));
  const newBtn = allButtons.find(b => b.textContent.trim().includes('+ New'));
  const renameBtn = allButtons.find(b => b.textContent.trim().includes('Rename'));
  const deleteBtn = allButtons.find(b => b.textContent.trim().includes('Delete'));
  const indexBtn = allButtons.find(b => b.textContent.trim().includes('Index'));

  const searchInput = document.querySelector('input[placeholder*="Search all pages"]');
  const tagInput = document.querySelector('input[placeholder*="Add tag"]');

  // 2. APP STATE TRACKERS
  let localPages = [];
  let currentPageId = null;

  // Identify who is modifying data
  const { data: { user } } = await window.supabaseClient.auth.getUser();
  if (!user) return;

  if (saveStatus) saveStatus.textContent = "Loading cloud records...";

  // 3. SECURE RECOVERY LAYER: Fetch and parse notebook state
  let cloudLoaded = false;
  try {
    const { data, error } = await window.supabaseClient
      .from('notes')
      .select('content')
      .eq('user_id', user.id)
      .maybeSingle();

    if (data && data.content) {
      const parsed = JSON.parse(data.content);
      if (Array.isArray(parsed)) {
        localPages = parsed;
        cloudLoaded = true;
      }
    }
  } catch (e) {
    console.log("Parsing cloud index failed. Falling back to local device storage.");
  }

  // If cloud has no record, pull right from where your backup system extracted it!
  if (!cloudLoaded) {
    const localStored = localStorage.getItem("fv_notes_pages_v1");
    if (localStored) {
      try { localPages = JSON.parse(localStored); } catch(e) { localPages = []; }
    }
  }

  // Sane default fallback if notebook is entirely empty
  if (!Array.isArray(localPages) || localPages.length === 0) {
    localPages = [{ id: 'default', title: 'My First Note', content: notesBox.innerHTML || 'Welcome to your vault notes!', tags: [] }];
  }

  // 4. CORE ENGINE CORE LOGICS
  function renderPageList(filterQuery = "") {
    if (!pageSelect) return;
    pageSelect.innerHTML = "";

    const filtered = localPages.filter(p => {
      if (!filterQuery) return true;
      const term = filterQuery.toLowerCase();
      return (p.title || "").toLowerCase().includes(term) || 
             (p.content || "").toLowerCase().includes(term) || 
             (p.tags || []).some(t => t.toLowerCase().includes(term));
    });

    filtered.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id || p.title;
      opt.textContent = p.title + (p.tags && p.tags.length ? ` [${p.tags.join(', ')}]` : '');
      pageSelect.appendChild(opt);
    });

    if (currentPageId && localPages.some(p => (p.id || p.title) === currentPageId)) {
      pageSelect.value = currentPageId;
    } else if (filtered.length > 0) {
      currentPageId = filtered[0].id || filtered[0].title;
      pageSelect.value = currentPageId;
    } else {
      currentPageId = null;
    }

    loadPageIntoDashboard();
  }

  function loadPageIntoDashboard() {
    if (!currentPageId) {
      notesBox.innerHTML = "";
      return;
    }
    const page = localPages.find(p => (p.id || p.title) === currentPageId);
    if (page) {
      notesBox.innerHTML = page.content || "";
    }
  }

  function saveActivePageState() {
    if (!currentPageId) return;
    const page = localPages.find(p => (p.id || p.title) === currentPageId);
    if (page) {
      page.content = notesBox.innerHTML;
      page.updatedAt = new Date().toISOString();
    }
  }

  async function pushNotebookSync() {
    saveActivePageState();

    // Commit to localStorage for local fast backup
    localStorage.setItem("fv_notes_pages_v1", JSON.stringify(localPages));

    if (saveStatus) saveStatus.textContent = "Syncing notebooks to cloud...";

    const { error } = await window.supabaseClient
      .from('notes')
      .upsert({
        user_id: user.id,
        content: JSON.stringify(localPages),
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' });

    if (error) {
      console.error("Cloud syncing failed:", error);
      if (saveStatus) saveStatus.textContent = "❌ Sync failed.";
    } else {
      if (saveStatus) saveStatus.textContent = "✨ Saved successfully!";
      setTimeout(() => { if (saveStatus) saveStatus.textContent = ""; }, 3000);
    }
  }

  // 5. EVENT HANDLERS FOR TOOLBAR CONTROLS
  pageSelect?.addEventListener('change', (e) => {
    saveActivePageState();
    currentPageId = e.target.value;
    loadPageIntoDashboard();
  });

  newBtn?.addEventListener('click', () => {
    const title = prompt("Enter a title for your new note page:");
    if (!title || !title.trim()) return;

    saveActivePageState();
    const newPage = {
      id: crypto.randomUUID ? crypto.randomUUID() : 'p_' + Date.now(),
      title: title.trim(),
      content: "Start writing here...",
      tags: [],
      updatedAt: new Date().toISOString()
    };
    localPages.push(newPage);
    currentPageId = newPage.id;

    renderPageList();
    pushNotebookSync();
  });

  renameBtn?.addEventListener('click', () => {
    if (!currentPageId) return;
    const page = localPages.find(p => (p.id || p.title) === currentPageId);
    if (!page) return;

    const newTitle = prompt("Enter new title for this page:", page.title);
    if (!newTitle || !newTitle.trim()) return;

    page.title = newTitle.trim();
    renderPageList();
    pushNotebookSync();
  });

  deleteBtn?.addEventListener('click', () => {
    if (!currentPageId) return;
    const page = localPages.find(p => (p.id || p.title) === currentPageId);
    if (!page) return;

    if (!confirm(`Are you sure you want to completely delete "${page.title}"?`)) return;

    localPages = localPages.filter(p => (p.id || p.title) !== currentPageId);
    currentPageId = localPages.length > 0 ? (localPages[0].id || localPages[0].title) : null;

    renderPageList();
    pushNotebookSync();
  });

  indexBtn?.addEventListener('click', () => {
    const registry = localPages.map((p, idx) => `${idx + 1}. ${p.title} ${p.tags?.length ? `[${p.tags.join(', ')}]` : ''}`).join('\n');
    alert(registry ? "📚 Your Notebook Index:\n\n" + registry : "Your notebook is currently empty.");
  });

  searchInput?.addEventListener('input', (e) => {
    renderPageList(e.target.value);
  });

  tagInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!currentPageId) return;
      const tagValue = tagInput.value.trim();
      if (!tagValue) return;

      const page = localPages.find(p => (p.id || p.title) === currentPageId);
      if (page) {
        if (!page.tags) page.tags = [];
        if (!page.tags.includes(tagValue)) {
          page.tags.push(tagValue);
          tagInput.value = "";
          renderPageList();
          pushNotebookSync();
        }
      }
    }
  });

  if (saveNotesBtn) {
    saveNotesBtn.addEventListener('click', pushNotebookSync);
  }

  // Start initialization
  if (saveStatus) saveStatus.textContent = "";
  renderPageList();
}

// ---------- Add memory (stores blobs + meta so gallery/audio can list) ----------
// ---------- Add memory (stores blobs + meta so gallery/audio can list) ----------
async function initAddMemory(){
  const status = $("#addStatus");
  const btn = $("#addMemoryBtn");
  if(!btn) return;

  function setStatus(msg){
    if(!status) return;
    status.textContent = msg;
    setTimeout(() => (status.textContent = ""), 1600);
  }

  btn.addEventListener("click", async () => {
    const date = ($("#newDate").value || "").trim() || new Date().toISOString().slice(0,10);
    const title = ($("#newTitle").value || "").trim();
    const story = ($("#newStory").value || "").trim();
    const tags = ($("#newTags").value || "")
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);

    // Grab the unlock date from the form
    const unlockDate = $("#newUnlockDate")?.value || null;

    if(!title || !story){
      setStatus("Title and story are required.");
      return;
    }
    
    // --- FIXED SAFETY CHECK ---
    if (!window.supabaseClient) {
      console.error("Supabase offline: Cannot save memory to cloud.");
      setStatus("Error: Database disconnected.");
      return;
    }

    const files = $("#newMedia")?.files;
    const media = [];

    if(files && files.length){
      for(const f of files){
        const id = await mediaPut(f);
        media.push({ id, type: f.type, name: f.name });

        // IMPORTANT: write meta so Gallery/Audio can list this attachment
        const kind = kindFromMime(f.type);
        await mediaMetaSet(id, {
          id,
          kind,
          mime: f.type,
          title: f.name,
          createdAt: Date.now(),
          tags: [],
          source: "memory"
        });
      }
    }

    // Convert arrays to text strings so they fit in our database columns
    const tagsText = JSON.stringify(tags);
    const mediaText = JSON.stringify(media);

    const newMem = { 
      date, 
      title, 
      story, 
      tags: tagsText, 
      media: mediaText, 
      "unlockDate": unlockDate 
    };

    // Send it to the cloud via global client!
    const { error } = await window.supabaseClient
      .from('memories')
      .insert([newMem]);

    if (error) {
      console.error("Failed to save to cloud:", error);
      setStatus("Error saving to cloud.");
      return;
    }

    $("#newTitle").value = "";
    $("#newStory").value = "";
    $("#newTags").value = "";
    if($("#newMedia")) $("#newMedia").value = "";

    setStatus("Added.");
    await renderTagOptions();
    await filterMemories();

    // refresh Gallery/Audio because memory attachments should appear there
    renderGallery();
    renderAudioList();
  });
}
 // ---------- Backup ----------
async function initBackup() {
  // 1. GUARD: Prevent crashes if Supabase is offline/not initialized using global client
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
      // 1. Get Memories
      const memories = (await kvGet(STORAGE_KEY_MEMS)) || [];
      // 2. Get Notes (from localStorage)
      const notes = JSON.parse(localStorage.getItem("fv_notes_pages_v1") || "[]");
      // 3. Get Media Metadata & Blobs
      const mediaKeys = await mediaGetAllKeys();
      const mediaMeta = [];
      const mediaData = {};

      for (const id of mediaKeys) {
        const meta = await mediaMetaGet(id);
        if (meta) mediaMeta.push(meta);

        const blob = await mediaGet(id);
        if (blob) {
          mediaData[id] = await blobToBase64(blob);
        }
      }
      // Assemble everything into a single V2 Backup Object
      const backup = {
        version: 2,
        memories,
        notes,
        mediaMeta,
        mediaData
      };
      const outBlob = new Blob([JSON.stringify(backup)], { type: "application/json" });
      const url = URL.createObjectURL(outBlob);

      const a = document.createElement("a");
      a.href = url;
      a.download = `my-vault-backup-${new Date().toISOString().slice(0,10)}.json`;
      a.click();

      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Export failed", err);
      alert("Export failed. See console for details.");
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
      const text = await file.text();
      const data = JSON.parse(text);

      if (Array.isArray(data)) {
        // Fallback for old V1 backups (Memories only)
        await saveMemories(data);
        alert("Imported old V1 backup (memories only).");
      } else if (data.version === 2) {
        // V2 Import: Restore Everything
        if (data.memories) await saveMemories(data.memories);
        if (data.notes) localStorage.setItem("fv_notes_pages_v1", JSON.stringify(data.notes));

        // Restore Media Metadata
        if (data.mediaMeta) {
          for (const meta of data.mediaMeta) {
            await mediaMetaSet(meta.id, meta);
          }
        }

        // Restore Media Blobs
        if (data.mediaData) {
          for (const [id, b64] of Object.entries(data.mediaData)) {
            const blob = dataURItoBlob(b64);
            await mediaPutWithId(blob, id); 
          }
        }
      } else {
        throw new Error("Unknown backup format.");
      }

      // Refresh UI components
      await renderTagOptions();
      await filterMemories();
      renderGallery();
      renderAudioList();
      
      if(confirm("Import complete! Press OK to refresh the page and apply all notes and media.")) {
        location.reload();
      }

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
function initNav(){
  $$(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => setActiveSection(btn.dataset.section));
  });

  $("#scrollToMemoriesBtn")?.addEventListener("click", () => setActiveSection("memories"));

  $("#randomMemoryBtn")?.addEventListener("click", async () => {
    const all = await getAllMemories();
    if(!all.length) return;
    const m = all[Math.floor(Math.random() * all.length)];
    setActiveSection("memories");
    $("#searchInput").value = m.title;
    filterMemories();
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
    const today = new Date().toISOString().slice(0, 10);
    const validMemories = allMemories.filter(m => {
      if (!m.unlockDate) return true;
      return m.unlockDate <= today;
    });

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
      <p class="memory-quote" style="font-style: italic; font-weight: 600; color: #ffffff;">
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

    // 2. Uncollapse the form
    const formBody = $("#addMemoryBody");
    if (formBody) {
      formBody.classList.remove("collapsed");
      const toggleBtnText = $("#toggleAddMemory .small");
      if (toggleBtnText) toggleBtnText.textContent = "tap to collapse";
    }

    // 3. Set the Title automatically
    const titleInput = $("#newTitle");
    if (titleInput) titleInput.value = titleText;

    // 4. Show/Hide Unlock Date logic
    const unlockWrapper = $("#unlockDateWrapper");
    if (unlockWrapper) {
      unlockWrapper.style.display = isFutureItem ? "block" : "none";
      if (!isFutureItem && $("#newUnlockDate")) $("#newUnlockDate").value = "";
    }

    // 5. Scroll to form smoothly
    formBody?.scrollIntoView({ behavior: 'smooth' });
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
        const loggedIn = await checkUserSession(); 
        if (loggedIn) {
          // REDIRECT IMMEDIATELY: Take the user directly to their dashboard home
          setActiveSection("home");
        }
      }
    }
  });
  // Check state on app startup
  checkUserSession();
}
// ---------- Updated Supabase Session Gatekeeper ----------
async function checkUserSession() {
  if (!window.supabaseClient) return false;
  
  const { data: { session } } = await window.supabaseClient.auth.getSession();
  const authSection = $("#auth-section");
  const navigationMenu = $("#main-nav") || $(".nav");

  if (session) {
    // USER IS LOGGED IN: Hide auth form, reveal navigation menu
    if (authSection) authSection.style.display = "none";
    if (navigationMenu) navigationMenu.style.display = "flex";
    
    // Refresh user-specific data buckets securely
    await filterMemories();
    renderGallery();
    renderAudioList();
    return true; // Session verified successfully
  } else {
    // USER IS LOGGED OUT: Force login card visibility, completely hide navigation dashboard
    if (authSection) authSection.style.display = "block";
    if (navigationMenu) navigationMenu.style.display = "none";
    
    // Hide all internal content sections so they don't leak into view
    $$(".section").forEach(sec => {
      if (sec.id !== "auth-section") {
        sec.classList.remove("active");
        sec.style.display = "none";
      }
    });
    return false; // No session active
  }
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

// ---------- Secure Application Boot Sequence ----------
(async function boot(){
  try {
    // 1. Initialize core non-authenticated layouts
    initAuth();
    initNav();
    initThemeToggle(); 
    initModal();
    initQuotes(); 

    // 2. RUN THE GATEKEEPER CHECK FIRST
    const userIsAuthenticated = await checkUserSession();
    if (!userIsAuthenticated) {
      console.log("🔒 Access Denied: Standing by at authentication gate.");
      showSection("auth-section");
      return; 
    }

    // 3. User is verified! Safe to initialize personal cloud profiles
    console.log("🔓 Access Granted: Initializing cloud data sync.");
    
    // Wrapped in separate blocks so an error in one module doesn't freeze the app
    try { initVaultRemembers(); } catch(e) { console.error("Vault Remembers error:", e); }
    try { initHomeShortcuts(); } catch(e) { console.error("Home shortcuts error:", e); }
    try { initFilters(); } catch(e) { console.error("Filters error:", e); }
    try { await renderTagOptions(); } catch(e) { console.error("Tag mapping error:", e); }
    try { await filterMemories(); } catch(e) { console.error("Memory filtering error:", e); }
    try { initGalleryUI(); } catch(e) { console.error("Gallery UI error:", e); }
    try { await renderGallery(); } catch(e) { console.error("Gallery render error:", e); }
    try { initAudioUI(); } catch(e) { console.error("Audio UI error:", e); }
    try { await renderAudioList(); } catch(e) { console.error("Audio render error:", e); }
    try { await initNotes(); } catch(e) { console.error("Notes synchronization error:", e); }
    try { await initAddMemory(); } catch(e) { console.error("Add Memory framework error:", e); }
    try { await initBackup(); } catch(e) { console.error("Backup system error:", e); }
    try { initAddMemoryToggle(); } catch(e) { console.error("Toggle UI error:", e); }

    // 4. Safely reveal the environment
    console.log("🏡 Revealing Home Space.");
    showSection("home");

  } catch (globalError) {
    console.error("Critical error during app boot sequence:", globalError);
    showSection("auth-section");
  }
})();
