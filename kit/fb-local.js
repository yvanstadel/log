/* 🧰 러브로그 밀키트 — 파이어베이스 대신 브라우저(IndexedDB)에 저장하는 저장소 층(1101)
   kit.html 의 import map 이 gstatic 파이어베이스 모듈 다섯 개를 전부 이 파일로 바꿔 끼움. app.js 는 한 줄도 모름.
   · Firestore: 문서 전부를 메모리에 올려 두고(처음 열 때 한 번 읽음) 쓸 때마다 IndexedDB 에도 적음
   · Auth: 늘 주인 한 명(kit-owner)으로 로그인된 상태 — 방문자는 없음(나루에 올린 정적 사이트가 방문자용)
   · Storage: 사진 파일은 IndexedDB 에 blob 으로 · 주소는 firebasestorage 모양(앱의 정규식이 그 모양만 사진으로 봄) · kit-sw.js 가 그 주소를 IndexedDB 에서 응답
   · Functions: 서버가 없으니 그 자리에서 답함(비밀번호 통행증은 늘 통과 — 주인 혼자 쓰는 편집기라서) */
const KIT_UID = "kit-owner";
// 🚀 읽기 전용(나루에 올린 정적 사이트): 밀키트 「사이트 내보내기」가 kit.html 을 복사하며 window.LV_STATIC = { handle } 을 넣음.
//   저장소는 ./data/docs.json 하나 · 쓰기는 전부 거부(permission-denied) · 로그인한 사람 없음(방문자)
const STATIC = !!(typeof window !== "undefined" && window.LV_STATIC);
// 🚂 서버판(레일웨이 등에 kit/server.cjs 를 올린 것): 서버가 kit.html 을 내주며 window.LV_SERVER = { handle } 을 넣음.
//   문서는 /api/docs 로 한 번 받고(권한에 맞게 걸러진 것), 쓸 때마다 /api/w 로 보냄 · 사진은 /f/ 경로(kit-sw.js 가 firebasestorage 모양 주소를 그리로 돌림)
//   로그인: 주인은 비밀번호, 방문자는 이름만(방명록 · 댓글 · 공감용)
const SERVER = !STATIC && !!(typeof window !== "undefined" && window.LV_SERVER);
// ⛵ 나루 유료판(나루에 올린 꾸러미 · window.LV_NARU = { sdk?, site? }): 나루 Data SDK 가 저장소 — kit/naru.js 가 그 층. 주인은 나루 계정 로그인, 방문자는 이름만
const NARU = !STATIC && !SERVER && !!(typeof window !== "undefined" && window.LV_NARU);
let NB = null;   // naru 백엔드
if (NARU) { const m = await import("./naru.js"); NB = await m.initNaru(window.LV_NARU); NB.hostsReady(); }
const api = async (path, body, raw) => {
  const r = await fetch(path, body === undefined ? { credentials: "same-origin" } : { method: "POST", credentials: "same-origin", headers: raw ? {} : { "Content-Type": "application/json" }, body: raw ? body : JSON.stringify(body) });
  if (!r.ok) { let j = null; try { j = await r.json(); } catch (e) {} const e = new Error((j && j.error) || ("HTTP " + r.status)); e.code = (j && j.code) || (r.status === 403 || r.status === 401 ? "permission-denied" : "unavailable"); throw e; }
  return r.status === 204 ? null : r.json();
};
const DBN = "lovelog-kit", DBV = 1;
const BUCKET = "lovelog-kit";
export const KIT = { uid: KIT_UID, bucket: BUCKET };

// ── IndexedDB ──
let idb = null;
function openDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DBN, DBV);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains("docs")) d.createObjectStore("docs"); if (!d.objectStoreNames.contains("files")) d.createObjectStore("files"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const tx = (store, mode, fn) => new Promise((res, rej) => { const t = idb.transaction(store, mode), s = t.objectStore(store); const out = fn(s); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
const idbGet = (store, k) => new Promise((res, rej) => { const r = idb.transaction(store).objectStore(store).get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const idbAll = store => new Promise((res, rej) => { const s = idb.transaction(store).objectStore(store), ks = s.getAllKeys(), vs = s.getAll(); let a, b; ks.onsuccess = () => { a = ks.result; if (b) res([a, b]); }; vs.onsuccess = () => { b = vs.result; if (a) res([a, b]); }; ks.onerror = vs.onerror = e => rej(e); });
const idbKeys = store => new Promise((res, rej) => { const r = idb.transaction(store).objectStore(store).getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
let chain = Promise.resolve();   // 쓰기는 순서대로
const queue = f => (chain = chain.then(f, f));
const putDoc = (p, v, pv) => NARU ? queue(() => NB.put(p, v, pv)) : SERVER ? queue(() => api("/api/w", { op: "put", path: p, data: v })) : queue(() => tx("docs", "readwrite", s => s.put(v, p)));
const delDoc = p => NARU ? queue(() => NB.del(p)) : SERVER ? queue(() => api("/api/w", { op: "del", path: p })) : queue(() => tx("docs", "readwrite", s => s.delete(p)));
const putFile = (p, v) => SERVER ? queue(async () => { const r = await fetch("/f/" + p.split("/").map(encodeURIComponent).join("/"), { method: "PUT", credentials: "same-origin", headers: { "Content-Type": v.type || "application/octet-stream", "X-Kit-Meta": encodeURIComponent(JSON.stringify(v.meta || {})) }, body: v.blob }); if (!r.ok) { const e = new Error("upload " + r.status); e.code = r.status === 403 || r.status === 401 ? "storage/unauthorized" : "storage/unknown"; throw e; } }) : queue(() => tx("files", "readwrite", s => s.put(v, p)));
const delFile = p => SERVER ? queue(() => fetch("/f/" + p.split("/").map(encodeURIComponent).join("/"), { method: "DELETE", credentials: "same-origin" })) : queue(() => tx("files", "readwrite", s => s.delete(p)));
// 서버판: 파일 조회는 서버에서
const srvFile = async p => { const r = await fetch("/f/" + p.split("/").map(encodeURIComponent).join("/"), { credentials: "same-origin" }); if (!r.ok) return null; const blob = await r.blob(); let meta = {}; try { meta = JSON.parse(decodeURIComponent(r.headers.get("X-Kit-Meta") || "{}")); } catch (e) {} return { blob, type: blob.type, size: blob.size, at: +(r.headers.get("X-Kit-At") || Date.now()), meta }; };
const naruFile = async p => { const u = NB.fileUrl(p); if (!u) return null; const r = await fetch(u); if (!r.ok) return null; const blob = await r.blob(); return { blob, type: blob.type, size: blob.size, at: Date.now(), meta: {} }; };
const fileGet = p => NARU ? naruFile(p) : SERVER ? srvFile(p) : idbGet("files", p);

// ── 시각 · 특수 값 ──
export class Timestamp {
  constructor(sec, ns) { this.seconds = sec; this.nanoseconds = ns || 0; }
  static now() { return Timestamp.fromMillis(Date.now()); }
  static fromMillis(ms) { return new Timestamp(Math.floor(ms / 1000), Math.round((ms % 1000) * 1e6)); }
  static fromDate(d) { return Timestamp.fromMillis(+d); }
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  toDate() { return new Date(this.toMillis()); }
  isEqual(o) { return !!o && o.seconds === this.seconds && o.nanoseconds === this.nanoseconds; }
  valueOf() { return this.toMillis(); }
}
const SV = Symbol("fieldvalue");
const fv = (kind, arg) => ({ [SV]: kind, arg });
export const serverTimestamp = () => fv("ts");
export const deleteField = () => fv("del");
export const increment = n => fv("inc", n);
export const arrayUnion = (...a) => fv("union", a);
export const arrayRemove = (...a) => fv("remove", a);
const isFv = v => !!(v && typeof v === "object" && v[SV]);
const isPlain = v => !!(v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Timestamp) && !(v instanceof Blob) && !isFv(v));
// 저장용(JSON) ↔ 메모리(Timestamp 객체)
const freeze = v => v instanceof Timestamp ? { __ts: v.toMillis() } : Array.isArray(v) ? v.map(freeze) : isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, freeze(x)])) : v;
const thaw = v => v && typeof v === "object" ? (Array.isArray(v) ? v.map(thaw) : ("__ts" in v && Object.keys(v).length === 1) ? Timestamp.fromMillis(v.__ts) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, thaw(x)]))) : v;
const clone = v => thaw(freeze(v));
const same = (a, b) => JSON.stringify(freeze(a)) === JSON.stringify(freeze(b));
// 특수 값 풀기 — cur: 지금 값
function resolve(v, cur) {
  if (isFv(v)) {
    if (v[SV] === "ts") return Timestamp.now();
    if (v[SV] === "inc") return (typeof cur === "number" ? cur : 0) + v.arg;
    if (v[SV] === "union") { const a = Array.isArray(cur) ? cur.slice() : []; v.arg.forEach(x => { if (!a.some(y => same(x, y))) a.push(clone(x)); }); return a; }
    if (v[SV] === "remove") { const a = Array.isArray(cur) ? cur.slice() : []; return a.filter(y => !v.arg.some(x => same(x, y))); }
    return undefined;   // del
  }
  if (Array.isArray(v)) return v.map(x => resolve(x));
  if (isPlain(v)) { const o = {}; for (const k in v) { const r = resolve(v[k], cur && typeof cur === "object" ? cur[k] : undefined); if (r !== undefined || !isFv(v[k])) o[k] = r; } return o; }
  return v instanceof Timestamp ? v : clone(v);
}
function mergeInto(dst, src) {   // setDoc merge: 맵은 깊이 합침
  for (const k in src) {
    const v = src[k];
    if (isFv(v) && v[SV] === "del") { delete dst[k]; continue; }
    if (isPlain(v) && isPlain(dst[k])) { mergeInto(dst[k], v); continue; }
    dst[k] = resolve(v, dst[k]);
  }
}
const setPath = (o, path, v) => { const ks = path.split("."); let t = o; for (let i = 0; i < ks.length - 1; i++) { if (!isPlain(t[ks[i]])) t[ks[i]] = {}; t = t[ks[i]]; } const last = ks[ks.length - 1]; if (v === undefined) delete t[last]; else t[last] = v; };
const getPath = (o, path) => { const ks = String(path).split("."); let t = o; for (const k of ks) { if (!t || typeof t !== "object") return undefined; t = t[k]; } return t; };

// ── 문서 저장소 ──
const DOCS = new Map();   // path → data(메모리)
let me = null;   // 서버판: /api/me 결과 { role, uid, name }
if (STATIC) {
  const j = await (await fetch("./data/docs.json?t=" + Date.now(), { cache: "no-cache" })).json();
  for (const k in j) DOCS.set(k, thaw(j[k]));
} else if (SERVER) {
  const j = await api("/api/docs");
  me = j.me || null;
  for (const k in j.docs) DOCS.set(k, thaw(j.docs[k]));
  if (!DOCS.has("config/signup")) DOCS.set("config/signup", { mode: "open" });
  if (!DOCS.has("config/security")) DOCS.set("config/security", { v: 2 });
} else if (NARU) {
  me = NB.me;
  const raw = await NB.load();
  for (const k in raw) DOCS.set(k, thaw(raw[k]));
  for (const k in raw) { const m = /^users\/[^/]+$/.exec(k); if (m && raw[k] && raw[k].handle) { window.LV_NARU.handle = String(raw[k].handle).toLowerCase(); break; } }
  if (!DOCS.has("config/signup")) DOCS.set("config/signup", { mode: "open" });
  if (!DOCS.has("config/security")) DOCS.set("config/security", { v: 2 });
} else {
  idb = await openDb();
  const [ks, vs] = await idbAll("docs");
  ks.forEach((k, i) => DOCS.set(k, thaw(vs[i])));
  if (!DOCS.has("config/signup")) { DOCS.set("config/signup", { mode: "open" }); putDoc("config/signup", { mode: "open" }); }   // 밀키트는 초대코드 없이 바로
  if (!DOCS.has("config/security")) { DOCS.set("config/security", { v: 2 }); putDoc("config/security", { v: 2 }); }
}
const denied = () => { const e = new Error("Missing or insufficient permissions."); e.code = "permission-denied"; throw e; };
const P = parts => parts.filter(x => typeof x === "string" && x.length).join("/");
export const initializeApp = () => ({ kit: true });
export const getFirestore = () => ({ kit: true });
const mkRef = path => ({ __path: path, id: path.split("/").pop(), path, parent: { __path: path.split("/").slice(0, -1).join("/"), __col: 1 } });
export const doc = (base, ...segs) => { const pre = base && base.__path ? [base.__path] : []; let p = P([...pre, ...segs]); if (segs.length === 0 && base && base.__col) p = p + "/" + autoId(); return mkRef(p); };
export const collection = (base, ...segs) => { const pre = base && base.__path ? [base.__path] : []; return { __path: P([...pre, ...segs]), __col: 1, id: segs[segs.length - 1] }; };
export const documentId = () => ({ __docId: 1 });
const autoId = () => { const c = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"; let s = ""; for (let i = 0; i < 20; i++) s += c[Math.floor(Math.random() * c.length)]; return s; };
const snapOf = (path, data) => ({ id: path.split("/").pop(), ref: mkRef(path), exists: () => data !== undefined, data: () => data === undefined ? undefined : clone(data), get: f => { const v = getPath(data || {}, f); return v === undefined ? undefined : clone(v); } });
export const getDoc = async r => snapOf(r.__path, DOCS.get(r.__path));
export const getDocFromServer = getDoc, getDocFromCache = getDoc;
function writeSet(path, data, opt) {
  if (STATIC) denied();
  let next;
  if (opt && opt.merge && DOCS.has(path)) { next = clone(DOCS.get(path)); mergeInto(next, data); }
  else if (opt && Array.isArray(opt.mergeFields) && DOCS.has(path)) { next = clone(DOCS.get(path)); const pick = {}; opt.mergeFields.forEach(f => { const v = getPath(data, f); if (v !== undefined) setPath(pick, f, v); }); mergeInto(next, pick); }
  else next = resolve(data, undefined);
  const pv = DOCS.has(path) ? freeze(DOCS.get(path)) : undefined;
  DOCS.set(path, next); putDoc(path, freeze(next), pv);
}
function writeUpdate(path, data) {
  if (STATIC) denied();
  if (!DOCS.has(path)) { const e = new Error("No document to update: " + path); e.code = "not-found"; throw e; }
  const next = clone(DOCS.get(path));
  for (const k in data) {
    const v = data[k];
    if (isFv(v) && v[SV] === "del") { setPath(next, k, undefined); continue; }
    setPath(next, k, resolve(v, getPath(next, k)));
  }
  const pv = freeze(DOCS.get(path));
  DOCS.set(path, next); putDoc(path, freeze(next), pv);
}
function writeDelete(path) { if (STATIC) denied(); DOCS.delete(path); delDoc(path); }
// 서버판: 서버가 거부하면(권한) 메모리도 되돌리고 그 오류를 던짐 — 앱은 파이어베이스처럼 catch 로 받음
const guarded = async (path, f) => { const before = DOCS.has(path) ? DOCS.get(path) : undefined; f(); if (!SERVER && !NARU) return; try { await chain; } catch (e) { if (before === undefined) DOCS.delete(path); else DOCS.set(path, before); throw e; } };
export const setDoc = async (r, d, o) => guarded(r.__path, () => writeSet(r.__path, d, o));
export const updateDoc = async (r, d) => guarded(r.__path, () => writeUpdate(r.__path, d));
export const deleteDoc = async r => guarded(r.__path, () => writeDelete(r.__path));
export const addDoc = async (c, d) => { const p = c.__path + "/" + autoId(); await guarded(p, () => writeSet(p, d)); return mkRef(p); };
export const writeBatch = () => { const ops = []; return { set: (r, d, o) => { ops.push(() => writeSet(r.__path, d, o)); }, update: (r, d) => { ops.push(() => writeUpdate(r.__path, d)); }, delete: r => { ops.push(() => writeDelete(r.__path)); }, commit: async () => { ops.forEach(f => f()); } }; };
export const runTransaction = async (db, fn) => {
  const ops = [];
  const t = { get: async r => snapOf(r.__path, DOCS.get(r.__path)), set: (r, d, o) => { ops.push(() => writeSet(r.__path, d, o)); return t; }, update: (r, d) => { ops.push(() => writeUpdate(r.__path, d)); return t; }, delete: r => { ops.push(() => writeDelete(r.__path)); return t; } };
  const out = await fn(t);
  ops.forEach(f => f());
  if (SERVER || NARU) await chain;
  return out;
};

// ── 질의 ──
export const query = (c, ...parts) => { const q = { __path: c.__path, __col: 1, w: [...(c.w || [])], o: [...(c.o || [])], lim: c.lim, after: c.after }; parts.forEach(p => { if (!p) return; if (p.__w) q.w.push(p.__w); else if (p.__o) q.o.push(p.__o); else if (p.__lim != null) q.lim = p.__lim; else if (p.__after) q.after = p.__after; }); return q; };
export const where = (f, op, v) => ({ __w: { f, op, v } });
export const orderBy = (f, dir) => ({ __o: { f, dir: dir === "desc" ? -1 : 1 } });
export const limit = n => ({ __lim: n });
export const startAfter = (...a) => ({ __after: a });
const fieldOf = (path, data, f) => f && f.__docId ? path.split("/").pop() : getPath(data, f);
const norm = v => v instanceof Timestamp ? v.toMillis() : v;
const cmp = (a, b) => { a = norm(a); b = norm(b); if (typeof a === "number" && typeof b === "number") return a - b; if (typeof a === "boolean" && typeof b === "boolean") return (a ? 1 : 0) - (b ? 1 : 0); return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0; };
const eq = (a, b) => same(a, b);
function match(path, data, w) {
  const v = fieldOf(path, data, w.f);
  switch (w.op) {
    case "==": return v !== undefined && eq(v, w.v);
    case "!=": return v !== undefined && !eq(v, w.v);
    case "<": return v !== undefined && cmp(v, w.v) < 0;
    case "<=": return v !== undefined && cmp(v, w.v) <= 0;
    case ">": return v !== undefined && cmp(v, w.v) > 0;
    case ">=": return v !== undefined && cmp(v, w.v) >= 0;
    case "in": return v !== undefined && (w.v || []).some(x => eq(x, v));
    case "not-in": return v !== undefined && !(w.v || []).some(x => eq(x, v));
    case "array-contains": return Array.isArray(v) && v.some(x => eq(x, w.v));
    case "array-contains-any": return Array.isArray(v) && v.some(x => (w.v || []).some(y => eq(x, y)));
  }
  return false;
}
export const getDocs = async q => {
  const pre = q.__path + "/";
  let rows = [];
  for (const [p, d] of DOCS) if (p.startsWith(pre) && !p.slice(pre.length).includes("/")) rows.push([p, d]);
  for (const w of q.w || []) rows = rows.filter(([p, d]) => match(p, d, w));
  const ords = (q.o || []).slice();
  for (const w of q.w || []) if (["<", "<=", ">", ">=", "!=", "not-in"].includes(w.op) && !ords.some(o => o.f === w.f)) ords.unshift({ f: w.f, dir: 1 });   // 부등식 칸은 정렬에도
  for (const o of ords) rows = rows.filter(([p, d]) => fieldOf(p, d, o.f) !== undefined);
  rows.sort((A, B) => { for (const o of ords) { const c = cmp(fieldOf(A[0], A[1], o.f), fieldOf(B[0], B[1], o.f)) * o.dir; if (c) return c; } return A[0] < B[0] ? -1 : A[0] > B[0] ? 1 : 0; });
  if (q.after && q.after.length) {
    const a = q.after[0];
    let idx = -1;
    if (a && a.ref && a.ref.__path) idx = rows.findIndex(([p]) => p === a.ref.__path);
    else if (ords.length) { idx = -1; for (let i = 0; i < rows.length; i++) { let c = 0; for (let j = 0; j < ords.length && j < q.after.length; j++) { c = cmp(fieldOf(rows[i][0], rows[i][1], ords[j].f), q.after[j]) * ords[j].dir; if (c) break; } if (c <= 0) idx = i; } }
    rows = rows.slice(idx + 1);
  }
  if (q.lim != null) rows = rows.slice(0, q.lim);
  const docs = rows.map(([p, d]) => snapOf(p, d));
  return { docs, size: docs.length, empty: !docs.length, forEach: f => docs.forEach(f) };
};
export const getCountFromServer = async q => { const n = (await getDocs(q)).size; return { data: () => ({ count: n }) }; };

// ── Auth: 늘 주인 ──
const user = { uid: KIT_UID, isAnonymous: false, email: "owner@kit.local", emailVerified: true, displayName: "주인", photoURL: "", providerData: [{ providerId: "google.com", uid: KIT_UID, email: "owner@kit.local" }], metadata: {}, getIdToken: async () => "kit", getIdTokenResult: async () => ({ token: "kit", signInProvider: "google.com", claims: {} }), reload: async () => {}, delete: async () => {}, toJSON: () => ({ uid: KIT_UID }) };
const srvUser = m => !m || !m.role ? null : m.role === "owner" ? user : { uid: m.uid, isAnonymous: false, email: "", emailVerified: false, displayName: m.name || "guest", photoURL: "", providerData: [{ providerId: "kit", uid: m.uid }], metadata: {}, getIdToken: async () => "kit", getIdTokenResult: async () => ({ token: "kit", signInProvider: "kit", claims: {} }), reload: async () => {}, delete: async () => {}, toJSON: () => ({ uid: m.uid }), kitVisitor: true };
const auth = { currentUser: STATIC ? null : (SERVER || NARU) ? srvUser(me) : user, kit: true };
export const getAuth = () => auth;
const authCbs = [];
export const onAuthStateChanged = (a, cb) => { authCbs.push(cb); setTimeout(() => cb(auth.currentUser), 0); return () => { const i = authCbs.indexOf(cb); if (i >= 0) authCbs.splice(i, 1); }; };
// 서버판 로그인 창: 주인은 비밀번호, 방문자는 이름 — 어느 쪽이든 서버가 정함
function srvLoginDialog() {
  return new Promise((res, rej) => {
    const box = document.createElement("div");
    if (NARU) {
      box.innerHTML = `<div style="position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif"><form style="background:#fff;color:#222;border-radius:14px;padding:22px 22px 18px;width:min(92vw,320px);box-shadow:0 20px 60px rgba(0,0,0,.3)"><p style="margin:0 0 4px;font-size:11px;letter-spacing:.2em;color:#888">LOGIN</p><p style="margin:0 0 14px;font-size:13px;line-height:1.5">방문자는 <b>이름</b>만 적으면 방명록 · 댓글 · 공감을 남길 수 있어요.</p><input name="name" placeholder="이름 (방문자)" maxlength="20" autocomplete="off" style="width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #ddd;border-radius:8px;font-size:14px"><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px"><button type="button" data-x style="padding:8px 14px;border:1px solid #ddd;background:#fff;border-radius:8px;font-size:13px;cursor:pointer">닫기</button><button type="submit" style="padding:8px 16px;border:0;background:#222;color:#fff;border-radius:8px;font-size:13px;cursor:pointer">들어가기</button></div><p style="margin:16px 0 6px;font-size:12px;color:#888;border-top:1px solid #eee;padding-top:12px">이 홈의 주인이면</p><button type="button" data-owner style="width:100%;padding:9px 12px;border:1px solid #222;background:#fff;border-radius:8px;font-size:13px;cursor:pointer">⛵ 나루 계정으로 로그인</button></form></div>`;
      document.body.appendChild(box);
      const form = box.querySelector("form"), close = () => box.remove();
      box.querySelector("[data-x]").onclick = () => { close(); const e = new Error("닫았어요"); e.code = "auth/popup-closed-by-user"; rej(e); };
      box.querySelector("[data-owner]").onclick = () => { NB.signIn().catch(e => alert("나루 로그인이 안 됐어요 — " + e.message)); };
      form.onsubmit = ev => { ev.preventDefault(); const name = form.name.value.trim(); if (!name) return; close(); res(NB.visitor(name)); };
      setTimeout(() => form.name.focus(), 50);
      return;
    }
    box.innerHTML = `<div style="position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif"><form style="background:#fff;color:#222;border-radius:14px;padding:22px 22px 18px;width:min(92vw,320px);box-shadow:0 20px 60px rgba(0,0,0,.3)"><p style="margin:0 0 4px;font-size:11px;letter-spacing:.2em;color:#888">LOGIN</p><p style="margin:0 0 14px;font-size:13px;line-height:1.5">방문자는 <b>이름</b>만 적으면 방명록 · 댓글 · 공감을 남길 수 있어요.<br>주인은 <b>비밀번호</b>를 적어 주세요.</p><input name="name" placeholder="이름 (방문자)" maxlength="20" autocomplete="off" style="width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #ddd;border-radius:8px;font-size:14px;margin-bottom:8px"><input name="pw" type="password" placeholder="비밀번호 (주인)" autocomplete="current-password" style="width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #ddd;border-radius:8px;font-size:14px"><p data-err style="margin:8px 0 0;font-size:12px;color:#c0392b;min-height:14px"></p><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px"><button type="button" data-x style="padding:8px 14px;border:1px solid #ddd;background:#fff;border-radius:8px;font-size:13px;cursor:pointer">닫기</button><button type="submit" style="padding:8px 16px;border:0;background:#222;color:#fff;border-radius:8px;font-size:13px;cursor:pointer">들어가기</button></div></form></div>`;
    document.body.appendChild(box);
    const form = box.querySelector("form"), err = box.querySelector("[data-err]");
    const close = () => box.remove();
    box.querySelector("[data-x]").onclick = () => { close(); const e = new Error("닫았어요"); e.code = "auth/popup-closed-by-user"; rej(e); };
    form.onsubmit = async ev => {
      ev.preventDefault();
      const name = form.name.value.trim(), pw = form.pw.value;
      if (!name && !pw) { err.textContent = "이름이나 비밀번호를 적어 주세요."; return; }
      try { const m = await api("/api/login", pw ? { pw } : { name }); close(); res(m); }
      catch (e) { err.textContent = e.message === "HTTP 401" ? "비밀번호가 달라요." : e.message; }
    };
    setTimeout(() => (form.pw.value || !form.name ? form.pw : form.name).focus(), 50);
  });
}
const noop = async () => {
  if (STATIC) { const e = new Error("정적 사이트에서는 로그인할 수 없어요."); e.code = "auth/operation-not-supported-in-this-environment"; throw e; }
  if (SERVER || NARU) { me = await srvLoginDialog(); auth.currentUser = srvUser(me); location.reload(); return { user: auth.currentUser }; }   // 문서를 권한에 맞게 다시 받아야 해서 새로고침
  return { user };
};
export const signInWithPopup = noop, signInWithRedirect = noop, signInAnonymously = noop, signInWithEmailAndPassword = noop, linkWithCredential = noop, linkWithPopup = noop, reauthenticateWithPopup = noop, reauthenticateWithCredential = noop;
export const getRedirectResult = async () => null;
export const signOut = async () => { if (SERVER) { await api("/api/logout", {}); me = null; auth.currentUser = null; } if (NARU) { await NB.signOut(); me = null; auth.currentUser = null; } };   // 로컬 밀키트는 주인 혼자 — 나갈 곳이 없음
export const unlink = async () => user;
export const sendPasswordResetEmail = async () => {}, sendEmailVerification = async () => {};
export const fetchSignInMethodsForEmail = async () => ["google.com"];
export class GoogleAuthProvider { setCustomParameters() {} addScope() {} static credentialFromResult() { return null; } }
export const EmailAuthProvider = { credential: (e, p) => ({ e, p }), PROVIDER_ID: "password" };

// ── Functions: 그 자리에서 ──
export const getFunctions = () => ({ kit: true });
const fnErr = (code, msg) => { const e = new Error(msg); e.code = "functions/" + code; e.details = null; return e; };
export const httpsCallableFromURL = (f, url) => async (data) => {
  const u = String(url || "");
  if (STATIC) throw fnErr("unavailable", "정적 사이트에서는 쓸 수 없어요.");
  data = data || {};
  if (/gateverify/i.test(u)) return { data: { ok: true } };                      // 주인 혼자 쓰는 편집기 — 통행증은 늘 통과
  if (/gateset/i.test(u)) return { data: { ok: true } };
  if (/imgrotate/i.test(u)) return { data: { rotated: 0, skipped: 0 } };
  if (/imgdrop|purgeunused|purgeorphan|purgeghosts|migratehash/i.test(u)) return { data: { ok: true, deleted: 0, n: 0 } };
  if (/nbreverse/i.test(u)) return { data: { list: [], rows: [] } };
  if (/recoveryset|recoveryuse|relink/i.test(u)) throw fnErr("unavailable", "밀키트에는 없는 기능이에요 — 백업 파일로 보관하세요.");
  if (/deletehome/i.test(u)) { await wipeAll(); return { data: { ok: true } }; }
  if (/leave|unlink/i.test(u) && SERVER) return { data: { ok: true } };
  return { data: {} };
};
export const httpsCallable = (f, name) => httpsCallableFromURL(f, String(name));
async function wipeAll() { DOCS.clear(); if (NARU) { await NB.wipe(); return; } if (SERVER) { await api("/api/wipe", {}); return; } await queue(() => tx("docs", "readwrite", s => s.clear())); await queue(() => tx("files", "readwrite", s => s.clear())); }

// ── Storage: 사진은 IndexedDB · 주소는 파이어베이스 모양(kit-sw.js 가 응답) ──
export const getStorage = () => ({ kit: true });
const pathOf = p => { p = String(p || ""); if (NARU && NB.filePath(p)) return NB.filePath(p); if (/^(https?:|gs:)/.test(p)) { try { if (p.startsWith("gs://")) return p.replace(/^gs:\/\/[^/]+\//, ""); return decodeURIComponent(p.split("/o/")[1].split("?")[0]); } catch (e) { return p; } } return p.replace(/^\/+/, ""); };
export const ref = (s, p) => { const path = pathOf(p); return { __path: path, name: path.split("/").pop(), fullPath: path, bucket: BUCKET, parent: { __path: path.split("/").slice(0, -1).join("/") } }; };
export const kitUrl = path => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(path)}?alt=media&token=kit`;
const toBlob = (data, md) => data instanceof Blob ? (md && md.contentType && data.type !== md.contentType ? new Blob([data], { type: md.contentType }) : data) : new Blob([data], { type: (md && md.contentType) || "application/octet-stream" });
export const uploadBytes = async (r, data, md) => { if (STATIC) denied(); const b = toBlob(data, md); if (NARU) { await NB.upload(r.__path, b); return { ref: r, metadata: { fullPath: r.__path, size: b.size, contentType: b.type } }; } await putFile(r.__path, { blob: b, type: b.type, size: b.size, at: Date.now(), meta: (md && md.customMetadata) || {} }); return { ref: r, metadata: { fullPath: r.__path, size: b.size, contentType: b.type } }; };
export const uploadBytesResumable = (r, data, md) => { const p = uploadBytes(r, data, md); p.on = (ev, a, b, c) => { p.then(() => c && c(), e => b && b(e)); }; p.snapshot = { ref: r }; return p; };
export const uploadString = async (r, s, fmt, md) => {
  let b;
  if (fmt === "data_url") { const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(s) || []; const ct = m[1] || (md && md.contentType) || "application/octet-stream"; const body = m[2] ? Uint8Array.from(atob(m[3]), c => c.charCodeAt(0)) : decodeURIComponent(m[3] || ""); b = new Blob([body], { type: ct }); }
  else if (fmt === "base64" || fmt === "base64url") b = new Blob([Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))], { type: (md && md.contentType) || "application/octet-stream" });
  else b = new Blob([s], { type: (md && md.contentType) || "text/plain" });
  return uploadBytes(r, b, md);
};
export const getDownloadURL = async r => { if (NARU) { const u = NB.fileUrl(r.__path); if (!u) { const e = new Error("Object not found"); e.code = "storage/object-not-found"; throw e; } return u; } const f = SERVER ? { ok: 1 } : await idbGet("files", r.__path); if (!f) { const e = new Error("Object not found"); e.code = "storage/object-not-found"; throw e; } return kitUrl(r.__path); };
export const getBytes = async r => { const f = await fileGet(r.__path); if (!f) { const e = new Error("Object not found"); e.code = "storage/object-not-found"; throw e; } return await f.blob.arrayBuffer(); };
export const getBlob = async r => { const f = await fileGet(r.__path); if (!f) { const e = new Error("Object not found"); e.code = "storage/object-not-found"; throw e; } return f.blob; };
export const getMetadata = async r => { const f = await fileGet(r.__path); if (!f) { const e = new Error("Object not found"); e.code = "storage/object-not-found"; throw e; } return { name: r.name, fullPath: r.__path, bucket: BUCKET, size: f.size, contentType: f.type, timeCreated: new Date(f.at).toISOString(), updated: new Date(f.at).toISOString(), customMetadata: f.meta || {}, metadata: { firebaseStorageDownloadTokens: "kit" } }; };
export const updateMetadata = async (r, md) => { if (NARU) return getMetadata(r); const f = await fileGet(r.__path); if (f) { f.meta = { ...(f.meta || {}), ...((md && md.customMetadata) || {}) }; await putFile(r.__path, f); } return getMetadata(r); };
export const deleteObject = async r => { if (STATIC) denied(); if (NARU) { await NB.dropFile(r.__path); return; } await delFile(r.__path); };
export const listAll = async r => { const pre = r.__path ? r.__path + "/" : ""; const keys = (NARU ? NB.fileKeys() : SERVER ? (await api("/api/files")).keys : await idbKeys("files")).filter(k => k.startsWith(pre)); const items = [], prefixes = new Set(); keys.forEach(k => { const rest = k.slice(pre.length); if (rest.includes("/")) prefixes.add(pre + rest.split("/")[0]); else items.push(ref(null, k)); }); return { items, prefixes: [...prefixes].map(p => ref(null, p)) }; };
export const list = async (r, o) => { const all = await listAll(r); return { items: all.items.slice(0, (o && o.maxResults) || all.items.length), prefixes: all.prefixes, nextPageToken: null }; };

// ── App Check: 없음 ──
export const initializeAppCheck = () => ({ kit: true });
export class ReCaptchaEnterpriseProvider { constructor() {} }
export class ReCaptchaV3Provider { constructor() {} }
export const getToken = async () => ({ token: "kit" });

// ── 밀키트 전용: 통째로 내보내기 · 들여오기(백업 zip 과는 별개 — 저장소 전체) ──
export const kitDump = async () => { const docs = {}; for (const [p, d] of DOCS) docs[p] = freeze(d); if (SERVER || NARU) return { docs, files: [] }; const [ks, vs] = await idbAll("files"); return { docs, files: ks.map((k, i) => ({ path: k, blob: vs[i].blob, type: vs[i].type })) }; };
export const kitLoad = async ({ docs, files }) => { await wipeAll(); for (const p in docs || {}) { DOCS.set(p, thaw(docs[p])); putDoc(p, docs[p]); } for (const f of files || []) await putFile(f.path, { blob: f.blob, type: f.type || f.blob.type, size: f.blob.size, at: Date.now(), meta: {} }); await chain; };
window.LV_KIT_API = { dump: kitDump, load: kitLoad, wipe: wipeAll, uid: KIT_UID, docs: DOCS, server: SERVER, naru: NARU, me: () => me };
