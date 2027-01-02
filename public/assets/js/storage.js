const DB_NAME = 'icandiscover_db';
const DB_VERSION = 1;
const STORE_ROADMAPS = 'roadmaps';
const STORE_MODULES = 'modules';

function generateUuidV4() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getGuestSessionId() {
  let id = localStorage.getItem('icd_guest_session_id');
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    id = generateUuidV4();
    localStorage.setItem('icd_guest_session_id', id);
  }
  return id;
}

function openDb() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ROADMAPS)) {
        db.createObjectStore(STORE_ROADMAPS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MODULES)) {
        db.createObjectStore(STORE_MODULES, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function saveLocalRoadmap(roadmap) {
  if (!roadmap || !roadmap.id) return;
  try {
    const db = await openDb();
    if (!db) {
      localStorage.setItem(`icd_rm_${roadmap.id}`, JSON.stringify(roadmap));
      return;
    }
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_ROADMAPS, 'readwrite');
      tx.objectStore(STORE_ROADMAPS).put(roadmap);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Fallback silently
  }
}

export async function getLocalRoadmap(id) {
  try {
    const db = await openDb();
    if (!db) {
      const raw = localStorage.getItem(`icd_rm_${id}`);
      return raw ? JSON.parse(raw) : null;
    }
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_ROADMAPS, 'readonly');
      const req = tx.objectStore(STORE_ROADMAPS).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveLocalModule(roadmapId, moduleId, payload) {
  const key = `${roadmapId}::${moduleId}`;
  try {
    const db = await openDb();
    if (!db) {
      sessionStorage.setItem(`icd_mod_${key}`, JSON.stringify(payload));
      return;
    }
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_MODULES, 'readwrite');
      tx.objectStore(STORE_MODULES).put({ key, payload, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Non-critical
  }
}

export async function getLocalModule(roadmapId, moduleId) {
  const key = `${roadmapId}::${moduleId}`;
  try {
    const db = await openDb();
    if (!db) {
      const raw = sessionStorage.getItem(`icd_mod_${key}`);
      return raw ? JSON.parse(raw) : null;
    }
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_MODULES, 'readonly');
      const req = tx.objectStore(STORE_MODULES).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.payload : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function getLocalRoadmapPreviewSvg(roadmapId) {
  if (!roadmapId) return null;
  try {
    const localRm = await getLocalRoadmap(roadmapId);
    const orderedMods = Array.isArray(localRm?.graph?.modules) ? localRm.graph.modules : [];
    for (const mod of orderedMods) {
      if (!mod?.id || mod.isRemediation) continue;
      const payload = await getLocalModule(roadmapId, mod.id);
      const diag = payload?.diagram;
      if (diag?.type === 'visual_svg' && typeof diag?.svgMarkup === 'string' && diag.svgMarkup.trim()) {
        return diag.svgMarkup.trim();
      }
    }

    const prefix = `${roadmapId}::`;
    const db = await openDb();
    if (!db) {
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (!k || !k.startsWith(`icd_mod_${prefix}`)) continue;
        const raw = sessionStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const diag = parsed?.diagram;
        if (diag?.type === 'visual_svg' && typeof diag?.svgMarkup === 'string' && diag.svgMarkup.trim()) {
          return diag.svgMarkup.trim();
        }
      }
      return null;
    }

    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_MODULES, 'readonly');
      const store = tx.objectStore(STORE_MODULES);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(null);
          return;
        }
        if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
          const diag = cursor.value?.payload?.diagram;
          if (diag?.type === 'visual_svg' && typeof diag?.svgMarkup === 'string' && diag.svgMarkup.trim()) {
            resolve(diag.svgMarkup.trim());
            return;
          }
        }
        cursor.continue();
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
