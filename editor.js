/* 보면서 쓰기 (BETA) — 본문 칸(#w-body)의 마크다운 원문을 그대로 두고, 그 위에 얹는 편집 화면.
 *
 * 원칙
 *  - 저장 형식은 지금 그대로. 발행·임시저장은 여전히 #w-body.value(원문)를 읽는다.
 *  - 문단마다 원문(data-raw)을 따로 붙들고 있다가, 손대지 않은 문단은 그 원문을 한 글자도 바꾸지 않고 다시 내보낸다.
 *    고친 문단만 화면(DOM) → 런(run) → 원문으로 새로 만든다.
 *  - 에디터가 직접 다루지 못하는 블록(대화·접기·HTML·표·구분선·링크 카드·유튜브·슬라이드·복합 문단)은
 *    원문을 통째로 품은 「카드」로 보여 준다. 카드는 ✎로 원문을 고칠 수 있고, 손대지 않으면 그대로다.
 *  - 보이는 것 = 결과. 글자로 친 문법 기호는 저장할 때 `\`를 붙인다(bodyHTML이 `\*`를 글자로 읽는다).
 *  - 한글 조합 중에는 DOM을 건드리지 않는다. 조합이 끝난 뒤의 입력에서만 원문을 갱신한다.
 *
 * 연결: app.js 끝에서 vedInit(deps)를 부른다. app.js는 window.__ved.active일 때 툴바·사진·대화 넣기를 이쪽으로 넘긴다.
 */

let D = null; // deps from app.js

const ZW = "​";
const ESC_SET = "*_~=[]{}#>|@.)-•\\―";

// ───────────────────────── 런(run) 모델 ─────────────────────────
// run = {t:"text", s, f} | {t:"br"} | {t:"img", n} | {t:"tok", raw} | {t:"sn", raw}
// f = {b,i,u,s, hl:"theme"|"#hex"|null, co:"#hex"|null, sz:number|null, a:url|null}
const F0 = () => ({ b: false, i: false, u: false, s: false, hl: null, co: null, sz: null, a: null });
const fEq = (a, b) => a.b === b.b && a.i === b.i && a.u === b.u && a.s === b.s && a.hl === b.hl && a.co === b.co && a.sz === b.sz && a.a === b.a;
const runLen = r => r.t === "text" ? r.s.length : 1;
const runsLen = rs => rs.reduce((n, r) => n + runLen(r), 0);

const HEX = /#(?:[0-9a-fA-F]{3}){1,2}\b/;

function fmtOfEl(el, f) {
  const g = { ...f }, tag = el.tagName;
  if (tag === "B" || tag === "STRONG") g.b = true;
  else if (tag === "I" || tag === "EM") g.i = true;
  else if (tag === "U") g.u = true;
  else if (tag === "S" || tag === "STRIKE" || tag === "DEL") g.s = true;
  else if (tag === "MARK") {
    const m = (el.getAttribute("style") || "").match(HEX);
    g.hl = m ? m[0].toLowerCase() : "theme";
  } else if (tag === "A") g.a = el.getAttribute("href") || null;
  const st = el.getAttribute("style") || "";
  if (tag === "SPAN" || tag === "FONT" || tag === "DIV") {
    const sz = st.match(/font-size\s*:\s*(\d+(?:\.\d+)?)px/i);
    if (sz) g.sz = Math.min(72, Math.max(8, Math.round(+sz[1])));
    const co = st.match(/(?:^|;)\s*color\s*:\s*(#(?:[0-9a-fA-F]{3}){1,2})/i);
    if (co) g.co = co[1].toLowerCase();
    if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(st)) g.b = true;
    if (/font-style\s*:\s*italic/i.test(st)) g.i = true;
    if (/text-decoration[^;]*underline/i.test(st)) g.u = true;
    if (/text-decoration[^;]*line-through/i.test(st)) g.s = true;
  }
  return g;
}

const isAtomic = n => n.nodeType === 1 && (n.tagName === "BR" || n.tagName === "IMG" || n.classList.contains("ved-chip") || n.classList.contains("sn"));

// 블록 DOM → 런 배열. 줄 나눔은 {t:"br"}.
function collect(node, f, out) {
  for (const c of node.childNodes) {
    if (c.nodeType === 3) {
      const s = c.data.replace(/ /g, " ").replace(/​/g, "");
      if (s) out.push({ t: "text", s, f });
      continue;
    }
    if (c.nodeType !== 1) continue;
    const tag = c.tagName;
    if (tag === "BR") { out.push({ t: "br" }); continue; }
    if (tag === "IMG") {
      if (c.dataset.ph) out.push({ t: "img", n: +c.dataset.ph });
      continue;
    }
    if (c.classList.contains("ved-chip")) { out.push({ t: "tok", raw: c.dataset.tok || "" }); continue; }
    if (c.classList.contains("sn")) {
      const inner = [];
      const t = c.querySelector(".sn-t");
      if (t) collect(t, F0(), inner);
      out.push({ t: "sn", raw: inlineRaw(inner.filter(r => r.t !== "br")) });
      continue;
    }
    if (tag === "LI" || tag === "P" || tag === "DIV" || /^H[1-6]$/.test(tag) || tag === "BLOCKQUOTE") {
      // 브라우저가 끼워 넣은 블록 요소 — 줄 나눔으로 취급
      if (out.length && out[out.length - 1].t !== "br") out.push({ t: "br" });
      collect(c, f, out);
      if (out.length && out[out.length - 1].t !== "br") out.push({ t: "br" });
      continue;
    }
    if (tag === "SCRIPT" || tag === "STYLE") continue;
    collect(c, fmtOfEl(c, f), out);
  }
}

function blockRuns(el) {
  const out = [];
  if (el.tagName === "UL" || el.tagName === "OL") {
    [ ...el.children ].forEach((li, i) => {
      if (i) out.push({ t: "br" });
      const lr = [];
      collect(li, F0(), lr);
      dropTrailBr(lr);
      out.push(...lr);
    });
    // 목록은 항목 경계 br이 끝에 남아야 빈 마지막 항목을 표현한다 — 여기선 떼지 않는다
  } else {
    collect(el, F0(), out);
    dropTrailBr(out);
  }
  // 연속된 br 사이의 빈 줄은 그대로 두되 이중 br(브라우저 삽입) 정리는 하지 않는다 — 사용자의 빈 줄일 수 있다.
  return { meta: metaOf(el), runs: mergeText(out) };
}

// 블록 끝의 <br> 하나는 커서 자리용(placeholder) — 런에서는 뺀다
function dropTrailBr(rs) {
  if (rs.length && rs[rs.length - 1].t === "br") rs.pop();
}

function mergeText(rs) {
  const out = [];
  for (const r of rs) {
    const p = out[out.length - 1];
    if (r.t === "text" && p && p.t === "text" && fEq(p.f, r.f)) p.s += r.s; else out.push(r.t === "text" ? { ...r } : r);
  }
  return out;
}

// 블록 종류 meta = {k:"p"|"h"|"q"|"ul"|"ol"|"cap", lvl, qv:""|'"'|"~", al:""|"c"|"r"|"j"|"i"|"d"}
function metaOf(el) {
  const m = { k: "p", lvl: 2, qv: "", al: "" };
  const tag = el.tagName, cl = el.classList;
  if (/^H[2-4]$/.test(tag)) {
    m.k = "h";
    const n = (el.className.match(/mdh(\d)/) || [])[1];
    m.lvl = n ? +n : +tag[1] - 1;
  } else if (tag === "BLOCKQUOTE") {
    m.k = "q";
    m.qv = cl.contains("q-big") ? '"' : cl.contains("q-letter") ? "~" : "";
  } else if (tag === "UL") m.k = "ul"; else if (tag === "OL") m.k = "ol"; else {
    if (cl.contains("cap")) m.k = "cap";
    m.al = cl.contains("al-c") ? "c" : cl.contains("al-r") ? "r" : cl.contains("al-j") ? "j" : cl.contains("ind") ? "i" : cl.contains("dc") ? "d" : "";
  }
  return m;
}

// ───────────────────────── 런 → 원문 ─────────────────────────
function escText(s, f, inLink) {
  s = s.replace(/\\/g, "\\\\").replace(/\*/g, "\\*").replace(/\[/g, "\\[");
  s = f.u ? s.replace(/_/g, "\\_") : s.replace(/__/g, "\\_\\_");
  s = f.s ? s.replace(/~/g, "\\~") : s.replace(/~~/g, "\\~\\~");
  s = f.hl ? s.replace(/=/g, "\\=") : s.replace(/==/g, "\\=\\=");
  s = f.co || f.sz ? s.replace(/[{}]/g, "\\$&") : s.replace(/\{\{/g, "\\{\\{").replace(/\}\}/g, "\\}\\}");
  if (inLink) s = s.replace(/\]/g, "\\]");
  return s;
}

function wrapFmt(f, s) {
  let r = s;
  if (f.b && f.i) r = "***" + r + "***"; else if (f.b) r = "**" + r + "**"; else if (f.i) r = "*" + r + "*";
  if (f.u) r = "__" + r + "__";
  if (f.s) r = "~~" + r + "~~";
  if (f.hl) r = f.hl === "theme" ? "==" + r + "==" : "==" + f.hl + ":" + r + "==";
  if (f.co) r = "{{" + f.co + ":" + r + "}}";
  if (f.sz) r = "{{" + f.sz + ":" + r + "}}";
  return r;
}

const sameButBI = (a, b) => a.u === b.u && a.s === b.s && a.hl === b.hl && a.co === b.co && a.sz === b.sz && a.a === b.a;

const cleanUrl = u => String(u || "").replace(/[\s)]/g, "");

// 한 줄(br 없음)의 런 → 인라인 원문
function inlineRaw(runs) {
  let out = "", i = 0;
  const rs = mergeText(runs);
  while (i < rs.length) {
    const r = rs[i];
    if (r.t === "text" && r.f.a) {
      // 같은 링크로 묶인 연속 런
      let j = i, inner = "";
      while (j < rs.length && rs[j].t === "text" && rs[j].f.a === r.f.a) {
        const q = rs[j];
        if (q.s) inner += wrapFmt({ ...q.f, a: null }, escText(q.s, q.f, true));
        j++;
      }
      const u = cleanUrl(r.f.a);
      out += /^https?:\/\//.test(u) && inner ? "[" + inner + "](" + u + ")" : inner;
      i = j;
      continue;
    }
    if (r.t === "text") {
      // 굵게가 이어지는 구간은 **a *b* c** 꼴로 묶는다 — 양끝이 기울임이 아닐 때만 문법이 허용한다
      let j = i;
      while (j < rs.length && rs[j].t === "text" && rs[j].f.b && !rs[j].f.a && sameButBI(rs[j].f, r.f)) j++;
      if (j - i >= 2 && !rs[i].f.i && !rs[j - 1].f.i) {
        let inner = "";
        for (let q = i; q < j; q++) {
          const x = rs[q];
          if (x.s) inner += x.f.i ? "*" + escText(x.s, x.f, false) + "*" : escText(x.s, x.f, false);
        }
        out += wrapFmt({ ...r.f, i: false }, inner);
        i = j;
        continue;
      }
      if (r.s) out += wrapFmt(r.f, escText(r.s, r.f, false));
    } else if (r.t === "img") out += "[사진" + r.n + "]";
    else if (r.t === "tok") out += r.raw;
    else if (r.t === "sn") out += "[주:" + r.raw.replace(/\]/g, "\\]").slice(0, 200) + "]";
    i++;
  }
  return out;
}

const HR_T = /^(?:@[crj][ \t]+)?(-{3,}|―{3,}|={3,}|\.{3,}|~{3,}|\*{3,})[ \t]*$/;

// 평문 문단의 한 줄이 다른 문법으로 읽히지 않게 첫 글자에 `\`
function guardLine(l) {
  if (!l) return l;
  if (/^(#{1,3}\s|>|[-•]\s|~\s|@[crjid]\s|\|.*\|\s*$)/.test(l) || HR_T.test(l)) return "\\" + l;
  const m = l.match(/^(\d+)([.)])\s/);
  if (m) return m[1] + "\\" + l.slice(m[1].length);
  return l;
}

const splitLines = runs => {
  const lines = [ [] ];
  for (const r of runs) {
    if (r.t === "br") lines.push([]); else lines[lines.length - 1].push(r);
  }
  return lines;
};

const lineEmpty = ln => !ln.some(r => r.t !== "text" || r.s.trim());

function runsToRaw(meta, runs) {
  const lines = splitLines(runs);
  const ls = lines.map(inlineRaw);
  if (meta.k === "h") {
    const t = ls.join(" ").trim();
    return t ? "#".repeat(Math.min(3, Math.max(1, meta.lvl || 1))) + " " + t : "";
  }
  if (meta.k === "cap") {
    const t = ls.join(" ").trim();
    return t ? "~ " + t : "";
  }
  if (meta.k === "q") return ls.map(l => ">" + meta.qv + " " + l).join("\n");
  if (meta.k === "ul" || meta.k === "ol") {
    // 끝의 빈 항목은 문법에 담을 수 없다(trim에 지워짐) — 화면에만 두고 원문에선 뺀다
    const L = ls.slice();
    while (L.length && !L[L.length - 1].trim()) L.pop();
    if (!L.length) return "";
    return meta.k === "ul" ? L.map(l => "- " + l).join("\n") : L.map((l, i) => i + 1 + ". " + l).join("\n");
  }
  // p
  if (lines.every(lineEmpty)) return "";
  const body = ls.map(guardLine).join("\n");
  return (meta.al ? "@" + meta.al + " " : "") + body;
}

// ───────────────────────── 원문 → 블록 ─────────────────────────
// block = {card:true, sub, raw, gap} | {card:false, raw, gap}
function findCards(raw) {
  const found = [];
  for (const [rx, sub] of [ [ D.RX_EXC, "exc" ], [ D.RX_FOLD, "fold" ], [ D.RX_TALK, "talk" ], [ D.RX_HB, "html" ] ]) {
    rx.lastIndex = 0;
    let m;
    while (m = rx.exec(raw)) found.push({ s: m.index, e: m.index + m[0].length, sub });
  }
  found.sort((a, b) => a.s - b.s || b.e - a.e);
  const out = [];
  let end = 0;
  for (const f of found) {
    if (f.s < end) continue;
    out.push(f);
    end = f.e;
  }
  return out;
}

function tmpl(html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  return t.content;
}

const SLIDE_ONLY = /^\s*\[슬라이드[^\]]*\]\s*$/;

// 평문 조각이 편집 가능한 한 덩어리인지 — bodyHTML 결과가 p/h/blockquote/ul/ol 하나뿐이어야 한다
function classify(piece) {
  if (SLIDE_ONLY.test(piece)) return { card: true, sub: "slide" };
  const frag = tmpl(D.bodyHTML(piece));
  const kids = [ ...frag.childNodes ].filter(n => n.nodeType !== 3 || n.data.trim());
  if (kids.length === 1 && kids[0].nodeType === 1) {
    const el = kids[0], tag = el.tagName;
    if (tag === "P" && !el.classList.contains("pgap") || /^H[2-4]$/.test(tag) && el.classList.contains("mdh") || tag === "BLOCKQUOTE" || tag === "UL" || tag === "OL") return { card: false };
    if (tag === "HR") return { card: true, sub: "hr" };
    if (el.classList.contains("mdt-wrap")) return { card: true, sub: "table" };
    if (el.classList.contains("lcard")) return { card: true, sub: "lcard" };
    if (el.classList.contains("yt-wrap")) return { card: true, sub: "yt" };
  }
  return { card: true, sub: "mixed" };
}

function parseDoc(raw) {
  raw = String(raw ?? "").replace(/\r\n?/g, "\n");
  const blocks = [];
  let pos = 0, pend = 0;
  const pushText = (text, isFirstSeg) => {
    const lead = (/^\n*/.exec(text) || [ "" ])[0].length;
    let core = text.slice(lead);
    const trail = (/\n*$/.exec(core) || [ "" ])[0].length;
    core = core.slice(0, core.length - trail);
    if (!core) { pend += lead + trail; return; }
    if (isFirstSeg && lead > 0 && !blocks.length) {
      blocks.push({ card: false, raw: "", gap: 0 });
      pend = lead;
    } else pend += lead;
    const parts = core.split(/(\n{2,})/);
    for (let i = 0; i < parts.length; i++) {
      if (i % 2) { // 구분(빈 줄들)
        const n = parts[i].length;
        for (let k = 0; k < n - 2; k++) blocks.push({ card: false, raw: "", gap: 1 });
        pend = 2;
        continue;
      }
      const piece = parts[i];
      const c = classify(piece);
      blocks.push(c.card ? { card: true, sub: c.sub, raw: piece, gap: pend } : { card: false, raw: piece, gap: pend });
      pend = 0;
    }
    pend = trail;
  };
  const cards = findCards(raw);
  cards.forEach((c, i) => {
    pushText(raw.slice(pos, c.s), i === 0);
    blocks.push({ card: true, sub: c.sub, raw: raw.slice(c.s, c.e), gap: pend });
    pend = 0;
    pos = c.e;
  });
  pushText(raw.slice(pos), cards.length === 0);
  if (pend > 0) blocks.push({ card: false, raw: "", gap: pend, tail: true });
  if (!blocks.length) blocks.push({ card: false, raw: "", gap: 0 });
  if (blocks.length) blocks[0].gap = 0;
  return blocks;
}

// 블록 배열 → 원문. 비어 있는 문단은 빈 줄 하나로.
function joinBlocks(items) {
  // items: [{raw, gap, card, empty}]
  let out = "", first = true, prevEdit = false;
  for (const b of items) {
    if (b.ghost) continue;
    const empty = !b.card && b.raw === "";
    if (first) {
      out += b.raw;
      first = false;
    } else {
      let gap = Math.max(1, +b.gap || 2);
      if (empty) { if (!b.tail) gap = 1; } else if (!b.card && prevEdit && gap < 2) gap = 2;
      out += "\n".repeat(gap) + b.raw;
    }
    prevEdit = !b.card && !empty;
  }
  return out;
}

// ───────────────────────── 블록 DOM 만들기 ─────────────────────────
const SUB_LABEL = { exc: "❞ 발췌", fold: "▸ 접기", talk: "💬 대화", html: "</> HTML", hr: "― 구분선", table: "▦ 표", lcard: "🔗 링크 카드", yt: "▶ 유튜브", slide: "⇆ 슬라이드", mixed: "✦ 복합 문단" };

function imgsNow() { return D.imgs() || []; }

// 글 속 [사진N] · [슬라이드…] · [메모:글|내용] 토큰을 실제 사진/칩으로 — 메모는 칩으로 두고(누르면 원문 고치기) 저장 때 원문 그대로
const TOK_RE = /\[(?:사진\d+|슬라이드[^\]]*|메모:[^\]\n|]{1,200}\|[^\]\n]{1,500})\]/;
const TOK_SPLIT = /(\[(?:사진\d+|슬라이드[^\]]*|메모:[^\]\n|]{1,200}\|[^\]\n]{1,500})\])/;
function chipLabel(tok) {
  const m = tok.match(/^\[메모:([^\]\n|]{1,200})\|/);
  return m ? "✎ " + m[1] : "⇆ " + tok.slice(1, -1);
}
function substituteTokens(el) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const texts = [];
  let n;
  while (n = walker.nextNode()) if (TOK_RE.test(n.data)) texts.push(n);
  const imgs = imgsNow();
  texts.forEach(tn => {
    if (tn.parentElement && tn.parentElement.closest(".sn,a")) return;
    const parts = tn.data.split(TOK_SPLIT);
    const frag = document.createDocumentFragment();
    parts.forEach((p, i) => {
      if (!(i % 2)) { if (p) frag.appendChild(document.createTextNode(p)); return; }
      const m = p.match(/^\[사진(\d+)\]$/);
      if (m && imgs[+m[1] - 1]) {
        const im = document.createElement("img");
        im.className = "ved-img";
        im.dataset.ph = m[1];
        im.src = imgs[+m[1] - 1];
        im.alt = "";
        im.draggable = true;
        im.title = "끌어서 옮길 수 있어요 · 누르면 빼기";
        im.contentEditable = "false";
        frag.appendChild(im);
      } else {
        const ch = document.createElement("span");
        ch.className = "ved-chip";
        ch.contentEditable = "false";
        ch.dataset.tok = p;
        ch.textContent = m ? "🖼 사진" + m[1] + " (없음)" : chipLabel(p);
        frag.appendChild(ch);
      }
    });
    tn.parentNode.replaceChild(frag, tn);
  });
}

function makeEdit(raw, gap, ghost, tail, tailItem) {
  let el = null;
  if (raw !== "") {
    const frag = tmpl(D.bodyHTML(raw));
    el = [ ...frag.childNodes ].find(n => n.nodeType === 1) || null;
  }
  if (!el) {
    el = document.createElement("p");
  }
  el.classList.add("ved-b");
  el.dataset.raw = raw;
  el.dataset.gap = String(gap ?? 2);
  if (ghost) el.dataset.ghost = "1";
  if (tail) el.dataset.tail = "1";
  substituteTokens(el);
  // ✎ 본문 메모 — 보기용 .mn 마크업(app.js 렌더)은 편집 창에선 칩 하나로 (저장 때 원문 토큰 그대로)
  el.querySelectorAll(".mn").forEach(m => {
    const t = m.querySelector(".mn-t")?.textContent || "", b = m.querySelector(".mn-b");
    const body = b ? [ ...b.childNodes ].filter(n => !(n.nodeType === 1 && n.classList.contains("mn-x"))).map(n => n.textContent).join("") : "";
    const col = (m.getAttribute("style") || "").match(/--mnc:\s*(#[0-9a-f]{3,6})/i);
    const ch = document.createElement("span");
    ch.className = "ved-chip";
    ch.contentEditable = "false";
    ch.dataset.tok = "[메모:" + t + "|" + body + (col ? "|" + col[1] : "") + "]";
    ch.textContent = chipLabel(ch.dataset.tok);
    m.replaceWith(ch);
  });
  // 사이드노트는 통째로 한 글자처럼
  el.querySelectorAll(".sn").forEach(s => {
    s.contentEditable = "false";
    s.title = "사이드노트 — 눌러서 고치기";
  });
  // 커서가 들어갈 자리 보장 — 비어 있거나 <br>로 끝나면 placeholder <br> 하나를 더 둔다
  const fill = node => {
    const last = node.lastChild;
    if (!node.textContent && !node.querySelector("img,.ved-chip,.sn") || last && last.nodeType === 1 && last.tagName === "BR") node.appendChild(document.createElement("br"));
  };
  if (el.tagName === "UL" || el.tagName === "OL") {
    if (!el.children.length || tailItem) el.appendChild(document.createElement("li"));
    [ ...el.children ].forEach(fill);
  } else fill(el);
  return el;
}

function cardPreview(raw) {
  return D.withImgs(D.bodyHTML(raw), imgsNow()) || '<p class="ved-cempty">(비어 있음)</p>';
}

function makeCard(raw, gap, sub) {
  const el = document.createElement("div");
  el.className = "ved-card" + (sub === "hr" ? " ved-hr" : "");
  el.contentEditable = "false";
  el.dataset.raw = raw;
  el.dataset.gap = String(gap ?? 2);
  el.dataset.sub = sub || "mixed";
  renderCardInner(el);
  return el;
}

function renderCardInner(el) {
  const sub = el.dataset.sub, raw = el.dataset.raw;
  el.innerHTML = `<div class="ved-ch"><span class="ved-ck">${SUB_LABEL[sub] || SUB_LABEL.mixed}</span><span class="ved-cb"><button type="button" data-a="edit" title="이 블록의 원문을 직접 고칩니다">✎ 원문 고치기</button><button type="button" data-a="del" title="이 블록 지우기">✕</button></span></div><div class="ved-cp post"></div>`;
  const pv = el.querySelector(".ved-cp");
  try {
    pv.innerHTML = cardPreview(raw);
    if (D.hydrateLinkCards) D.hydrateLinkCards(pv);
  } catch (e) {
    pv.innerHTML = '<p class="ved-cempty">미리보기를 그리지 못했어요</p>';
  }
}

function cardEditOpen(el) {
  if (el.querySelector(".ved-cta")) return;
  const pv = el.querySelector(".ved-cp");
  pv.classList.add("hidden");
  const ta = document.createElement("textarea");
  ta.className = "ved-cta";
  ta.value = el.dataset.raw;
  ta.rows = Math.min(16, Math.max(3, el.dataset.raw.split("\n").length + 1));
  ta.spellcheck = false;
  const bar = document.createElement("div");
  bar.className = "ved-cf";
  bar.innerHTML = `<span class="ved-cfn">지금 쓰는 문법 그대로 고치면 돼요</span><button type="button" data-a="cancel">취소</button><button type="button" class="pri" data-a="ok">완료</button>`;
  el.appendChild(ta);
  el.appendChild(bar);
  el.classList.add("editing");
  ta.focus();
  ta.addEventListener("keydown", e => {
    if (e.key === "Escape") { e.preventDefault(); cardEditClose(el, false); }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); cardEditClose(el, true); }
    e.stopPropagation();
  });
}

function cardEditClose(el, save) {
  const ta = el.querySelector(".ved-cta");
  if (!ta) return;
  const v = ta.value.replace(/\r\n?/g, "\n");
  el.querySelector(".ved-cf")?.remove();
  ta.remove();
  el.classList.remove("editing");
  el.querySelector(".ved-cp")?.classList.remove("hidden");
  if (!save || v === el.dataset.raw) return;
  // 고친 원문은 다시 블록으로 읽어 들인다 — 블록 하나가 여러 개로 갈라질 수도 있다
  const parts = parseDoc(v).filter(b => !(b.raw === "" && !b.card) || true);
  const gap0 = +el.dataset.gap || 2;
  const els = parts.map((b, i) => b.card ? makeCard(b.raw, i ? b.gap : gap0, b.sub) : makeEdit(b.raw, i ? b.gap : gap0));
  if (!els.length) { el.remove(); afterStructure(); return; }
  el.replaceWith(...els);
  afterStructure();
  pushHist();
  sync(true);
}

// ───────────────────────── 상태 ─────────────────────────
const S = {
  root: null, ta: null, active: false, composing: false, pendSync: false, syncing: false, lastSynced: null,
  obs: null, muted: 0, hist: [], hi: -1, histT: 0, selCard: null, savedRange: null, timer: 0, poll: 0, imgBar: null
};

const $ = s => document.querySelector(s);

function blocks() { return [ ...S.root.children ]; }

function blockOf(node) {
  if (!node) return null;
  if (node === S.root) return null;
  let n = node.nodeType === 1 ? node : node.parentElement;
  while (n && n.parentElement !== S.root) n = n.parentElement;
  return n && n.parentElement === S.root ? n : null;
}

const isCard = el => !!el && el.classList.contains("ved-card");
const isEdit = el => !!el && el.classList.contains("ved-b");

// (node, offset) → 블록 안 글자 위치
function posToOffset(block, node, off) {
  let target = node, mode = "at";
  if (node.nodeType === 1 && !isAtomic(node)) {
    if (off < node.childNodes.length) { target = node.childNodes[off]; mode = "before"; } else { target = node; mode = "after"; }
  } else if (node.nodeType === 1) { // atomic element itself with offset
    target = node; mode = off ? "after" : "before";
  }
  let n = 0, done = false, res = 0;
  const walk = el => {
    for (const c of el.childNodes) {
      if (done) return;
      if (c.nodeType === 1 && c.tagName === "LI" && c !== el.firstElementChild) n += 1; // 항목 경계 = 줄 나눔 한 글자
      if (mode === "before" && c === target) { res = n; done = true; return; }
      if (c.nodeType === 3) {
        if (mode === "at" && c === target) { res = n + Math.min(off, c.length); done = true; return; }
        n += c.length;
      } else if (c.nodeType === 1) {
        if (isAtomic(c)) n += 1; else walk(c);
        if (mode === "after" && c === target) { res = n; done = true; return; }
      }
    }
  };
  if (mode === "after" && target === block) { walk(block); return n; }
  walk(block);
  return done ? res : n;
}

const endOf = node => {
  const last = node.lastChild;
  if (last && last.nodeType === 3) return { node: last, off: last.length };
  if (last && last.nodeType === 1 && last.tagName === "BR") return { node, off: [ ...node.childNodes ].indexOf(last) };
  return { node, off: node.childNodes.length };
};

function offsetToPos(block, k) {
  let res = null;
  const walk = el => {
    for (const c of el.childNodes) {
      if (res) return;
      if (c.nodeType === 1 && c.tagName === "LI" && c !== el.firstElementChild) {
        if (k === 0) { res = endOf(c.previousElementSibling); return; }
        k -= 1;
      }
      if (c.nodeType === 3) {
        if (k <= c.length) { res = { node: c, off: k }; return; }
        k -= c.length;
      } else if (c.nodeType === 1) {
        if (isAtomic(c)) {
          if (k === 0) { res = { node: c.parentNode, off: [ ...c.parentNode.childNodes ].indexOf(c) }; return; }
          k -= 1;
          if (k === 0) { res = { node: c.parentNode, off: [ ...c.parentNode.childNodes ].indexOf(c) + 1 }; return; }
        } else walk(c);
      }
    }
  };
  walk(block);
  if (!res) return endOf(block.tagName === "UL" || block.tagName === "OL" ? block.lastElementChild || block : block);
  return res;
}

function getSel() {
  const sel = document.getSelection();
  let rg = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  if (!rg || !S.root.contains(rg.commonAncestorContainer)) rg = S.savedRange;
  if (!rg || !S.root.contains(rg.commonAncestorContainer)) return null;
  const sb = blockOf(rg.startContainer) || (rg.startContainer === S.root ? S.root.childNodes[Math.min(rg.startOffset, S.root.childNodes.length - 1)] : null);
  const eb = blockOf(rg.endContainer) || (rg.endContainer === S.root ? S.root.childNodes[Math.min(rg.endOffset, S.root.childNodes.length - 1)] : null);
  if (!sb || !eb) return null;
  const s = rg.startContainer === S.root ? 0 : posToOffset(sb, rg.startContainer, rg.startOffset);
  const e = rg.endContainer === S.root ? (isEdit(eb) ? runsLen(blockRuns(eb).runs) : 0) : posToOffset(eb, rg.endContainer, rg.endOffset);
  return { sb, eb, s, e, collapsed: rg.collapsed };
}

function setCaret(block, k, k2) {
  if (!block || !block.isConnected) return;
  if (isCard(block)) { selectCard(block); return; }
  const a = offsetToPos(block, k);
  const b = k2 == null ? a : offsetToPos(block, k2);
  const sel = document.getSelection();
  const rg = document.createRange();
  try {
    rg.setStart(a.node, a.off);
    rg.setEnd(b.node, b.off);
    sel.removeAllRanges();
    sel.addRange(rg);
    S.savedRange = rg.cloneRange();
  } catch (e) {}
}

// ───────────────────────── 런 조작 ─────────────────────────
function sliceRuns(runs, s, e) {
  const out = [];
  let n = 0;
  for (const r of runs) {
    const L = runLen(r), a = Math.max(s, n), b = Math.min(e, n + L);
    if (b > a) {
      if (r.t === "text") out.push({ t: "text", s: r.s.slice(a - n, b - n), f: { ...r.f } }); else out.push({ ...r });
    }
    n += L;
    if (n >= e) break;
  }
  return out;
}

function insertRuns(runs, k, ins) {
  return mergeText(sliceRuns(runs, 0, k).concat(ins, sliceRuns(runs, k, Infinity)));
}

function fmtAt(runs, k) {
  // k 위치 바로 앞 글자의 서식 (없으면 뒤 글자)
  let n = 0;
  for (const r of runs) {
    const L = runLen(r);
    if (r.t === "text" && k > n && k <= n + L) return { ...r.f };
    n += L;
  }
  n = 0;
  for (const r of runs) {
    const L = runLen(r);
    if (r.t === "text" && k >= n && k < n + L) return { ...r.f };
    n += L;
  }
  return F0();
}

// 범위의 글자 런에 서식 적용. fn(f) → 새 f
function mapRange(runs, s, e, fn) {
  const out = [];
  let n = 0;
  for (const r of runs) {
    const L = runLen(r);
    if (r.t !== "text" || e <= n || s >= n + L) { out.push(r); n += L; continue; }
    const a = Math.max(s, n) - n, b = Math.min(e, n + L) - n;
    if (a > 0) out.push({ t: "text", s: r.s.slice(0, a), f: { ...r.f } });
    out.push({ t: "text", s: r.s.slice(a, b), f: fn({ ...r.f }) });
    if (b < L) out.push({ t: "text", s: r.s.slice(b), f: { ...r.f } });
    n += L;
  }
  return mergeText(out);
}

function rangeAll(runs, s, e, pred) {
  let n = 0, any = false;
  for (const r of runs) {
    const L = runLen(r);
    if (r.t === "text" && e > n && s < n + L) {
      const seg = r.s.slice(Math.max(s, n) - n, Math.min(e, n + L) - n);
      if (seg.trim()) { any = true; if (!pred(r.f)) return false; }
    }
    n += L;
  }
  return any;
}

// ───────────────────────── 블록 커밋 ─────────────────────────
function mute(fn) {
  S.muted++;
  try { return fn(); } finally { S.muted--; }
}

// 블록을 (meta, runs)로 다시 그린다. 돌려주는 값은 새 요소.
const tailItemOf = (meta, runs) => {
  if (meta.k !== "ul" && meta.k !== "ol") return false;
  const lines = splitLines(runs);
  return lines.length > 1 && lineEmpty(lines[lines.length - 1]) && !lines.every(lineEmpty);
};

function commit(el, meta, runs, gap) {
  const raw = runsToRaw(meta, runs);
  const ne = makeEdit(raw, gap ?? el.dataset.gap, false, false, tailItemOf(meta, runs));
  if (el.dataset.ghost && raw === "") ne.dataset.ghost = "1";
  mute(() => el.replaceWith(ne));
  return ne;
}

function newEdit(meta, runs, gap) {
  return makeEdit(runsToRaw(meta, runs), gap ?? 2, false, false, tailItemOf(meta, runs));
}

function afterStructure() {
  mute(() => fixGhosts());
}

// 카드끼리 붙어 있거나 카드로 시작·끝나면 커서가 들어갈 빈 문단을 둔다
function fixGhosts() {
  const kids = blocks();
  // 필요 없는 빈 유령 문단 제거
  kids.forEach(el => {
    if (!el.dataset.ghost) return;
    if (el.textContent || el.querySelector("img,.ved-chip,.sn")) { delete el.dataset.ghost; return; }
    const p = el.previousElementSibling, n = el.nextElementSibling;
    const need = (!p || isCard(p)) && (!n || isCard(n));
    if (!need) el.remove();
  });
  const k2 = blocks();
  if (!k2.length) { S.root.appendChild(makeEdit("", 0, true)); return; }
  for (let i = 0; i < k2.length; i++) {
    const el = k2[i], nx = k2[i + 1];
    if (isCard(el) && (!nx || isCard(nx))) el.after(makeEdit("", nx ? 2 : 2, true));
  }
  const f = S.root.firstElementChild;
  if (isCard(f)) S.root.prepend(makeEdit("", 0, true));
}

// ───────────────────────── 문서 그리기·직렬화 ─────────────────────────
function renderDoc(raw) {
  const bl = parseDoc(raw);
  mute(() => {
    S.root.innerHTML = "";
    bl.forEach(b => S.root.appendChild(b.card ? makeCard(b.raw, b.gap, b.sub) : makeEdit(b.raw, b.gap, false, b.tail)));
    fixGhosts();
  });
  S.root.dataset.empty = String(raw ?? "").trim() ? "" : "1";
  S.selCard = null;
}

function serialize(force) {
  const items = blocks().map(el => {
    if (isCard(el)) return { card: true, raw: el.dataset.raw, gap: +el.dataset.gap };
    let raw = el.dataset.raw;
    if (force || el.dataset.dirty) {
      const { meta, runs } = blockRuns(el);
      raw = runsToRaw(meta, runs);
    }
    const ghost = !!el.dataset.ghost && raw === "";
    return { card: false, raw, gap: +el.dataset.gap, ghost, tail: !!el.dataset.tail };
  });
  return joinBlocks(items);
}

function sync(now) {
  clearTimeout(S.timer);
  if (!S.active) return;
  if (S.composing) { S.pendSync = true; return; }
  const run = () => {
    if (!S.active) return;
    const v = serialize(false);
    if (v !== S.ta.value) {
      S.syncing = true;
      S.ta.value = v;
      S.ta.dispatchEvent(new Event("input", { bubbles: true }));
      S.syncing = false;
    }
    S.lastSynced = S.ta.value;
    S.pendSync = false;
    S.root.dataset.empty = v.trim() ? "" : "1";
  };
  if (now) run(); else S.timer = setTimeout(run, 250);
}

// ───────────────────────── 되돌리기 ─────────────────────────
function snapshot() {
  const sel = getSel();
  const bi = sel ? blocks().indexOf(sel.sb) : -1;
  return { raw: serialize(false), bi, s: sel ? sel.s : 0, e: sel ? sel.e : 0, same: sel ? sel.sb === sel.eb : true };
}

function pushHist(coalesce) {
  if (!S.active) return;
  const snap = snapshot();
  const top = S.hist[S.hi];
  if (top && top.raw === snap.raw) { Object.assign(top, snap); return; }
  const now = Date.now();
  if (coalesce && top && now - S.histT < 1200 && S.hi === S.hist.length - 1) {
    S.hist[S.hi] = snap;
  } else {
    S.hist = S.hist.slice(0, S.hi + 1);
    S.hist.push(snap);
    if (S.hist.length > 200) S.hist.shift();
    S.hi = S.hist.length - 1;
  }
  S.histT = now;
}

function applyHist(i) {
  const snap = S.hist[i];
  if (!snap) return;
  S.hi = i;
  renderDoc(snap.raw);
  const bl = blocks();
  const b = bl[Math.min(Math.max(0, snap.bi), bl.length - 1)];
  if (b) setCaret(b, snap.s, snap.same ? snap.e : snap.s);
  sync(true);
}

function undo() {
  clearTimeout(S.histTimer);
  // 타이핑 중이던 내용을 먼저 기록
  pushHist(false);
  if (S.hi > 0) applyHist(S.hi - 1);
}

function redo() {
  clearTimeout(S.histTimer);
  if (S.hi < S.hist.length - 1) applyHist(S.hi + 1);
}

// ───────────────────────── 선택 카드 ─────────────────────────
function selectCard(el) {
  clearCardSel();
  if (!el) return;
  el.classList.add("sel");
  S.selCard = el;
  try { document.getSelection().removeAllRanges(); } catch (e) {}
}

function clearCardSel() {
  if (S.selCard) S.selCard.classList.remove("sel");
  S.selCard = null;
}

function removeCard(el) {
  const nx = el.nextElementSibling, pv = el.previousElementSibling;
  mute(() => el.remove());
  afterStructure();
  const t = (isEdit(nx) ? nx : null) || (isEdit(pv) ? pv : null) || blocks().find(isEdit);
  if (t) setCaret(t, isEdit(pv) && t === pv ? runsLen(blockRuns(t).runs) : 0);
  clearCardSel();
  pushHist();
  sync(true);
}

// ───────────────────────── 편집 동작 ─────────────────────────
// 여러 블록에 걸친 선택 지우기 → {block, k}
function deleteRange(sel) {
  const { sb, eb, s, e } = sel;
  if (sb === eb) {
    if (isCard(sb)) { removeCard(sb); return null; }
    const { meta, runs } = blockRuns(sb);
    const ne = commit(sb, meta, mergeText(sliceRuns(runs, 0, s).concat(sliceRuns(runs, e, Infinity))));
    return { block: ne, k: s };
  }
  const all = blocks();
  const i0 = all.indexOf(sb), i1 = all.indexOf(eb);
  let left = isEdit(sb) ? blockRuns(sb) : { meta: { k: "p", lvl: 2, qv: "", al: "" }, runs: [] };
  const lr = isEdit(sb) ? sliceRuns(left.runs, 0, s) : [];
  const rr = isEdit(eb) ? sliceRuns(blockRuns(eb).runs, e, Infinity) : [];
  const gap = sb.dataset.gap;
  mute(() => { for (let i = i0 + 1; i <= i1; i++) all[i].remove(); });
  let ne;
  if (isCard(sb)) {
    ne = newEdit(left.meta, rr, gap);
    mute(() => sb.replaceWith(ne));
  } else ne = commit(sb, left.meta, mergeText(lr.concat(rr)), gap);
  afterStructure();
  return { block: ne, k: lr.length ? runsLen(lr) : 0 };
}

function splitBlock(el, k, shift) {
  const { meta, runs } = blockRuns(el);
  const total = runsLen(runs);
  const P = { k: "p", lvl: 2, qv: "", al: meta.k === "p" ? meta.al : "" };
  if (shift && meta.k !== "h" && meta.k !== "cap") {
    const ne = commit(el, meta, insertRuns(runs, k, [ { t: "br" } ]));
    setCaret(ne, k + 1);
    return;
  }
  if (meta.k === "q" || meta.k === "ul" || meta.k === "ol") {
    const lines = splitLines(runs);
    // 커서가 있는 줄
    let n = 0, li = 0;
    for (; li < lines.length; li++) { const L = runsLen(lines[li]); if (k <= n + L) break; n += L + 1; }
    const cur = lines[li] || [];
    if (lineEmpty(cur) && li === lines.length - 1 && lines.length > 0) {
      // 마지막 빈 줄에서 엔터 → 블록 밖으로
      const rest = lines.slice(0, -1);
      const nb = newEdit(P, [], 2);
      if (!rest.length) {
        mute(() => el.replaceWith(nb));
      } else {
        const ne = commit(el, meta, rest.flatMap((l, i) => i ? [ { t: "br" }, ...l ] : l));
        mute(() => ne.after(nb));
      }
      afterStructure();
      setCaret(nb, 0);
      return;
    }
    const ne = commit(el, meta, insertRuns(runs, k, [ { t: "br" } ]));
    setCaret(ne, k + 1);
    return;
  }
  // p / h / cap: 쪼개기
  const left = sliceRuns(runs, 0, k), right = sliceRuns(runs, k, Infinity);
  const lm = meta.k === "h" || meta.k === "cap" ? (left.length ? meta : P) : meta;
  const ne = commit(el, lm, left);
  const nb = newEdit(P, right, 2);
  mute(() => ne.after(nb));
  afterStructure();
  setCaret(nb, 0);
  void total;
}

function mergeBack(el) {
  // 블록 맨 앞에서 백스페이스
  const { meta, runs } = blockRuns(el);
  const pv = el.previousElementSibling;
  if (meta.k !== "p") {
    // 다른 종류의 블록 → 먼저 평문으로
    if (meta.k === "ul" || meta.k === "ol" || meta.k === "q") {
      const lines = splitLines(runs);
      const first = lines[0] || [], rest = lines.slice(1);
      const P = { k: "p", lvl: 2, qv: "", al: "" };
      const np = newEdit(P, first, el.dataset.gap);
      if (rest.length) {
        const ne = commit(el, meta, rest.flatMap((l, i) => i ? [ { t: "br" }, ...l ] : l), 2);
        mute(() => ne.before(np));
      } else mute(() => el.replaceWith(np));
      afterStructure();
      setCaret(np, 0);
      return;
    }
    const np = commit(el, { k: "p", lvl: 2, qv: "", al: "" }, runs);
    setCaret(np, 0);
    return;
  }
  if (!pv) return;
  if (isCard(pv)) { selectCard(pv); return; }
  const prev = blockRuns(pv);
  const empty = !runs.length;
  const pEmpty = !prev.runs.length;
  if (pEmpty) {
    mute(() => pv.remove());
    afterStructure();
    setCaret(el, 0);
    return;
  }
  if (empty) {
    mute(() => el.remove());
    afterStructure();
    setCaret(pv, runsLen(prev.runs));
    return;
  }
  const k = runsLen(prev.runs);
  const ne = commit(pv, prev.meta, mergeText(prev.runs.concat(runs)));
  mute(() => el.remove());
  afterStructure();
  setCaret(ne, k);
}

function mergeForward(el) {
  const nx = el.nextElementSibling;
  if (!nx) return;
  if (isCard(nx)) { selectCard(nx); return; }
  const cur = blockRuns(el), next = blockRuns(nx);
  if (!next.runs.length) { mute(() => nx.remove()); afterStructure(); setCaret(el, runsLen(cur.runs)); return; }
  if (!cur.runs.length) { mute(() => el.remove()); afterStructure(); setCaret(nx, 0); return; }
  const k = runsLen(cur.runs);
  const ne = commit(el, cur.meta, mergeText(cur.runs.concat(next.runs)));
  mute(() => nx.remove());
  afterStructure();
  setCaret(ne, k);
}

function insertTextAt(block, k, text) {
  const { meta, runs } = blockRuns(block);
  const f = fmtAt(runs, k);
  const ins = [];
  text.split("\n").forEach((seg, i) => {
    if (i) ins.push({ t: "br" });
    if (seg) ins.push({ t: "text", s: seg, f });
  });
  const ne = commit(block, meta, insertRuns(runs, k, ins));
  setCaret(ne, k + runsLen(ins));
  return ne;
}

// 커서 자리에 블록들 끼워 넣기 (카드·문단 섞여도 됨)
function insertBlocksAt(items) {
  let sel = getSel();
  let target, k;
  if (!sel) {
    target = blocks().filter(isEdit).pop();
    k = target ? runsLen(blockRuns(target).runs) : 0;
  } else {
    if (!sel.collapsed) { const r = deleteRange(sel); if (r) { target = r.block; k = r.k; } }
    if (!target) { target = sel.sb; k = sel.s; }
  }
  if (!target) { S.root.appendChild(makeEdit("", 0, true)); target = S.root.lastElementChild; k = 0; }
  if (isCard(target)) {
    // 카드 뒤에
    const els = items.map(b => b.card ? makeCard(b.raw, b.gap || 2, b.sub) : makeEdit(b.raw, b.gap || 2, false));
    mute(() => target.after(...els));
    afterStructure();
    const last = els[els.length - 1];
    if (isEdit(last)) setCaret(last, runsLen(blockRuns(last).runs)); else { const g = last.nextElementSibling; if (g) setCaret(g, 0); }
    return els;
  }
  const { meta, runs } = blockRuns(target);
  const left = sliceRuns(runs, 0, k), right = sliceRuns(runs, k, Infinity);
  const P = { k: "p", lvl: 2, qv: "", al: "" };
  const els = items.map(b => b.card ? makeCard(b.raw, b.gap || 2, b.sub) : makeEdit(b.raw, b.gap || 2, false));
  if (!els.length) return els;
  if (!left.length && !right.length && meta.k === "p" && !meta.al) {
    // 빈 문단 자리에 통째로
    mute(() => target.replaceWith(...els));
    els[0].dataset.gap = target.dataset.gap;
  } else if (!right.length) {
    const ne = commit(target, meta, left);
    mute(() => ne.after(...els));
  } else if (!left.length) {
    mute(() => target.before(...els));
    els[0].dataset.gap = target.dataset.gap;
    target.dataset.gap = "2";
  } else {
    const ne = commit(target, meta, left);
    const nb = newEdit(meta.k === "p" ? meta : P, right, 2);
    mute(() => ne.after(...els, nb));
  }
  afterStructure();
  const last = els[els.length - 1];
  if (isEdit(last)) setCaret(last, runsLen(blockRuns(last).runs)); else { const g = last.nextElementSibling; if (g && isEdit(g)) setCaret(g, 0); else selectCard(last); }
  return els;
}

// ───────────────────────── 툴바 명령 ─────────────────────────
function eachSelBlock(sel, fn) {
  // 선택이 걸친 편집 블록마다 fn(el, s, e) — 새 요소 배열을 돌려준다
  const all = blocks();
  const i0 = all.indexOf(sel.sb), i1 = all.indexOf(sel.eb);
  const outs = [];
  for (let i = i0; i <= i1; i++) {
    const el = all[i];
    if (!isEdit(el)) continue;
    const L = runsLen(blockRuns(el).runs);
    const s = i === i0 ? sel.s : 0, e = i === i1 ? sel.e : L;
    outs.push(fn(el, s, e, i === i0, i === i1));
  }
  return outs;
}

function restoreSel(sel, outs) {
  if (!outs.length) return;
  const a = outs[0], b = outs[outs.length - 1];
  const rg = document.createRange();
  const p1 = offsetToPos(a.el, a.s), p2 = offsetToPos(b.el, b.e);
  try {
    rg.setStart(p1.node, p1.off);
    rg.setEnd(p2.node, p2.off);
    const dsel = document.getSelection();
    dsel.removeAllRanges();
    dsel.addRange(rg);
    S.savedRange = rg.cloneRange();
  } catch (e) {}
}

// 글자 서식: fn(f, on) → f. on = 범위 전체가 이미 그 서식이면 true
function inlineCmd(test, apply) {
  const sel = getSel();
  if (!sel) { D.msg("글자를 먼저 드래그로 골라 주세요"); return; }
  if (sel.collapsed) {
    if (!isEdit(sel.sb)) return;
    const { meta, runs } = blockRuns(sel.sb);
    const f = fmtAt(runs, sel.s);
    const on = test(f);
    const nf = apply(f, on);
    const ne = commit(sel.sb, meta, insertRuns(runs, sel.s, [ { t: "text", s: ZW, f: nf } ]));
    setCaret(ne, sel.s + 1);
    S.root.focus({ preventScroll: true });
    pushHist();
    sync(true);
    return;
  }
  // 범위 전체가 이미 켜져 있는지
  let allOn = true, any = false;
  eachSelBlock(sel, (el, s, e) => {
    const r = blockRuns(el).runs;
    if (rangeAll(r, s, e, () => true)) { any = true; if (!rangeAll(r, s, e, test)) allOn = false; }
    return null;
  });
  if (!any) allOn = false;
  const outs = eachSelBlock(sel, (el, s, e) => {
    const { meta, runs } = blockRuns(el);
    const ne = commit(el, meta, mapRange(runs, s, e, f => apply(f, allOn)));
    return { el: ne, s, e };
  });
  restoreSel(sel, outs);
  pushHist();
  sync(true);
}

const toggleKey = key => inlineCmd(f => !!f[key], (f, on) => ({ ...f, [key]: !on }));

function setVal(key, val) {
  inlineCmd(f => f[key] === val, (f, on) => ({ ...f, [key]: val == null ? null : on ? null : val }));
}

function blockCmd(fn) {
  // fn(meta) → 새 meta (선택이 걸친 편집 블록마다)
  const sel = getSel();
  if (!sel) { D.msg("문단을 먼저 눌러 주세요"); return; }
  const outs = eachSelBlock(sel, (el, s, e) => {
    const { meta, runs } = blockRuns(el);
    const nm = fn({ ...meta });
    if (nm.k === "h" || nm.k === "cap") {
      // 제목·캡션은 한 줄 — 줄 나눔은 공백으로
      const r2 = runs.map(r => r.t === "br" ? { t: "text", s: " ", f: F0() } : r);
      const ne = commit(el, nm, mergeText(r2));
      return { el: ne, s: Math.min(s, runsLen(r2)), e: Math.min(e, runsLen(r2)) };
    }
    const ne = commit(el, nm, runs);
    return { el: ne, s, e };
  });
  restoreSel(sel, outs);
  S.root.focus({ preventScroll: true });
  pushHist();
  sync(true);
}

function selRawInline() {
  // 선택한 글자를 인라인 원문으로 (접기·사이드노트에 넣을 때)
  const sel = getSel();
  if (!sel || sel.collapsed) return "";
  const parts = eachSelBlock(sel, (el, s, e) => inlineRaw(sliceRuns(blockRuns(el).runs, s, e).filter(r => r.t !== "br")));
  return parts.filter(Boolean).join("\n");
}

function cmd(name, arg) {
  if (!S.active) return;
  if (S.selCard && !isEdit(S.selCard)) clearCardSel();
  const P = m => ({ ...m, k: "p" });
  switch (name) {
    case "b": case "i": case "u": case "s": toggleKey(name); return;
    case "h": setVal("hl", "theme"); return;
    case "hl": setVal("hl", arg || "theme"); return;
    case "hlclear": inlineCmd(() => false, f => ({ ...f, hl: null })); return;
    case "co": setVal("co", arg); return;
    case "coclear": inlineCmd(() => false, f => ({ ...f, co: null })); return;
    case "size": {
      const n = +arg;
      if (!n) { inlineCmd(() => false, f => ({ ...f, sz: null })); return; }
      setVal("sz", Math.min(72, Math.max(8, n)));
      return;
    }
    case "link": {
      const sel = getSel();
      if (!sel) { D.msg("링크를 걸 글자를 먼저 드래그로 골라 주세요"); return; }
      const cur = sel.collapsed ? null : (() => { const r = blockRuns(sel.sb).runs; const f = fmtAt(r, sel.s + 1); return f.a; })();
      const url = prompt("링크 주소", cur || "https://");
      if (url == null) return;
      const u = cleanUrl(url.trim());
      if (sel.collapsed) {
        if (!/^https?:\/\//.test(u)) { D.msg("주소는 https:// 로 시작해야 해요"); return; }
        if (!isEdit(sel.sb)) return;
        const { meta, runs } = blockRuns(sel.sb);
        const ins = [ { t: "text", s: u.replace(/^https?:\/\//, ""), f: { ...F0(), a: u } } ];
        const ne = commit(sel.sb, meta, insertRuns(runs, sel.s, ins));
        setCaret(ne, sel.s + runsLen(ins));
        pushHist(); sync(true);
        return;
      }
      if (!u) { inlineCmd(() => false, f => ({ ...f, a: null })); return; }
      if (!/^https?:\/\//.test(u)) { D.msg("주소는 https:// 로 시작해야 해요"); return; }
      inlineCmd(() => false, f => ({ ...f, a: u }));
      return;
    }
    case "sn": {
      const sel = getSel();
      if (!sel || !isEdit(sel.sb)) return;
      let raw = selRawInline();
      if (!raw) { raw = prompt("사이드노트 내용", "") || ""; if (!raw.trim()) return; }
      let k = sel.s, target = sel.sb;
      if (!sel.collapsed) { const r = deleteRange(sel); if (!r) return; target = r.block; k = r.k; }
      const { meta, runs } = blockRuns(target);
      const ne = commit(target, meta, insertRuns(runs, k, [ { t: "sn", raw: raw.replace(/\n/g, " ").slice(0, 200) } ]));
      setCaret(ne, k + 1);
      pushHist(); sync(true);
      return;
    }
    case "quote": blockCmd(m => m.k === "q" && m.qv === "" ? P(m) : { ...m, k: "q", qv: "" }); return;
    case "qbig": blockCmd(m => m.k === "q" && m.qv === '"' ? P(m) : { ...m, k: "q", qv: '"' }); return;
    case "qlet": blockCmd(m => m.k === "q" && m.qv === "~" ? P(m) : { ...m, k: "q", qv: "~" }); return;
    case "cap": blockCmd(m => m.k === "cap" ? P(m) : { ...m, k: "cap" }); return;
    case "h1": case "h2": case "h3": {
      const lvl = +name[1];
      blockCmd(m => m.k === "h" && m.lvl === lvl ? P(m) : { ...m, k: "h", lvl });
      return;
    }
    case "ol": case "ul": blockCmd(m => m.k === name ? P(m) : { ...m, k: name }); return;
    case "al": case "ac": case "ar": case "aj": case "ai": case "ad": {
      const al = name === "al" ? "" : name[1];
      blockCmd(m => m.k === "p" || m.k === "cap" ? { ...m, k: "p", al: m.al === al ? "" : al } : m);
      return;
    }
    case "hr": insertBlocksAt([ { card: true, sub: "hr", raw: String(arg || "---"), gap: 2 } ]); pushHist(); sync(true); return;
    case "yt": {
      // ▶ 유튜브 — 주소 한 줄을 카드로 (크기 말은 주소 뒤에)
      const line = (arg != null ? String(arg) : prompt("유튜브 주소 — 뒤에 「중간」 「작게」 「세로」를 붙이면 크기", "") || "").trim();
      if (!line) return;
      insertBlocksAt([ { card: true, sub: "yt", raw: line, gap: 2 } ]); pushHist(); sync(true); return;
    }
    case "table": insertBlocksAt([ { card: true, sub: "table", raw: String(arg || ""), gap: 2 } ]); pushHist(); sync(true); return;
    case "slide": insertBlocksAt([ { card: true, sub: "slide", raw: String(arg || "[슬라이드]"), gap: 2 } ]); pushHist(); sync(true); return;
    case "exca": case "excb": case "excc": case "excd": {
      if (D.excForm) {   // 1118: 칸으로 적는 창. 창이 뜨는 동안 고른 범위는 savedRange 로 남아 있다
        D.excForm({ k: name.slice(3), text: selRawInline() || "" }).then(raw => {
          if (!raw) return;
          insertBlocksAt([ { card: true, sub: "exc", raw, gap: 2 } ]);   // 고른 범위는 insertBlocksAt 이 지우면서 그 자리를 기억함(먼저 따로 지우면 카드가 문단 맨 앞으로 감)
          pushHist(); sync(true);
        });
        return;
      }
      const inner = selRawInline() || "발췌할 문장";
      const sel = getSel();
      if (sel && !sel.collapsed) deleteRange(sel);
      const els = insertBlocksAt([ { card: true, sub: "exc", raw: "[발췌" + name.slice(3).toUpperCase() + ":제목 · 작가 · 쪽]\n" + inner + "\n[/발췌]", gap: 2 } ]);
      pushHist(); sync(true);
      const c = (els || []).find(isCard);
      if (c) cardEditOpen(c);
      return;
    }
    case "fold": {
      const inner = selRawInline() || "접어둘 내용";
      const sel = getSel();
      if (sel && !sel.collapsed) deleteRange(sel);
      const els = insertBlocksAt([ { card: true, sub: "fold", raw: "[접기:제목]\n" + inner + "\n[/접기]", gap: 2 } ]);
      pushHist(); sync(true);
      const c = (els || []).find(isCard);
      if (c) cardEditOpen(c);
      return;
    }
    case "hb": {
      const els = insertBlocksAt([ { card: true, sub: "html", raw: "[html]\n<div>여기에 코드를 쓰세요</div>\n[/html]", gap: 2 } ]);
      pushHist(); sync(true);
      const c = (els || []).find(isCard);
      if (c) cardEditOpen(c);
      return;
    }
    case "fn": { // 각주 — 커서 자리에 [^n], 글 끝에 「[^n]: 설명」 블록
      const sel = getSel();
      if (!sel || !isEdit(sel.sb)) return;
      const txt = String(arg || "").trim();
      if (!txt) return;
      const all = blocks().filter(isEdit).map(b => blockRuns(b).runs.map(r => r.t === "text" ? r.s : r.raw || "").join("")).join("\n");
      let n = 0; all.replace(/\[\^(\d+)\]/g, (m, d) => { n = Math.max(n, +d); }); n += 1;
      let target = sel.sb, k = sel.s;
      if (!sel.collapsed) { const r = deleteRange(sel); if (r) { target = r.block; k = r.k; } }
      insertTextAt(target, k, "[^" + n + "]");
      const last = blocks().pop();
      const el = makeEdit("[^" + n + "]: " + txt.replace(/\n/g, " ").slice(0, 500), 2, false);
      mute(() => (last ? last.after(el) : S.root.appendChild(el)));
      afterStructure();
      pushHist(); sync(true);
      return;
    }
    case "raw": { // 임의 원문 블록(대화 등)
      const els = insertBlocksAt(parseDoc(String(arg || "")).filter(b => b.card || b.raw !== ""));
      pushHist(); sync(true);
      if (arg && /^\[톡/.test(String(arg))) { const c = (els || []).find(isCard); if (c) cardEditOpen(c); }
      return;
    }
    case "img": insertImg(+arg); return;
    case "snip": { const t = String(arg || ""); if (!t) return; pasteText(t, ""); return; }   // ✂ 문구 — 고른 글자 자리에
    case "find": if (F.open) findClose(); else findOpen(); return;
    case "mn": {
      // ✎ 본문 메모 — 고른 글을 [메모:글|내용] 칩으로. 안 골랐으면 글도 물어봄
      const sel = getSel();
      if (!sel || !isEdit(sel.sb)) return;
      let txt = selRawInline().replace(/\n/g, " ").replace(/[|\]]/g, " ").trim();
      if (!txt) { txt = (prompt("메모를 붙일 글", "") || "").replace(/[|\]\n]/g, " ").trim(); if (!txt) return; }
      const memo = (arg != null ? String(arg) : prompt("메모 내용", "") || "").replace(/[\]\n]/g, " ").trim();
      if (!memo) return;
      let k = sel.s, target = sel.sb;
      if (!sel.collapsed) { const r = deleteRange(sel); if (!r) return; target = r.block; k = r.k; }
      const { meta, runs } = blockRuns(target);
      const ne = commit(target, meta, insertRuns(runs, k, [ { t: "tok", raw: "[메모:" + txt.slice(0, 200) + "|" + memo.slice(0, 500) + "]" } ]));
      setCaret(ne, k + 1);
      pushHist(); sync(true);
      return;
    }
  }
}

function insertImg(n) {
  if (!S.active) return;
  const sel = getSel();
  let target = sel ? sel.sb : null, k = sel ? sel.s : 0;
  if (sel && !sel.collapsed) { const r = deleteRange(sel); if (r) { target = r.block; k = r.k; } }
  if (!target || !isEdit(target)) {
    insertBlocksAt([ { card: false, raw: "[사진" + n + "]", gap: 2 } ]);
    pushHist(); sync(true);
    return;
  }
  const { meta, runs } = blockRuns(target);
  const lines = splitLines(runs);
  // 줄 가운데면 앞뒤로 줄 나눔 — 본문 칸과 같은 모양(\n[사진N]\n)
  let n0 = 0, atStart = true, atEnd = true;
  for (const l of lines) {
    const L = runsLen(l);
    if (k >= n0 && k <= n0 + L) { atStart = k === n0; atEnd = k === n0 + L; break; }
    n0 += L + 1;
  }
  const ins = [];
  if (!atStart) ins.push({ t: "br" });
  ins.push({ t: "img", n });
  if (!atEnd) ins.push({ t: "br" });
  const ne = commit(target, meta, insertRuns(runs, k, ins));
  setCaret(ne, k + ins.length);
  pushHist(); sync(true);
}

// ───────────────────────── 붙여넣기 ─────────────────────────
function htmlToItems(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const items = [];
  let cur = null;
  const open = meta => { cur = { meta, runs: [] }; items.push(cur); };
  const ensure = () => { if (!cur) open({ k: "p", lvl: 2, qv: "", al: "" }); };
  const BLOCK = /^(P|DIV|H[1-6]|LI|UL|OL|BLOCKQUOTE|TABLE|TR|SECTION|ARTICLE|HEADER|FOOTER|PRE|FIGURE|HR)$/;
  const walk = (node, f) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        const s = c.data.replace(/\s+/g, " ");
        if (s.trim() || (cur && cur.runs.length)) { ensure(); if (s) cur.runs.push({ t: "text", s, f }); }
        continue;
      }
      if (c.nodeType !== 1) continue;
      const tag = c.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "META" || tag === "LINK") continue;
      if (tag === "BR") { ensure(); cur.runs.push({ t: "br" }); continue; }
      if (tag === "IMG") continue;
      if (BLOCK.test(tag)) {
        if (tag === "UL" || tag === "OL") {
          const lis = [ ...c.children ].filter(x => x.tagName === "LI");
          open({ k: tag.toLowerCase(), lvl: 2, qv: "", al: "" });
          lis.forEach((li, i) => { if (i) cur.runs.push({ t: "br" }); walk(li, f); });
          cur = null;
          continue;
        }
        if (/^H[1-6]$/.test(tag)) open({ k: "h", lvl: Math.min(3, +tag[1]), qv: "", al: "" });
        else if (tag === "BLOCKQUOTE") open({ k: "q", lvl: 2, qv: "", al: "" });
        else if (tag === "HR") { items.push({ hr: true }); cur = null; continue; }
        else open({ k: "p", lvl: 2, qv: "", al: "" });
        const mine = cur;
        walk(c, f);
        if (cur === mine && !mine.runs.length) items.splice(items.indexOf(mine), 1);
        cur = null;
        continue;
      }
      walk(c, fmtOfEl(c, f));
    }
  };
  walk(doc.body, F0());
  return items.filter(it => it.hr || it.runs.length).map(it => {
    if (it.hr) return { card: true, sub: "hr", raw: "---", gap: 2 };
    const runs = mergeText(it.runs.map(r => r.t === "text" ? { ...r, s: r.s } : r));
    // 줄 양끝 공백 정리
    dropTrailBr(runs);
    return { card: false, raw: runsToRaw(it.meta, runs), gap: 2 };
  }).filter(b => b.card || b.raw !== "");
}

function textToItems(text) {
  text = text.replace(/\r\n?/g, "\n");
  return text.split(/\n{2,}/).map(par => {
    const runs = [];
    par.split("\n").forEach((l, i) => { if (i) runs.push({ t: "br" }); if (l) runs.push({ t: "text", s: l, f: F0() }); });
    return { card: false, raw: runsToRaw({ k: "p", lvl: 2, qv: "", al: "" }, runs), gap: 2 };
  }).filter(b => b.raw !== "");
}

function tabTable(text) {
  if (!text.includes("\t")) return null;
  const lines = text.replace(/\r/g, "").split("\n").filter((l, i, arr) => l.trim() || i < arr.length - 1);
  if (lines.length < 2 || !lines.every(l => l.includes("\t"))) return null;
  const rows = lines.map(l => l.split("\t").map(c => c.trim().replace(/\|/g, "\\|") || " "));
  const n = Math.max(...rows.map(r => r.length));
  rows.forEach(r => { while (r.length < n) r.push(" "); });
  const row = cells => "| " + cells.join(" | ") + " |";
  return [ row(rows[0]), row(Array(n).fill("---")), ...rows.slice(1).map(row) ].join("\n");
}

function onPaste(e) {
  if (e.target.closest(".ved-cta")) return;
  const cd = e.clipboardData;
  if (!cd) return;
  const files = [ ...cd.files || [] ].filter(f => f.type.startsWith("image/"));
  if (files.length) { e.preventDefault(); D.addWImgs(files); return; }
  const html = cd.getData("text/html"), text = cd.getData("text/plain") || "";
  e.preventDefault();
  if (S.composing) return;
  pasteText(text, html);
}
// 글자 끼워 넣기 — 붙여넣기와 ✂ 문구가 같이 쓴다. 고른 글자가 있으면 지우고 그 자리에, 한 문단이면 서식 유지한 채 글자처럼
function pasteText(text, html) {
  const tb = tabTable(text);
  if (tb) { insertBlocksAt([ { card: true, sub: "table", raw: tb, gap: 2 } ]); pushHist(); sync(true); return; }
  let items = html ? htmlToItems(html) : textToItems(text);
  if (!items.length) items = textToItems(text);
  if (!items.length) return;
  const sel = getSel();
  if (items.length === 1 && !items[0].card && sel && isEdit(sel.sb)) {
    // 한 문단이면 커서 자리에 글자처럼 끼워 넣기 (서식 유지)
    let target = sel.sb, k = sel.s;
    if (!sel.collapsed) { const r = deleteRange(sel); if (r) { target = r.block; k = r.k; } }
    const { meta, runs } = blockRuns(target);
    const ins = blockRuns(makeEdit(items[0].raw, 2)).runs;
    const ne = commit(target, meta, insertRuns(runs, k, ins));
    setCaret(ne, k + runsLen(ins));
  } else insertBlocksAt(items);
  pushHist();
  sync(true);
}

// ───────────────────────── 입력 이벤트 ─────────────────────────
function onBeforeInput(e) {
  if (e.target.closest && e.target.closest(".ved-cta,.ved-card")) return;
  const t = e.inputType;
  if (t === "historyUndo") { e.preventDefault(); undo(); return; }
  if (t === "historyRedo") { e.preventDefault(); redo(); return; }
  if (S.composing || t === "insertCompositionText") return;
  const sel = getSel();
  if (!sel) return;
  if (t === "insertParagraph" || t === "insertLineBreak") {
    e.preventDefault();
    let target = sel.sb, k = sel.s;
    if (!sel.collapsed) { const r = deleteRange(sel); if (!r) return; target = r.block; k = r.k; }
    if (!isEdit(target)) return;
    splitBlock(target, k, t === "insertLineBreak");
    pushHist(); sync(true);
    return;
  }
  const multi = sel.sb !== sel.eb || isCard(sel.sb);
  if (!sel.collapsed && multi) {
    // 여러 블록에 걸친 선택 — 직접 지우고 필요하면 글자 넣기
    e.preventDefault();
    const r = deleteRange(sel);
    if (r && (t === "insertText" || t === "insertFromDrop") && e.data) insertTextAt(r.block, r.k, e.data);
    else if (r) setCaret(r.block, r.k);
    pushHist(); sync(true);
    return;
  }
  if (sel.collapsed && t === "deleteContentBackward" && sel.s === 0 && isEdit(sel.sb)) {
    e.preventDefault();
    mergeBack(sel.sb);
    pushHist(); sync(true);
    return;
  }
  if (sel.collapsed && t === "deleteContentForward" && isEdit(sel.sb) && sel.s >= runsLen(blockRuns(sel.sb).runs)) {
    e.preventDefault();
    mergeForward(sel.sb);
    pushHist(); sync(true);
    return;
  }
  if (t === "insertFromDrop" || t === "insertFromPaste" || t === "insertFromYank") {
    // 끌어다 놓은 글자는 평문으로
    e.preventDefault();
    const txt = e.dataTransfer ? e.dataTransfer.getData("text/plain") : e.data || "";
    if (!txt) return;
    let target = sel.sb, k = sel.s;
    if (!sel.collapsed) { const r = deleteRange(sel); if (!r) return; target = r.block; k = r.k; }
    if (isEdit(target)) insertTextAt(target, k, txt);
    pushHist(); sync(true);
    return;
  }
  if (t === "formatBold") { e.preventDefault(); cmd("b"); return; }
  if (t === "formatItalic") { e.preventDefault(); cmd("i"); return; }
  if (t === "formatUnderline") { e.preventDefault(); cmd("u"); return; }
  // 그 밖(글자 입력·한 블록 안 지우기)은 브라우저에 맡기고, 변화는 MutationObserver가 dirty로 표시
}

function onKeydown(e) {
  if (e.target.closest && e.target.closest(".ved-cta")) return;
  if (slashKey(e)) return;
  const mod = e.metaKey || e.ctrlKey;
  if (S.selCard && (e.key === "Backspace" || e.key === "Delete") && !mod) {
    e.preventDefault();
    removeCard(S.selCard);
    return;
  }
  if (S.selCard && e.key === "Escape") { clearCardSel(); return; }
  if (e.key === "Escape") { hideImgBar(); return; }
  if (!mod || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (k === "y") { e.preventDefault(); redo(); return; }
  if (e.isComposing) return;
  if (k === "b" || k === "i" || k === "u") { e.preventDefault(); cmd(k); return; }
  if (k === "f") { e.preventDefault(); if (F.open) $("#wf-q")?.focus(); else findOpen(); return; }
  if (k === "s") { e.preventDefault(); sync(true); D.saveWDraft(); D.msg("임시저장했습니다."); return; }
  if (k === "enter") { e.preventDefault(); sync(true); $("#w-go")?.click(); return; }
}

function onInput(e) {
  if (e.target && e.target.closest && e.target.closest(".ved-cta")) return;
  // MutationObserver가 dirty 처리. 여기서는 동기화 예약과 되돌리기 기록만.
  if (S.composing) { S.pendSync = true; return; }
  sync(false);
  slashCheck();
  if (F.open) findUpd();
  clearTimeout(S.histTimer);
  S.histTimer = setTimeout(() => pushHist(true), 400);
}

function onMutations(list) {
  if (S.muted) return;
  for (const m of list) {
    let n = m.target;
    const b = blockOf(n);
    if (b && isEdit(b)) {
      b.dataset.dirty = "1";
      if (b.dataset.ghost && (b.textContent || b.querySelector("img,.ved-chip"))) delete b.dataset.ghost;
    }
    if (n === S.root) {
      // 루트 직속이 지워지거나 브라우저가 새 요소를 만들었다면 정리
      m.addedNodes.forEach(a => {
        if (a.nodeType === 3) { // 루트에 떠다니는 글자 → 문단으로 감싸기
          const p = document.createElement("p");
          p.className = "ved-b";
          p.dataset.raw = "";
          p.dataset.gap = "2";
          p.dataset.dirty = "1";
          mute(() => { a.replaceWith(p); p.appendChild(a); });
        } else if (a.nodeType === 1 && !a.classList.contains("ved-b") && !a.classList.contains("ved-card")) {
          a.classList.add("ved-b");
          a.dataset.raw = "";
          a.dataset.gap = "2";
          a.dataset.dirty = "1";
        }
      });
      if (!S.root.children.length) mute(() => S.root.appendChild(makeEdit("", 0, true)));
    }
  }
}

function onClick(e) {
  slashClose();
  const card = e.target.closest(".ved-card");
  if (card) {
    const b = e.target.closest("button[data-a]");
    if (b) {
      const a = b.dataset.a;
      if (a === "edit") {
        if (card.dataset.sub === "exc" && D.excForm && /^\s*\[발췌[A-Da-d]?(?::[^\n]*)?\]\s*\n[\s\S]*\[\/발췌\]\s*$/.test(card.dataset.raw)) {
          D.excForm(card.dataset.raw).then(raw => {
            if (!raw || raw === card.dataset.raw || !card.isConnected) return;
            card.replaceWith(makeCard(raw, +card.dataset.gap || 2, "exc"));
            afterStructure(); pushHist(); sync(true);
          });
        } else cardEditOpen(card);
      }
      else if (a === "del") removeCard(card);
      else if (a === "ok") cardEditClose(card, true);
      else if (a === "cancel") cardEditClose(card, false);
      return;
    }
    if (e.target.closest(".ved-cta,.ved-cf")) return;
    if (e.target.closest("a")) e.preventDefault();
    selectCard(card);
    return;
  }
  clearCardSel();
  const img = e.target.closest("img.ved-img");
  if (img) { showImgBar(img); return; }
  hideImgBar();
  const chip = e.target.closest(".ved-chip");
  if (chip) {
    const v = prompt("원문", chip.dataset.tok || "");
    if (v != null && v !== chip.dataset.tok) {
      chip.dataset.tok = v;
      chip.textContent = chipLabel(v);
      const b = blockOf(chip);
      if (b) b.dataset.dirty = "1";
      pushHist(); sync(true);
    }
    return;
  }
  const sn = e.target.closest(".sn");
  if (sn) {
    const t = sn.querySelector(".sn-t");
    const cur = t ? inlineRaw((() => { const o = []; collect(t, F0(), o); return o; })()) : "";
    const v = prompt("사이드노트 내용 (비우면 지움)", cur);
    if (v == null) return;
    const b = blockOf(sn);
    if (!b) return;
    const { meta, runs } = blockRuns(b);
    const k = posToOffset(b, sn.parentNode, [ ...sn.parentNode.childNodes ].indexOf(sn));
    const nr = sliceRuns(runs, 0, k).concat(v.trim() ? [ { t: "sn", raw: v.replace(/\n/g, " ").slice(0, 200) } ] : [], sliceRuns(runs, k + 1, Infinity));
    const ne = commit(b, meta, mergeText(nr));
    setCaret(ne, k + (v.trim() ? 1 : 0));
    pushHist(); sync(true);
    return;
  }
  const a = e.target.closest("a");
  if (a && isEdit(blockOf(a))) {
    e.preventDefault();
    if (e.metaKey || e.ctrlKey) { window.open(a.href, "_blank", "noopener"); return; }
    const b = blockOf(a);
    const v = prompt("링크 주소 (비우면 링크 해제)", a.getAttribute("href") || "");
    if (v == null) return;
    const { meta, runs } = blockRuns(b);
    const u = cleanUrl(v.trim());
    const old = a.getAttribute("href");
    const nr = runs.map(r => r.t === "text" && r.f.a === old ? { ...r, f: { ...r.f, a: u && /^https?:\/\//.test(u) ? u : null } } : r);
    const ne = commit(b, meta, nr);
    const sel = getSel();
    setCaret(ne, sel ? sel.s : 0);
    pushHist(); sync(true);
  }
}

// 사진 위 작은 바 (✕ 빼기)
function showImgBar(img) {
  hideImgBar();
  const bar = document.createElement("div");
  bar.className = "ved-imgbar";
  bar.contentEditable = "false";
  const n = img.dataset.ph;
  bar.innerHTML = `<span>🖼 사진${n}</span><button type="button" data-a="x">✕ 글에서 빼기</button>`;
  bar.querySelector("button").onclick = ev => {
    ev.preventDefault();
    const b = blockOf(img);
    if (!b) return;
    const { meta, runs } = blockRuns(b);
    const k = posToOffset(b, img.parentNode, [ ...img.parentNode.childNodes ].indexOf(img));
    let nr = sliceRuns(runs, 0, k).concat(sliceRuns(runs, k + 1, Infinity));
    // 사진 앞뒤의 줄 나눔 하나 정리
    if (nr[k - 1] && nr[k - 1].t === "br" && nr[k] && nr[k].t === "br") nr.splice(k, 1);
    const ne = commit(b, meta, mergeText(nr));
    hideImgBar();
    setCaret(ne, Math.min(k, runsLen(nr)));
    pushHist(); sync(true);
  };
  bar.addEventListener("mousedown", ev => ev.preventDefault());
  img.classList.add("sel");
  S.root.parentElement.appendChild(bar);
  const r = img.getBoundingClientRect(), pr = S.root.parentElement.getBoundingClientRect();
  bar.style.left = Math.max(0, r.left - pr.left) + "px";
  bar.style.top = Math.max(0, r.top - pr.top - 34 + S.root.parentElement.scrollTop) + "px";
  S.imgBar = bar;
  // 사진 자체를 선택해 두면 백스페이스로도 지워진다
  try {
    const rg = document.createRange();
    rg.selectNode(img);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(rg);
  } catch (e) {}
}

function hideImgBar() {
  if (S.imgBar) { S.imgBar.remove(); S.imgBar = null; }
  S.root.querySelectorAll("img.ved-img.sel").forEach(i => i.classList.remove("sel"));
}

// ───────────────────────── 모드 전환·동기화 ─────────────────────────
function setMode(visual, silent, keepPref) {
  const html = $("#w-html");
  if (visual && html && html.checked) {
    if (!silent) D.msg("HTML 모드에서는 보면서 쓰기를 쓸 수 없어요 — 마크다운 화면으로 엽니다.");
    visual = false;
  }
  if (visual === S.active) { updateSwitch(); return; }
  if (visual) {
    S.active = true;
    renderDoc(S.ta.value);
    S.lastSynced = S.ta.value;
    S.root.dataset.empty = S.ta.value.trim() ? "" : "1";
    S.ta.style.display = "none";
    S.root.classList.remove("hidden");
    S.hist = []; S.hi = -1;
    pushHist();
    const f = blocks().find(isEdit);
    if (f) setCaret(f, 0);
    if (!S.poll) S.poll = setInterval(pollExternal, 500);
  } else {
    hideImgBar();
    clearCardSel();
    fbarHide();
    slashClose();
    if (F.open) findClose();
    // HTML 글을 열어서(수정 · 임시저장 복구) 바깥이 본문 칸을 막 바꾼 뒤라면 그 내용이 우선 — 화면에 남은 옛 내용으로 덮어쓰지 않는다.
    //   그 밖의 경우는 평소대로 화면 내용을 본문 칸에 쓴다(방금 친 글자를 잃지 않게)
    if (!(html && html.checked && S.ta.value !== S.lastSynced)) sync(true);
    S.active = false;
    S.root.classList.add("hidden");
    S.ta.style.display = "";
    if (S.poll) { clearInterval(S.poll); S.poll = 0; }
  }
  if (!keepPref) try { localStorage.setItem("lv-wvis", visual ? "1" : "0"); } catch (e) {}
  updateSwitch();
}

function updateSwitch() {
  const html = $("#w-html");
  const vb = $("#w-vmtg");
  if (vb) {
    vb.classList.toggle("on", !S.active);
    vb.innerHTML = S.active ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/></svg><small>마크다운</small>' : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg><small>보면서 쓰기</small>';
    vb.disabled = !!(html && html.checked && !S.active);
    vb.title = vb.disabled ? "HTML 모드에서는 쓸 수 없어요" : S.active ? "마크다운 문법 화면으로 — 저장 형식은 똑같아요" : "굵게·색·제목·사진이 바로 보이는 화면으로 — 저장 형식은 마크다운 그대로";
  }
  document.body.classList.toggle("ved-on", S.active);
}

// 본문 칸이 바깥 코드(사진 삭제·정리·불러오기 등)로 바뀌었으면 화면을 다시 그린다
function pollExternal() {
  if (!S.active || S.composing || S.syncing) return;
  if (!S.root.isConnected || S.root.offsetParent === null) return;
  if (S.ta.value !== S.lastSynced) externalChange();
}

function externalChange() {
  const html = $("#w-html");
  if (html && html.checked) { setMode(false, true); return; }
  const sel = getSel();
  const bi = sel ? blocks().indexOf(sel.sb) : -1;
  renderDoc(S.ta.value);
  S.lastSynced = S.ta.value;
  const bl = blocks();
  if (bi >= 0 && bl[bi] && isEdit(bl[bi])) setCaret(bl[bi], Math.min(sel.s, runsLen(blockRuns(bl[bi]).runs)));
  pushHist();
}

// ───────────────────────── 스타일 ─────────────────────────
function cloneViewCss() {
  // 보는 화면(#pv-body)·미리보기(#w-prev) 규칙을 #ved에도 적용
  const out = [];
  const take = (rules, media) => {
    for (const r of rules) {
      if (r.type === 4 && r.cssRules) { take(r.cssRules, r.conditionText || r.media.mediaText); continue; }
      if (r.type !== 1 || !r.selectorText) continue;
      if (!/#pv-body|#w-prev|#w-live-body/.test(r.selectorText)) continue;
      const sels = r.selectorText.split(",").map(s => s.trim()).filter(s => /#pv-body|#w-prev|#w-live-body/.test(s)).map(s => s.replace(/#pv-body|#w-prev|#w-live-body/g, "#ved"));
      if (!sels.length) continue;
      const txt = sels.join(",") + "{" + r.style.cssText + "}";
      out.push(media ? "@media " + media + "{" + txt + "}" : txt);
    }
  };
  for (const sh of document.styleSheets) {
    try { if (sh.cssRules) take(sh.cssRules, ""); } catch (e) {}
  }
  const st = document.createElement("style");
  st.id = "ved-css";
  st.textContent = out.join("\n") + `
#ved .sn-t{position:static!important;left:auto!important;width:auto!important;margin:6px 0 8px!important;padding:4px 8px!important;border-left:2px solid var(--line)!important}
#ved{position:relative}`;
  document.head.appendChild(st);
}

// ───────────────────────── 검사 (콘솔용) ─────────────────────────
// lvScan(): 홈의 모든 글을 「원문 → 화면 → 원문(전부 다시 만들기)」으로 돌려 본다. 아무것도 저장하지 않는다.
function scan(posts) {
  const list = (posts || (window.st && window.st.posts) || D.posts() || []);
  const res = { total: list.length, checked: 0, skipped: 0, rawDiff: [], renderDiff: [], escapeHits: [], nestHits: [] };
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-9999px;top:0;width:600px";
  document.body.appendChild(host);
  const rxEsc = /\\[*_~=\[\]{}#>|@.)\-•\\―]/g;
  const rxNest = /\*\*\*|\*\*[^*\n]*\*[^*\n]*\*[^*\n]*\*\*|\{\{\d{1,3}:\{\{/;
  for (const p of list) {
    const raw = typeof p.raw === "string" ? p.raw : "";
    if (p.html || p.secret || !raw) { res.skipped++; continue; }
    res.checked++;
    const esc = raw.match(rxEsc);
    if (esc) res.escapeHits.push({ id: p.id, title: p.title, hits: esc.slice(0, 5) });
    if (rxNest.test(raw)) res.nestHits.push({ id: p.id, title: p.title });
    try {
      const bl = parseDoc(raw);
      host.innerHTML = "";
      bl.forEach(b => host.appendChild(b.card ? makeCard(b.raw, b.gap, b.sub) : makeEdit(b.raw, b.gap, false, b.tail)));
      const items = [ ...host.children ].map(el => {
        if (isCard(el)) return { card: true, raw: el.dataset.raw, gap: +el.dataset.gap };
        const { meta, runs } = blockRuns(el);
        return { card: false, raw: runsToRaw(meta, runs), gap: +el.dataset.gap, tail: !!el.dataset.tail };
      });
      const full = joinBlocks(items);
      if (full !== raw) {
        res.rawDiff.push({ id: p.id, title: p.title });
        const a = D.bodyHTML(raw), b = D.bodyHTML(full);
        if (a !== b) res.renderDiff.push({ id: p.id, title: p.title, before: raw.slice(0, 2000), after: full.slice(0, 2000) });
      }
    } catch (e) {
      res.renderDiff.push({ id: p.id, title: p.title, error: String(e && e.message || e) });
    }
  }
  host.remove();
  console.log(`[보면서 쓰기 검사] 글 ${res.total}개 중 ${res.checked}개 확인 (HTML·비밀글 ${res.skipped}개 건너뜀)
 · 모든 문단을 새로 만들어도 보이는 결과가 같은 글: ${res.checked - res.renderDiff.length}개
 · 결과가 달라지는 글: ${res.renderDiff.length}개  ← 0이어야 안심
 · 원문 글자만 달라지는 글(결과 같음): ${res.rawDiff.length - res.renderDiff.filter(x => !x.error).length}개
 · 역슬래시 이스케이프에 걸리는 글: ${res.escapeHits.length}개  ← 보는 화면 수정으로 모양이 바뀔 수 있는 글
 · 굵게·기울임 겹침 / 크기·색 겹침이 있는 글: ${res.nestHits.length}개  ← 수정 후 제대로 보이게 되는 글`);
  if (res.renderDiff.length) console.table(res.renderDiff.map(x => ({ id: x.id, title: x.title, error: x.error || "" })));
  if (res.escapeHits.length) console.table(res.escapeHits.map(x => ({ id: x.id, title: x.title, hits: x.hits.join(" ") })));
  return res;
}


// ═════════════════════════ 2단계 ═════════════════════════

// ───────────────────────── 떠다니는 서식 바 ─────────────────────────
let fbar = null, fbarTimer = 0;

function fbarEl() {
  if (fbar) return fbar;
  fbar = document.createElement("div");
  fbar.className = "ved-fbar hidden";
  fbar.innerHTML = `<button type="button" data-f="b" title="굵게 (⌘B)"><b>B</b></button><button type="button" data-f="i" title="기울임 (⌘I)"><i>I</i></button><button type="button" data-f="u" title="밑줄 (⌘U)"><u>U</u></button><button type="button" data-f="s" title="취소선"><s>S</s></button><i class="sep"></i><button type="button" data-f="h" title="형광 (테마 색)"><span class="hl-ic">가</span></button><button type="button" data-p="hl" title="형광 색 고르기">▾</button><button type="button" data-p="co" title="글자 색">A<span class="co-ic"></span></button><button type="button" data-p="sz" title="글자 크기">A↕</button><i class="sep"></i><button type="button" data-f="link" title="링크">🔗</button><button type="button" data-f="clear" title="서식 모두 지우기">⌫</button><div class="ved-fpop hidden"></div>`;
  fbar.addEventListener("mousedown", e => { if (!e.target.closest("input")) e.preventDefault(); });
  fbar.addEventListener("click", onFbarClick);
  document.body.appendChild(fbar);
  return fbar;
}

function fbarHide() {
  if (fbar) { fbar.classList.add("hidden"); fbar.querySelector(".ved-fpop").classList.add("hidden"); }
}

function scheduleFbar() {
  clearTimeout(fbarTimer);
  fbarTimer = setTimeout(updateFbar, 120);
}

function updateFbar() {
  if (!S.active || F.open || S.composing) { fbarHide(); return; }
  const dsel = document.getSelection();
  if (!dsel || !dsel.rangeCount || dsel.isCollapsed) { fbarHide(); return; }
  const rg = dsel.getRangeAt(0);
  if (!S.root.contains(rg.commonAncestorContainer) || (rg.commonAncestorContainer.nodeType === 1 ? rg.commonAncestorContainer : rg.commonAncestorContainer.parentElement).closest(".ved-card")) { fbarHide(); return; }
  if (!dsel.toString().trim()) { fbarHide(); return; }
  const sel = getSel();
  if (!sel) { fbarHide(); return; }
  const bar = fbarEl();
  // 현재 서식 표시
  const state = { b: true, i: true, u: true, s: true, h: true };
  let any = false;
  eachSelBlock(sel, (el, s0, e0) => {
    const r = blockRuns(el).runs;
    if (!rangeAll(r, s0, e0, () => true)) return null;
    any = true;
    for (const k of [ "b", "i", "u", "s" ]) if (!rangeAll(r, s0, e0, f => !!f[k])) state[k] = false;
    if (!rangeAll(r, s0, e0, f => !!f.hl)) state.h = false;
    return null;
  });
  bar.querySelectorAll("[data-f]").forEach(b => b.classList.toggle("on", any && !!state[b.dataset.f]));
  bar.classList.remove("hidden");
  const rect = rg.getBoundingClientRect();
  const bw = bar.offsetWidth, bh = bar.offsetHeight;
  let top = rect.top - bh - 8;
  if (top < 6) top = rect.bottom + 8;
  let left = rect.left + rect.width / 2 - bw / 2;
  left = Math.max(6, Math.min(window.innerWidth - bw - 6, left));
  bar.style.top = top + "px";
  bar.style.left = left + "px";
}

function fbarPop(kind) {
  const pop = fbarEl().querySelector(".ved-fpop");
  if (pop.dataset.kind === kind && !pop.classList.contains("hidden")) { pop.classList.add("hidden"); return; }
  pop.dataset.kind = kind;
  const sw = D.swatches || {};
  if (kind === "hl") {
    const list = sw.hl || [ "theme", "#fff1a8", "#ffd1dc", "#a9e6ff", "#c8f5d2", "#e4d4ff", "#ffd9b3" ];
    pop.innerHTML = list.map(c => c === "theme" ? `<i class="th" data-hl="theme" title="테마 형광색"></i>` : `<i style="background:${c}" data-hl="${c}" title="${c}"></i>`).join("") + `<button type="button" data-hl="">형광 지우기</button>`;
  } else if (kind === "co") {
    const rec = (D.recent ? D.recent("lv-co-recent") : []).slice(0, 5);
    const list = [ ...new Set(rec.concat(sw.co || [ "#e691a9", "#f6dc8e", "#a9e6ff", "#b8f0c8", "#d9b8ff", "#ffb07c", "#ff6b7a", "#7fb4ff", "#ffffff", "#9aa0ab", "#5a5f6b", "#000000" ])) ];
    pop.innerHTML = list.map(c => `<i style="background:${c}" data-co="${c}" title="${c}"></i>`).join("") + `<input data-cohex placeholder="#색코드" maxlength="7" spellcheck="false"><button type="button" data-coapply>적용</button><button type="button" data-co="">색 지우기</button>`;
  } else {
    pop.innerHTML = [ 12, 14, 16, 18, 20, 24, 28, 34 ].map(n => `<button type="button" data-sz="${n}">${n}</button>`).join("") + `<button type="button" data-sz="0">크기 지우기</button>`;
  }
  pop.classList.remove("hidden");
  updateFbar();
}

function onFbarClick(e) {
  const b = e.target.closest("[data-f],[data-p],[data-hl],[data-co],[data-sz],[data-coapply]");
  if (!b) return;
  e.preventDefault();
  const pop = fbarEl().querySelector(".ved-fpop");
  if (b.dataset.p) { fbarPop(b.dataset.p); return; }
  if (b.dataset.f) {
    const f = b.dataset.f;
    if (f === "h") cmd("hl", "theme");
    else if (f === "link") cmd("link");
    else if (f === "clear") inlineCmd(() => false, () => F0());
    else cmd(f);
    return;
  }
  if ("hl" in b.dataset) { cmd(b.dataset.hl ? "hl" : "hlclear", b.dataset.hl); pop.classList.add("hidden"); return; }
  if ("sz" in b.dataset) { cmd("size", b.dataset.sz); pop.classList.add("hidden"); return; }
  let c = "co" in b.dataset ? b.dataset.co : (pop.querySelector("[data-cohex]")?.value || "").trim();
  if (b.dataset.coapply !== undefined || "co" in b.dataset) {
    if (c === "") { cmd("coclear"); pop.classList.add("hidden"); return; }
    if (!/^#(?:[0-9a-fA-F]{3}){1,2}$/.test(c)) { D.msg("색 코드는 #과 6자리로 넣어 주세요 (예: #a9e6ff)"); return; }
    c = c.toLowerCase();
    cmd("co", c);
    if (D.remember) D.remember("lv-co-recent", c);
    pop.classList.add("hidden");
  }
}

// ───────────────────────── 「/」 넣기 메뉴 ─────────────────────────
const SLASH_ITEMS = [
  { k: "img", t: "🖼 사진", d: "파일 고르기", kw: "사진 이미지 그림 img photo picture" },
  { k: "h1", t: "H1 큰 제목", kw: "제목 heading h1 큰" },
  { k: "h2", t: "H2 중간 제목", kw: "제목 heading h2 중간" },
  { k: "h3", t: "H3 작은 제목", kw: "제목 heading h3 작은" },
  { k: "quote", t: "❝ 인용", kw: "인용 quote" },
  { k: "qbig", t: "“ 큰 따옴표 인용", kw: "인용 따옴표 quote" },
  { k: "qlet", t: "✉ 편지지 인용", kw: "편지 인용 letter" },
  { k: "ul", t: "• 점 목록", kw: "목록 리스트 list 점" },
  { k: "ol", t: "1. 번호 목록", kw: "목록 번호 숫자 list" },
  { k: "ck", t: "💬 대화", kw: "대화 톡 말풍선 chat" },
  { k: "fold", t: "▸ 접기", kw: "접기 펼치기 fold spoiler" },
  { k: "excd", t: "❞ 발췌 — 왼쪽 선", kw: "발췌 인용 책 문장 excerpt quote" },
  { k: "exca", t: "❞ 발췌 — 책 페이지", kw: "발췌 책 페이지 전자책 excerpt" },
  { k: "excb", t: "❞ 발췌 — 형광펜", kw: "발췌 형광펜 하이라이트 excerpt highlight" },
  { k: "excc", t: "❞ 발췌 — 여백", kw: "발췌 가운데 여백 excerpt" },
  { k: "hr", t: "― 구분선", kw: "구분선 선 hr line" },
  { k: "table", t: "▦ 표 (2×2)", kw: "표 테이블 table" },
  { k: "cap", t: "~ 사진 캡션", kw: "캡션 설명 caption" },
  { k: "sn", t: "* 사이드노트", kw: "사이드노트 각주 주석 note" },
  { k: "mn", t: "✎ 메모", kw: "메모 메모지 코멘트 memo comment" },
  { k: "yt", t: "▶ 유튜브", d: "주소 한 줄", kw: "유튜브 영상 동영상 쇼츠 youtube video shorts" },
  { k: "snip", t: "✂ 문구", d: "저장해 둔 문구", kw: "문구 자주 매크로 저장 snippet macro" },
  { k: "slide", t: "⇆ 슬라이드", d: "사진 2장 이상", kw: "슬라이드 사진 slide" },
  { k: "hb", t: "</> HTML 블록", kw: "html 코드 code" }
];
const slash = { el: null, open: false, q: "", idx: 0, items: [], block: null, at: 0 };

function slashEl() {
  if (slash.el) return slash.el;
  const el = document.createElement("div");
  el.className = "ved-slash hidden";
  el.addEventListener("mousedown", e => e.preventDefault());
  el.addEventListener("click", e => {
    const it = e.target.closest(".it");
    if (it) slashPick(+it.dataset.i);
  });
  document.body.appendChild(el);
  slash.el = el;
  return el;
}

function slashClose() {
  slash.open = false;
  if (slash.el) slash.el.classList.add("hidden");
}

// 입력 뒤 호출 — 커서 줄이 "/검색어" 뿐이면 메뉴를 연다
function slashCheck() {
  const sel = getSel();
  if (!sel || !sel.collapsed || !isEdit(sel.sb)) { slashClose(); return; }
  const { meta, runs } = blockRuns(sel.sb);
  if (meta.k !== "p") { slashClose(); return; }
  const lines = splitLines(runs);
  let n0 = 0, line = null;
  for (const l of lines) {
    const L = runsLen(l);
    if (sel.s >= n0 && sel.s <= n0 + L) { line = l; break; }
    n0 += L + 1;
  }
  if (!line) { slashClose(); return; }
  const before = sliceRuns(line, 0, sel.s - n0);
  if (before.some(r => r.t !== "text")) { slashClose(); return; }
  const txt = before.map(r => r.s).join("");
  const m = /^\/([^\/\s]{0,12})$/.exec(txt);
  if (!m) { slashClose(); return; }
  slash.q = m[1];
  slash.block = sel.sb;
  slash.at = sel.s;
  const q = slash.q.toLowerCase();
  slash.items = SLASH_ITEMS.filter(it => !q || it.t.toLowerCase().includes(q) || it.kw.includes(q)).filter(it => it.k !== "slide" || imgsNow().length >= 2);
  slash.idx = 0;
  slashRender();
}

function slashRender() {
  const el = slashEl();
  el.innerHTML = slash.items.length ? slash.items.map((it, i) => `<div class="it${i === slash.idx ? " on" : ""}" data-i="${i}">${it.t}${it.d ? `<small>${it.d}</small>` : ""}</div>`).join("") : `<div class="none">맞는 항목이 없어요 — Esc로 닫기</div>`;
  el.classList.remove("hidden");
  slash.open = true;
  // 커서 자리에
  let rect = null;
  try {
    const dsel = document.getSelection();
    if (dsel && dsel.rangeCount) rect = dsel.getRangeAt(0).getBoundingClientRect();
  } catch (e) {}
  if (!rect || !rect.height && !rect.width) rect = slash.block.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight;
  let top = rect.bottom + 6;
  if (top + h > window.innerHeight - 6) top = Math.max(6, rect.top - h - 6);
  const left = Math.max(6, Math.min(window.innerWidth - w - 6, rect.left));
  el.style.top = top + "px";
  el.style.left = left + "px";
  const on = el.querySelector(".it.on");
  if (on) on.scrollIntoView({ block: "nearest" });
}

function slashPick(i) {
  const it = slash.items[i];
  slashClose();
  if (!it || !slash.block || !slash.block.isConnected) return;
  // "/검색어" 지우기
  const { meta, runs } = blockRuns(slash.block);
  const from = slash.at - slash.q.length - 1;
  const ne = commit(slash.block, meta, mergeText(sliceRuns(runs, 0, from).concat(sliceRuns(runs, slash.at, Infinity))));
  setCaret(ne, from);
  S.root.focus({ preventScroll: true });
  switch (it.k) {
    case "img": sync(true); (D.pickImage || (() => $("#w-img")?.click()))(); return;
    case "ck": sync(true); if (D.openChat) D.openChat(); else cmd("raw", "[톡:A/B]\n이름: 대사\n[/톡]"); return;
    case "table": cmd("table", "| 제목1 | 제목2 |\n| --- | --- |\n|    |    |\n|    |    |"); return;
    case "slide": cmd("slide", `[슬라이드 1-${imgsNow().length}]`); return;
    case "mn": cmd("mn"); return;
    case "snip": sync(true); if (D.openSnips) D.openSnips(); return;
    case "sn": {
      const v = prompt("사이드노트 내용", "");
      if (!v || !v.trim()) { pushHist(); sync(true); return; }
      const sel = getSel();
      if (!sel || !isEdit(sel.sb)) return;
      const r = blockRuns(sel.sb);
      const n2 = commit(sel.sb, r.meta, insertRuns(r.runs, sel.s, [ { t: "sn", raw: v.replace(/\n/g, " ").slice(0, 200) } ]));
      setCaret(n2, sel.s + 1);
      pushHist(); sync(true);
      return;
    }
    default: cmd(it.k);
  }
}

function slashKey(e) {
  if (!slash.open) return false;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (slash.items.length) {
      slash.idx = (slash.idx + (e.key === "ArrowDown" ? 1 : -1) + slash.items.length) % slash.items.length;
      slashRender();
    }
    return true;
  }
  if (e.key === "Enter" || e.key === "Tab") {
    if (!slash.items.length) { slashClose(); return false; }
    e.preventDefault();
    slashPick(slash.idx);
    return true;
  }
  if (e.key === "Escape") { e.preventDefault(); slashClose(); return true; }
  return false;
}

// ───────────────────────── 사진 끌어 옮기기 ─────────────────────────
const DG = { img: null, line: null, ref: null, before: false };

function dropLine() {
  if (DG.line && DG.line.isConnected) return DG.line;
  // 루트 밖(#w-split)에 둔다 — 루트 안에 두면 MutationObserver가 문단으로 오해한다
  DG.line = document.createElement("div");
  DG.line.className = "ved-dropline hidden";
  S.root.parentElement.appendChild(DG.line);
  return DG.line;
}

function dragTarget(y) {
  const bl = blocks();
  let ref = null, before = false;
  for (const b of bl) {
    const r = b.getBoundingClientRect();
    if (y < r.top + r.height / 2) { ref = b; before = true; break; }
    ref = b; before = false;
  }
  return { ref, before };
}

function onDragStart(e) {
  const img = e.target.closest && e.target.closest("img.ved-img");
  if (!img || !S.active) return;
  DG.img = img;
  img.classList.add("dragging");
  try {
    e.dataTransfer.setData("text/plain", "[사진" + img.dataset.ph + "]");
    e.dataTransfer.effectAllowed = "move";
  } catch (err) {}
  hideImgBar();
}

function onDragOver(e) {
  if (!DG.img) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  const { ref, before } = dragTarget(e.clientY);
  DG.ref = ref;
  DG.before = before;
  const ln = dropLine();
  if (!ref) { ln.classList.add("hidden"); return; }
  const r = ref.getBoundingClientRect(), pr = S.root.parentElement.getBoundingClientRect();
  ln.style.top = (before ? r.top - 4 : r.bottom + 2) - pr.top + S.root.parentElement.scrollTop + "px";
  ln.style.left = r.left - pr.left + "px";
  ln.style.width = r.width + "px";
  ln.classList.remove("hidden");
}

function removeImgRun(img) {
  // 블록에서 사진 런 하나 빼기 (앞뒤 줄 나눔 하나 정리). 블록이 비면 지운다. 돌려주는 값: 남은 블록 또는 null
  const b = blockOf(img);
  if (!b || !isEdit(b)) return null;
  const { meta, runs } = blockRuns(b);
  const k = posToOffset(b, img.parentNode, [ ...img.parentNode.childNodes ].indexOf(img));
  let nr = sliceRuns(runs, 0, k).concat(sliceRuns(runs, k + 1, Infinity));
  if (nr[k - 1] && nr[k - 1].t === "br" && nr[k] && nr[k].t === "br") nr.splice(k, 1);
  else if (k === 0 && nr[0] && nr[0].t === "br") nr.shift();
  else if (k >= nr.length && nr[nr.length - 1] && nr[nr.length - 1].t === "br") nr.pop();
  nr = mergeText(nr);
  if (!nr.length && !b.dataset.ghost) { mute(() => b.remove()); return null; }
  return commit(b, meta, nr);
}

function onDrop(e) {
  if (!DG.img) return;
  e.preventDefault();
  const img = DG.img, n = +img.dataset.ph;
  const { ref, before } = dragTarget(e.clientY);
  onDragEnd();
  if (!ref) return;
  const src = blockOf(img);
  // 같은 자리면 그만
  if (src && isEdit(src)) {
    const { runs } = blockRuns(src);
    if (runs.length === 1 && runs[0].t === "img" && (ref === src || before && ref === src.nextElementSibling || !before && ref === src.previousElementSibling)) return;
  }
  const nb = makeEdit("[사진" + n + "]", 2, false);
  mute(() => { if (before) ref.before(nb); else ref.after(nb); });
  removeImgRun(img);
  afterStructure();
  setCaret(nb, 1);
  pushHist();
  sync(true);
}

function onDragEnd() {
  if (DG.img) DG.img.classList.remove("dragging");
  DG.img = null;
  if (DG.line) DG.line.classList.add("hidden");
}

// ───────────────────────── 찾기·바꾸기 ─────────────────────────
const F = { open: false, matches: [], cur: -1 };
const FFC = "￼";

function blockText(el) {
  return blockRuns(el).runs.map(r => r.t === "text" ? r.s : FFC).join("");
}

function findRx(g) {
  const q = $("#wf-q")?.value || "";
  if (!q) return null;
  return new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), ($("#wf-cs")?.checked ? "" : "i") + (g ? "g" : ""));
}

function findAll() {
  const re = findRx(true);
  F.matches = [];
  if (!re) return F.matches;
  for (const el of blocks()) {
    if (!isEdit(el)) continue;
    const t = blockText(el);
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(t)) && F.matches.length < 5e3) {
      if (!m[0].length) { re.lastIndex++; continue; }
      F.matches.push({ el, s: m.index, e: m.index + m[0].length });
    }
  }
  return F.matches;
}

function findHighlight() {
  if (!("highlights" in CSS) || typeof Highlight === "undefined") return;
  const all = new Highlight, cur = new Highlight;
  F.matches.forEach((m, i) => {
    try {
      const a = offsetToPos(m.el, m.s), b = offsetToPos(m.el, m.e);
      const rg = new Range;
      rg.setStart(a.node, a.off);
      rg.setEnd(b.node, b.off);
      (i === F.cur ? cur : all).add(rg);
    } catch (e) {}
  });
  CSS.highlights.set("ved-find", all);
  CSS.highlights.set("ved-find-cur", cur);
}

function findClear() {
  F.matches = [];
  F.cur = -1;
  if ("highlights" in CSS) { CSS.highlights.delete("ved-find"); CSS.highlights.delete("ved-find-cur"); }
}

function findUpd() {
  findAll();
  if (F.cur >= F.matches.length) F.cur = -1;
  const cnt = $("#wf-cnt");
  if (cnt) cnt.textContent = $("#wf-q")?.value ? (F.matches.length ? (F.cur >= 0 ? F.cur + 1 : "–") + "/" + F.matches.length : "0") : "";
  findHighlight();
}

function findJump(dir) {
  findAll();
  if (!F.matches.length) { findUpd(); return; }
  if (F.cur < 0) {
    // 커서 뒤 첫 일치
    const sel = getSel();
    const bl = blocks();
    const bi = sel ? bl.indexOf(sel.sb) : -1, k = sel ? sel.s : 0;
    let i = F.matches.findIndex(m => { const mi = bl.indexOf(m.el); return mi > bi || mi === bi && m.s >= k; });
    if (i < 0) i = 0;
    F.cur = dir > 0 ? i : (i - 1 + F.matches.length) % F.matches.length;
  } else F.cur = (F.cur + dir + F.matches.length) % F.matches.length;
  const m = F.matches[F.cur];
  setCaret(m.el, m.s, m.e);
  try { m.el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {}
  findUpd();
}

function findReplaceOne() {
  const r = $("#wf-r")?.value || "";
  findAll();
  if (F.cur < 0 || !F.matches[F.cur]) { findJump(1); return; }
  const m = F.matches[F.cur];
  const { meta, runs } = blockRuns(m.el);
  const f = fmtAt(runs, m.s + 1);
  const ne = commit(m.el, meta, mergeText(sliceRuns(runs, 0, m.s).concat(r ? [ { t: "text", s: r, f } ] : [], sliceRuns(runs, m.e, Infinity))));
  setCaret(ne, m.s + r.length);
  pushHist();
  sync(true);
  F.cur = -1;
  findJump(1);
}

function findReplaceAll() {
  const re = findRx(true), r = $("#wf-r")?.value || "";
  if (!re) return;
  findAll();
  const n = F.matches.length;
  if (!n) { D.msg("찾은 곳이 없습니다."); return; }
  if (!confirm(`「${$("#wf-q").value}」 ${n}군데를 「${r}」(으)로 모두 바꿀까요?`)) return;
  const byBlock = new Map;
  F.matches.forEach(m => { if (!byBlock.has(m.el)) byBlock.set(m.el, []); byBlock.get(m.el).push(m); });
  byBlock.forEach((ms, el) => {
    let { meta, runs } = blockRuns(el);
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i];
      const f = fmtAt(runs, m.s + 1);
      runs = mergeText(sliceRuns(runs, 0, m.s).concat(r ? [ { t: "text", s: r, f } ] : [], sliceRuns(runs, m.e, Infinity)));
    }
    commit(el, meta, runs);
  });
  pushHist();
  sync(true);
  D.msg(n + "군데 바꿨습니다.");
  F.cur = -1;
  findUpd();
}

function findOpen() {
  const bar = $("#w-findbar");
  if (!bar) return;
  bar.classList.remove("hidden");
  F.open = true;
  fbarHide();
  const q = $("#wf-q");
  const dsel = document.getSelection();
  const t = dsel ? dsel.toString() : "";
  if (q && t && !t.includes("\n") && t.length < 60) q.value = t;
  q?.focus();
  q?.select();
  findUpd();
}

function findClose() {
  const bar = $("#w-findbar");
  if (bar) bar.classList.add("hidden");
  F.open = false;
  findClear();
  const cnt = $("#wf-cnt");
  if (cnt) cnt.textContent = "";
  S.root.focus({ preventScroll: true });
}

function bindFind() {
  const bar = $("#w-findbar");
  if (!bar) return;
  // 보면서 쓰기가 켜져 있으면 app.js의 본문 칸용 처리 대신 이쪽이 받는다 (capture에서 멈춤)
  const guard = fn => e => { if (!S.active) return; e.stopPropagation(); fn(e); };
  bar.addEventListener("click", guard(e => {
    const b = e.target.closest("button");
    if (!b) return;
    e.preventDefault();
    if (b.id === "wf-next") findJump(1); else if (b.id === "wf-prev") findJump(-1); else if (b.id === "wf-rep") findReplaceOne(); else if (b.id === "wf-all") findReplaceAll(); else if (b.id === "wf-x") findClose();
  }), true);
  bar.addEventListener("input", guard(e => { if (e.target.id === "wf-q") { F.cur = -1; findUpd(); } }), true);
  bar.addEventListener("change", guard(e => { if (e.target.id === "wf-cs") { F.cur = -1; findUpd(); } }), true);
  bar.addEventListener("keydown", guard(e => {
    if (e.key === "Escape") { e.preventDefault(); findClose(); return; }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (e.target.id === "wf-r") findReplaceOne(); else findJump(e.shiftKey ? -1 : 1);
  }), true);
}

// ───────────────────────── 초기화 ─────────────────────────
export function vedInit(deps) {
  D = deps;
  const ta = $("#w-body"), split = $("#w-split");
  if (!ta || !split) return null;
  const root = document.createElement("div");
  root.id = "ved";
  root.className = "post hidden";
  root.contentEditable = "true";
  root.spellcheck = false;
  root.setAttribute("data-placeholder", "본문 — 툴바로 굵게·색·제목을 넣으면 바로 보여요. 엔터는 새 문단, Shift+엔터는 줄 바꿈");
  split.insertBefore(root, ta);
  S.root = root;
  S.ta = ta;
  cloneViewCss();

  root.addEventListener("beforeinput", onBeforeInput);
  root.addEventListener("input", onInput);
  root.addEventListener("keydown", onKeydown);
  root.addEventListener("paste", onPaste);
  root.addEventListener("click", onClick);
  root.addEventListener("compositionstart", () => { S.composing = true; });
  root.addEventListener("compositionend", () => {
    S.composing = false;
    if (S.pendSync) sync(false);
    clearTimeout(S.histTimer);
    S.histTimer = setTimeout(() => pushHist(true), 400);
  });
  root.addEventListener("blur", () => { if (S.active) sync(true); });
  root.addEventListener("dragover", e => {
    if (DG.img) { onDragOver(e); return; }
    if ([ ...e.dataTransfer?.types || [] ].includes("Files")) { e.preventDefault(); root.classList.add("dropping"); }
  });
  root.addEventListener("dragleave", () => root.classList.remove("dropping"));
  root.addEventListener("drop", e => {
    root.classList.remove("dropping");
    if (DG.img) { onDrop(e); return; }
    const fs = [ ...e.dataTransfer?.files || [] ].filter(f => f.type.startsWith("image/") || f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""));
    if (fs.length) {
      e.preventDefault();
      // 떨어뜨린 자리에 커서
      try {
        const pos = document.caretPositionFromPoint ? document.caretPositionFromPoint(e.clientX, e.clientY) : null;
        const rg = pos ? (() => { const r = document.createRange(); r.setStart(pos.offsetNode, pos.offset); return r; })() : document.caretRangeFromPoint?.(e.clientX, e.clientY);
        if (rg) { const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(rg); }
      } catch (err) {}
      D.addWImgs(fs);
    }
  });
  document.addEventListener("keydown", e => {
    if (!S.active || !S.selCard || e.target.closest("input,textarea,select,[contenteditable=true]")) return;
    if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); removeCard(S.selCard); }
    else if (e.key === "Escape") clearCardSel();
  });
  document.addEventListener("selectionchange", () => {
    if (!S.active) return;
    const sel = document.getSelection();
    if (sel && sel.rangeCount && root.contains(sel.getRangeAt(0).commonAncestorContainer)) S.savedRange = sel.getRangeAt(0).cloneRange();
    scheduleFbar();
  });
  S.obs = new MutationObserver(onMutations);
  S.obs.observe(root, { childList: true, characterData: true, subtree: true });

  // 본문 칸이 바깥에서 바뀌면(정리·찾기·사진 삭제 등) 다시 그린다
  ta.addEventListener("input", () => { if (S.active && !S.syncing) externalChange(); });

  // 툴바 버튼을 눌러도 선택이 풀리지 않게
  document.querySelectorAll("#w-fmt button, #w-fmt .fmt-pop i, #w-vmode button, #w-slide, #w-img-list").forEach(b => b.addEventListener("mousedown", e => { if (S.active && !e.target.closest("input,select,textarea")) e.preventDefault(); }));

  // 전환 스위치
  const vtg = $("#w-vmtg");
  if (vtg) vtg.onclick = () => setMode(!S.active);
  $("#w-html")?.addEventListener("change", e => { if (e.target.checked && S.active) setMode(false, false, !e.isTrusted); updateSwitch(); });   // 저절로 켠 HTML(프로필)은 「보면서 쓰기」 기본값을 안 바꿈
  bindFind();
  root.addEventListener("dragstart", onDragStart);
  root.addEventListener("dragend", onDragEnd);
  window.addEventListener("scroll", () => { if (fbar && !fbar.classList.contains("hidden")) scheduleFbar(); if (slash.open) slashRender(); }, true);
  document.addEventListener("mousedown", e => {
    if (slash.open && !e.target.closest(".ved-slash")) slashClose();
    if (fbar && !fbar.classList.contains("hidden") && !e.target.closest(".ved-fbar") && !root.contains(e.target)) fbarHide();
  });
  $("#w-go")?.addEventListener("click", () => { if (S.active) sync(true); }, true);
  $("#w-md")?.addEventListener("click", () => { if (S.active) sync(true); }, true);

  let pref = true;
  try { pref = localStorage.getItem("lv-wvis") !== "0"; } catch (e) {}
  if (pref && $("#w-html")?.checked) pref = false;
  updateSwitch();
  if (pref) setMode(true, true);

  const api = {
    get active() { return S.active; },
    setMode, cmd, insertImg,
    insertRaw: raw => cmd("raw", raw),
    selRaw: () => selRawInline(),
    insertText: t => cmd("snip", t),
    find: () => cmd("find"),
    flush: () => sync(true),
    rerender: externalChange,
    scan,
    _core: { parseDoc, joinBlocks, runsToRaw, blockRuns, makeEdit, makeCard, serialize, renderDoc, S, inlineRaw, escText }
  };
  window.__ved = api;
  window.lvScan = () => scan();
  return api;
}

// 테스트용 — DOM이 있는 환경에서 D만 주입해 코어를 쓸 수 있게
export function vedCore(deps) {
  D = deps;
  return { parseDoc, joinBlocks, runsToRaw, blockRuns, makeEdit, makeCard, inlineRaw, escText, classify, htmlToItems, textToItems, F0, setRoot: el => { S.root = el; }, serialize, S, mergeText, sliceRuns };
}
