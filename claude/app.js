/* global NAME, GREETINGS, favorites, recents */
"use strict";

// ==========================================================================
// Helpers
// ==========================================================================
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const icon = (name, cls = "") => `<svg${cls ? ` class="${cls}"` : ""}><use href="#${name}"/></svg>`;
const mqNarrow = window.matchMedia("(max-width: 768px)");
const mqHover = window.matchMedia("(hover: hover)");
const isNarrow = () => mqNarrow.matches;

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  },
};

// ==========================================================================
// State
// ==========================================================================
const MODELS = [
  { name: "Opus 4.8", desc: "복잡한 작업을 위한 가장 강력한 모델" },
  { name: "Sonnet 4.8", desc: "일상 작업에 알맞은 똑똑하고 효율적인 모델" },
  { name: "Haiku 4.5", desc: "빠른 답변에 알맞은 가장 빠른 모델" },
];
const EFFORTS = ["Low", "Medium", "High", "Max"];

const state = {
  model: store.get("model", "Opus 4.8"),
  effort: store.get("effort", "High"),
  thinking: store.get("thinking", false),
  webSearch: store.get("webSearch", true),
  incognito: false,
};

// 이번 세션에서 새로 시작한 채팅 (저장하지 않음)
const sessionChats = [];
// 기존 대화에 이번 세션에서 덧붙인 메시지 (원본 데이터는 건드리지 않음)
const extraMessages = {};
const convMap = {};
[...favorites, ...recents].forEach((c) => (convMap[c.slug] = c));

const SOON = "아직 준비 중인 기능이에요";

// ==========================================================================
// Greeting (시간대별, 세션 동안 고정)
// ==========================================================================
function timeBucket(h) {
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 18) return "afternoon";
  return "evening";
}

function pickGreeting() {
  const bucket = timeBucket(new Date().getHours());
  const key = "greeting:" + bucket;
  const saved = sessionStorage.getItem(key);
  if (saved) return saved;
  const pool = [...GREETINGS[bucket], ...GREETINGS.any];
  const text = pool[Math.floor(Math.random() * pool.length)].replaceAll("{name}", NAME);
  sessionStorage.setItem(key, text);
  return text;
}
const greetingText = pickGreeting();

function renderGreeting() {
  $("#greetingText").textContent = state.incognito ? "시크릿 채팅" : greetingText;
}

// ==========================================================================
// Toast
// ==========================================================================
let toastTimer;
function toast(message, iconName = "i-info") {
  $$(".toast").forEach((t) => t.remove());
  clearTimeout(toastTimer);
  const el = document.createElement("div");
  el.className = "toast";
  el.setAttribute("role", "status");
  el.innerHTML = `${icon(iconName)}<span>${escapeHtml(message)}</span>`;
  document.body.appendChild(el);
  toastTimer = setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 220);
  }, 2200);
}

// ==========================================================================
// Tooltip (데스크톱 hover 전용)
// ==========================================================================
const sidebar = $("#sidebar");
let tipEl = null;
let tipTimer = null;

function hideTip() {
  clearTimeout(tipTimer);
  tipEl?.remove();
  tipEl = null;
}

function showTip(target) {
  const text = target.dataset.tooltip;
  if (!text) return;
  if (target.hasAttribute("data-tooltip-rail") && !sidebar.classList.contains("collapsed")) return;
  if (target.classList.contains("open")) return;
  hideTip();
  tipEl = document.createElement("div");
  tipEl.className = "tooltip";
  tipEl.textContent = text;
  document.body.appendChild(tipEl);
  const r = target.getBoundingClientRect();
  const t = tipEl.getBoundingClientRect();
  const side = target.dataset.tooltipSide || (target.hasAttribute("data-tooltip-rail") ? "right" : "bottom");
  let x, y;
  if (side === "right") {
    x = r.right + 8;
    y = r.top + r.height / 2 - t.height / 2;
  } else {
    x = r.left + r.width / 2 - t.width / 2;
    y = r.bottom + 6;
    if (y + t.height > window.innerHeight - 4) y = r.top - t.height - 6;
  }
  x = Math.max(6, Math.min(x, window.innerWidth - t.width - 6));
  tipEl.style.left = x + "px";
  tipEl.style.top = y + "px";
}

document.addEventListener("mouseover", (e) => {
  if (!mqHover.matches) return;
  const target = e.target.closest("[data-tooltip]");
  if (!target || target.contains(e.relatedTarget)) return;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => showTip(target), tipEl ? 0 : 350);
});
document.addEventListener("mouseout", (e) => {
  const target = e.target.closest("[data-tooltip]");
  if (target && !target.contains(e.relatedTarget)) hideTip();
});
document.addEventListener("mousedown", hideTip, true);
window.addEventListener("scroll", hideTip, true);

// ==========================================================================
// Menus (데스크톱: 드롭다운 / 모바일: 바텀 시트)
// ==========================================================================
const layer = $("#layer");
let menuState = null;

function closeMenu() {
  if (!menuState) return;
  const { el, scrim, anchor, onClose } = menuState;
  el.remove();
  scrim.remove();
  anchor?.classList.remove("open");
  anchor?.setAttribute("aria-expanded", "false");
  menuState = null;
  onClose?.();
}

function menuItemHTML(item, i) {
  if (item.type === "divider") return `<div class="menu-divider" role="separator"></div>`;
  if (item.type === "header") return `<div class="menu-header${item.cls ? " " + item.cls : ""}">${escapeHtml(item.label)}</div>`;
  if (item.type === "html") return item.html;
  let right = "";
  if (item.toggle) right = `<span class="switch" aria-hidden="true"></span>`;
  else if (item.checked) right = `<span class="mi-right mi-check">${icon("i-check")}</span>`;
  else if (item.submenu) right = `<span class="mi-right">${icon("i-chev-right")}</span>`;
  else if (item.hint) right = `<span class="mi-right">${escapeHtml(item.hint)}</span>`;
  const cls = ["menu-item", item.desc ? "big" : "", item.danger ? "danger" : "", item.toggle && item.on ? "on" : ""].filter(Boolean).join(" ");
  const role = item.toggle ? `role="menuitemcheckbox" aria-checked="${!!item.on}"` : `role="menuitem"`;
  return `<button class="${cls}" type="button" ${role} data-idx="${i}">
    ${item.icon ? icon(item.icon) : ""}
    <span class="mi-text"><span class="mi-label">${escapeHtml(item.label)}</span>${item.desc ? `<span class="mi-desc">${escapeHtml(item.desc)}</span>` : ""}</span>
    ${right}
  </button>`;
}

function openMenu(anchor, items, opts = {}) {
  const reopen = menuState && menuState.anchor === anchor;
  closeMenu();
  if (reopen) return; // 같은 버튼 다시 누르면 닫기
  hideTip();
  const sheet = isNarrow();
  const el = document.createElement("div");
  el.className = "menu" + (sheet ? " sheet" : "");
  el.setAttribute("role", "menu");
  el.innerHTML = (sheet ? `<div class="sheet-handle"></div>` : "") + items.map(menuItemHTML).join("");
  const scrim = document.createElement("div");
  scrim.className = "scrim" + (sheet ? " dim" : "");
  layer.append(scrim, el);

  if (!sheet) {
    const r = anchor.getBoundingClientRect();
    if (opts.width) el.style.width = opts.width + "px";
    const m = el.getBoundingClientRect();
    const align = opts.align || "start";
    let x = align === "end" ? r.right - m.width : r.left;
    let y = r.bottom + 6;
    let originY = "top";
    if (opts.side === "top" || y + m.height > window.innerHeight - 8) {
      y = r.top - m.height - 6;
      originY = "bottom";
    }
    if (opts.side === "right") {
      x = r.right + 8;
      y = Math.min(r.top, window.innerHeight - m.height - 8);
      originY = "top";
    }
    x = Math.max(8, Math.min(x, window.innerWidth - m.width - 8));
    y = Math.max(8, y);
    el.style.left = x + "px";
    el.style.top = y + "px";
    el.style.setProperty("--origin", `${originY} ${align === "end" ? "right" : "left"}`);
  }

  anchor.classList.add("open");
  anchor.setAttribute("aria-expanded", "true");

  el.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-idx]");
    if (!btn) return;
    const item = items[+btn.dataset.idx];
    if (item.toggle) {
      item.on = !item.on;
      btn.classList.toggle("on", item.on);
      btn.setAttribute("aria-checked", String(item.on));
      item.onToggle?.(item.on);
      return;
    }
    closeMenu();
    item.onClick ? item.onClick() : toast(SOON);
  });
  scrim.addEventListener("click", closeMenu);
  menuState = { el, scrim, anchor, onClose: opts.onClose };
  opts.onOpen?.(el);
  if (!sheet) el.querySelector(".menu-item")?.focus({ preventScroll: true });
}

// 키보드: 메뉴 안에서 위/아래 이동
document.addEventListener("keydown", (e) => {
  if (!menuState) return;
  if (e.key === "Escape") {
    e.preventDefault();
    const a = menuState.anchor;
    closeMenu();
    a?.focus();
    return;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const list = $$(".menu-item", menuState.el);
    if (!list.length) return;
    e.preventDefault();
    const i = list.indexOf(document.activeElement);
    const next = e.key === "ArrowDown" ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
    list[next].focus();
  }
});
window.addEventListener("resize", () => {
  closeMenu();
  hideTip();
});

// ==========================================================================
// Model / tools state across both composers
// ==========================================================================
function syncComposerState() {
  $$(".model-name").forEach((el) => (el.textContent = state.model));
  $$(".model-tier").forEach((el) => (el.textContent = state.effort));
  $$('[data-tool="thinking"]').forEach((b) => {
    b.setAttribute("aria-pressed", String(state.thinking));
    b.dataset.tooltip = state.thinking ? "확장 사고 켜짐" : "확장 사고";
  });
}

function modelMenu(anchor) {
  const items = [
    ...MODELS.map((m) => ({
      label: m.name,
      desc: m.desc,
      checked: m.name === state.model,
      onClick: () => {
        state.model = m.name;
        store.set("model", m.name);
        syncComposerState();
      },
    })),
    { type: "divider" },
    { type: "header", label: "노력 수준" },
    {
      type: "html",
      html: `<div class="segmented" role="radiogroup" aria-label="노력 수준">${EFFORTS.map(
        (e) => `<button type="button" role="radio" aria-checked="${e === state.effort}" class="${e === state.effort ? "on" : ""}" data-effort="${e}">${e}</button>`
      ).join("")}</div>`,
    },
    { type: "divider" },
    { label: "더 많은 모델", submenu: true },
  ];
  openMenu(anchor, items, {
    align: "end",
    width: 300,
    onOpen: (el) => {
      el.addEventListener("click", (e) => {
        const b = e.target.closest("[data-effort]");
        if (!b) return;
        state.effort = b.dataset.effort;
        store.set("effort", state.effort);
        $$("[data-effort]", el).forEach((x) => {
          x.classList.toggle("on", x === b);
          x.setAttribute("aria-checked", String(x === b));
        });
        syncComposerState();
      });
    },
  });
}

function plusMenu(anchor) {
  openMenu(anchor, [
    { label: "파일 업로드", icon: "i-paperclip" },
    { label: "스크린샷 찍기", icon: "i-camera" },
    { label: "프로젝트에 추가", icon: "i-folder", submenu: true },
    { type: "divider" },
    { label: "GitHub에서 추가", icon: "i-github" },
    { label: "Google Drive에서 추가", icon: "i-drive" },
  ]);
}

function toolsMenu(anchor) {
  openMenu(anchor, [
    { label: "스타일 사용", icon: "i-pen", submenu: true },
    { type: "divider" },
    {
      label: "웹 검색",
      icon: "i-globe",
      toggle: true,
      on: state.webSearch,
      onToggle: (on) => {
        state.webSearch = on;
        store.set("webSearch", on);
      },
    },
    {
      label: "확장 사고",
      icon: "i-clock",
      toggle: true,
      on: state.thinking,
      onToggle: (on) => {
        state.thinking = on;
        store.set("thinking", on);
        syncComposerState();
      },
    },
    { type: "divider" },
    { label: "커넥터 관리", icon: "i-plug" },
  ]);
}

// ==========================================================================
// Composer
// ==========================================================================
function setupComposer(input, onSubmit) {
  const composer = input.closest("[data-composer]");
  const sendBtn = $("[data-send]", composer);
  const sync = () => {
    const hasText = input.textContent.trim().length > 0;
    if (!hasText && input.innerHTML !== "" && !input.textContent) input.innerHTML = "";
    composer.classList.toggle("has-text", hasText);
    sendBtn.setAttribute("aria-label", hasText ? "메시지 보내기" : "음성 모드");
  };
  const submit = () => {
    const text = input.innerText.trim();
    if (!text) {
      toast(SOON);
      return;
    }
    input.textContent = "";
    sync();
    onSubmit(text);
  };
  input.addEventListener("input", sync);
  input.addEventListener("keydown", (e) => {
    // Enter 전송, Shift+Enter 줄바꿈 (모바일 키보드의 '보내기' 키도 전송)
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  input.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData("text/plain");
    document.execCommand("insertText", false, text);
  });
  sendBtn.addEventListener("click", submit);
  composer.addEventListener("click", (e) => {
    const tool = e.target.closest("[data-tool]");
    if (tool) {
      const t = tool.dataset.tool;
      if (t === "plus") plusMenu(tool);
      else if (t === "tools") toolsMenu(tool);
      else if (t === "model") modelMenu(tool);
      else if (t === "thinking") {
        state.thinking = !state.thinking;
        store.set("thinking", state.thinking);
        syncComposerState();
        hideTip();
      }
      return;
    }
    if (!e.target.closest("button")) input.focus();
  });
  sync();
  return { input, fill(text) {
    input.textContent = text;
    sync();
    input.focus();
    const range = document.createRange();
    range.selectNodeContents(input);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } };
}

// ==========================================================================
// Suggestions (칩)
// ==========================================================================
const SUGGESTIONS = {
  strategy: {
    label: "전략 수립", icon: "i-trend",
    items: ["경쟁사 분석 프레임워크 만들기", "새 사업 아이디어의 리스크 점검하기", "분기 목표(OKR) 초안 잡기", "의사결정을 위한 장단점 정리하기", "시장 진입 전략 세우기"],
  },
  code: {
    label: "코드", icon: "i-code",
    items: ["코드 리뷰 체크리스트 만들기", "버그 원인을 찾는 순서 정리하기", "API 설계 검토하기", "테스트 코드 작성하기", "리팩터링 계획 세우기"],
  },
  write: {
    label: "작성하기", icon: "i-pen",
    items: ["자기소개서 다듬기", "이메일 초안 쓰기", "블로그 글 개요 잡기", "발표 대본 쓰기", "문장을 더 자연스럽게 고치기"],
  },
  learn: {
    label: "학습하기", icon: "i-cap",
    items: ["새로운 개념 쉽게 설명받기", "학습 로드맵 만들기", "퀴즈로 복습하기", "논문 요약하기", "어려운 문제를 단계별로 풀기"],
  },
  life: {
    label: "일상생활", icon: "i-cup",
    items: ["일주일 식단 짜기", "여행 일정 계획하기", "운동 루틴 만들기", "선물 아이디어 추천받기", "하루 일과 정리하기"],
  },
};

const chipsEl = $("#chips");
const suggEl = $("#suggestions");
let homeComposer;

function closeSuggestions() {
  suggEl.hidden = true;
  chipsEl.hidden = false;
}

chipsEl.addEventListener("click", (e) => {
  const chip = e.target.closest("[data-cat]");
  if (!chip) return;
  const cat = SUGGESTIONS[chip.dataset.cat];
  suggEl.innerHTML =
    `<div class="sugg-head"><span>${icon(cat.icon)}${escapeHtml(cat.label)}</span>
      <button class="icon-btn" type="button" data-close aria-label="닫기">${icon("i-x")}</button></div>` +
    cat.items.map((t) => `<button class="sugg-item" type="button">${escapeHtml(t)}</button>`).join("");
  chipsEl.hidden = true;
  suggEl.hidden = false;
});
suggEl.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) return closeSuggestions();
  const item = e.target.closest(".sugg-item");
  if (!item) return;
  closeSuggestions();
  homeComposer.fill(item.textContent);
});

// ==========================================================================
// Markdown (어시스턴트 응답용, 간단한 서브셋)
// ==========================================================================
function inlineMd(s) {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
}

function renderMarkdown(src) {
  const lines = String(src).replace(/\r\n/g, "\n").split("\n");
  let html = "";
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      html += `<pre><code>${escapeHtml(buf.join("\n"))}</code></pre>`;
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      html += `<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`;
      i++;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const tag = ordered ? "ol" : "ul";
      html += `<${tag}>`;
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        html += `<li>${inlineMd(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ""))}</li>`;
        i++;
      }
      html += `</${tag}>`;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      html += `<blockquote>${inlineMd(buf.join("\n"))}</blockquote>`;
      continue;
    }
    if (/^---+$/.test(line.trim())) {
      html += "<hr>";
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(```|#{1,3}\s|\s*([-*]|\d+\.)\s|>)/.test(lines[i])) buf.push(lines[i++]);
    html += `<p>${inlineMd(buf.join("\n"))}</p>`;
  }
  return html;
}

// ==========================================================================
// Chat thread
// ==========================================================================
function actionsHTML(role) {
  const btn = (act, ic, label) => `<button class="icon-btn" type="button" data-act="${act}" aria-label="${label}" data-tooltip="${label}">${icon(ic)}</button>`;
  return role === "user"
    ? `<div class="msg-actions">${btn("retry", "i-retry", "다시 시도")}${btn("edit", "i-edit", "편집")}${btn("copy", "i-copy", "복사")}</div>`
    : `<div class="msg-actions">${btn("copy", "i-copy", "복사")}${btn("up", "i-up", "좋은 응답")}${btn("down", "i-down", "나쁜 응답")}${btn("retry", "i-retry", "다시 시도")}</div>`;
}

function msgHTML(m) {
  return m.role === "user"
    ? `<div class="msg user"><div class="bubble">${escapeHtml(m.text)}</div>${actionsHTML("user")}</div>`
    : `<div class="msg assistant"><div class="md">${renderMarkdown(m.text)}</div>${actionsHTML("assistant")}</div>`;
}

const thread = $("#chatThread");
const chatScroll = $("#chatScroll");
const topbar = $("#topbar");

function markLast() {
  $$(".msg", thread).forEach((m) => m.classList.remove("last"));
  const msgs = $$(".msg", thread);
  msgs[msgs.length - 1]?.classList.add("last");
  $(".msg-spark", thread)?.remove();
  const last = msgs[msgs.length - 1];
  if (last?.classList.contains("assistant")) last.insertAdjacentHTML("beforeend", `<svg class="msg-spark" aria-hidden="true"><use href="#spark"/></svg>`);
}

thread.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === "copy") {
    const text = btn.closest(".msg").querySelector(".bubble, .md")?.innerText || "";
    navigator.clipboard?.writeText(text).then(() => {
      btn.innerHTML = icon("i-check");
      btn.classList.add("copied");
      toast("클립보드에 복사했어요", "i-check");
      setTimeout(() => {
        btn.innerHTML = icon("i-copy");
        btn.classList.remove("copied");
      }, 1500);
    });
  } else if (act === "up" || act === "down") {
    const other = btn.parentElement.querySelector(`[data-act="${act === "up" ? "down" : "up"}"]`);
    other?.classList.remove("on");
    btn.classList.toggle("on");
    if (btn.classList.contains("on")) toast("의견을 보내 주셔서 감사해요", "i-check");
  } else {
    toast(SOON);
  }
});

function renderChat(slug) {
  const c = convMap[slug];
  const titleEl = $("#chatHeaderTitle");
  if (!c) {
    titleEl.textContent = "";
    thread.innerHTML = `<div class="msg assistant"><div class="md"><p>대화를 찾을 수 없어요.</p></div></div>`;
    document.title = "Jinsun";
    return;
  }
  titleEl.textContent = c.title;
  const msgs =
    c.messages && c.messages.length
      ? c.messages
      : [
          { role: "user", text: `${c.title} 시기엔 어떤 일을 했어?` },
          { role: "assistant", text: "이 자리에 해당 대화 내용이 들어갑니다. (내용 준비 중)" },
        ];
  thread.innerHTML = [...msgs, ...(extraMessages[slug] || [])].map(msgHTML).join("");
  markLast();
  chatScroll.scrollTop = 0;
  topbar.classList.remove("scrolled");
  document.title = `${c.title} - Jinsun`;
}

chatScroll.addEventListener("scroll", () => topbar.classList.toggle("scrolled", chatScroll.scrollTop > 4), { passive: true });
$(".view-page").addEventListener("scroll", (e) => topbar.classList.toggle("scrolled", e.currentTarget.scrollTop > 4), { passive: true });

// ==========================================================================
// Sidebar lists
// ==========================================================================
function convRowHTML(c) {
  return `<div class="conv-row">
    <a class="nav-item conv" href="#/c/${encodeURIComponent(c.slug)}" data-slug="${escapeHtml(c.slug)}"><span class="label">${escapeHtml(c.title)}</span></a>
    <button class="icon-btn conv-more" type="button" data-more="${escapeHtml(c.slug)}" aria-label="옵션">${icon("i-dots")}</button>
  </div>`;
}

function renderSidebarLists() {
  $("#favList").innerHTML = favorites.map(convRowHTML).join("");
  $("#recentList").innerHTML = [...sessionChats, ...recents].map(convRowHTML).join("");
}

function convMenu(anchor, slug) {
  const c = convMap[slug];
  const starred = favorites.some((f) => f.slug === slug);
  openMenu(anchor, [
    { label: starred ? "즐겨찾기 해제" : "즐겨찾기", icon: "i-star" },
    { label: "이름 변경", icon: "i-edit" },
    { label: "프로젝트에 추가", icon: "i-folder" },
    { label: "공유", icon: "i-share", onClick: () => shareChat(c) },
    { type: "divider" },
    { label: "삭제", icon: "i-trash", danger: true },
  ], { side: anchor.classList.contains("conv-more") && !isNarrow() ? "right" : undefined });
}

sidebar.addEventListener("click", (e) => {
  const more = e.target.closest("[data-more]");
  if (more) {
    e.preventDefault();
    convMenu(more, more.dataset.more);
    return;
  }
  const act = e.target.closest("[data-action]");
  if (act) {
    if (act.dataset.action === "search") openSearch();
    else toast(SOON);
  }
});

// ==========================================================================
// User menu
// ==========================================================================
const userChip = $("#userChip");
userChip.addEventListener("click", () => {
  openMenu(userChip, [
    { type: "header", label: "진선 · 맥스 플랜", cls: "user" },
    { label: "설정", icon: "i-settings", hint: "⌘," },
    { label: "언어", icon: "i-globe", submenu: true },
    { label: "도움 받기", icon: "i-help" },
    { type: "divider" },
    { label: "요금제 보기", icon: "i-crown" },
    { label: "앱 및 확장 프로그램 받기", icon: "i-download" },
    { label: "더 알아보기", icon: "i-info", submenu: true },
    { type: "divider" },
    { label: "로그아웃", icon: "i-logout" },
  ], { side: "top", width: 260 });
});

// ==========================================================================
// Search modal (⌘K)
// ==========================================================================
function allChats() {
  return [...sessionChats, ...favorites, ...recents];
}

function chatPreview(c) {
  const last = c.messages?.length ? c.messages[c.messages.length - 1].text : `${c.title} 시기엔 어떤 일을 했어?`;
  return last.replace(/\s+/g, " ").trim();
}

function highlight(text, q) {
  const safe = escapeHtml(text);
  if (!q) return safe;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return safe;
  return escapeHtml(text.slice(0, idx)) + "<mark>" + escapeHtml(text.slice(idx, idx + q.length)) + "</mark>" + escapeHtml(text.slice(idx + q.length));
}

function openSearch() {
  closeMenu();
  closeDrawer();
  hideTip();
  const scrim = document.createElement("div");
  scrim.className = "scrim dim";
  const el = document.createElement("div");
  el.className = "modal";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "채팅 검색");
  el.innerHTML = `<div class="modal-search">${icon("i-search")}<input type="search" placeholder="채팅 검색..." autocomplete="off" />
      <button class="icon-btn" type="button" data-close aria-label="닫기">${icon("i-x")}</button></div>
    <div class="modal-list" role="listbox"></div>`;
  layer.append(scrim, el);
  const input = $("input", el);
  const list = $(".modal-list", el);
  let sel = 0;
  let results = [];

  const render = () => {
    const q = input.value.trim();
    const qq = q.toLowerCase();
    results = allChats().filter((c) => !qq || c.title.toLowerCase().includes(qq) || (c.messages || []).some((m) => m.text.toLowerCase().includes(qq)));
    sel = Math.min(sel, Math.max(0, results.length - 1));
    const newChat = `<a class="modal-item${!q && sel === -1 ? " sel" : ""}" href="#/" data-new>${icon("i-newchat")}<span class="mi-text"><span class="mi-label">새 채팅</span></span><span class="kbd">⌘⇧O</span></a>`;
    list.innerHTML =
      (q ? "" : newChat) +
      (results.length
        ? `<div class="modal-group">${q ? "검색 결과" : "최근 채팅"}</div>` +
          results
            .map(
              (c, i) => `<a class="modal-item${i === sel ? " sel" : ""}" role="option" href="#/c/${encodeURIComponent(c.slug)}" data-i="${i}">${icon("i-chat")}
                <span class="mi-text"><span class="mi-label">${highlight(c.title, q)}</span><span class="mi-desc">${highlight(chatPreview(c), q)}</span></span></a>`
            )
            .join("")
        : `<div class="modal-empty">"${escapeHtml(q)}"에 해당하는 채팅이 없어요</div>`);
  };

  const close = () => {
    el.remove();
    scrim.remove();
    document.removeEventListener("keydown", onKey, true);
  };
  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!results.length) return;
      sel = e.key === "ArrowDown" ? (sel + 1) % results.length : (sel - 1 + results.length) % results.length;
      render();
      $(".modal-item.sel", list)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      const c = results[sel];
      if (c) location.hash = `#/c/${encodeURIComponent(c.slug)}`;
      close();
    }
  };
  document.addEventListener("keydown", onKey, true);
  input.addEventListener("input", () => {
    sel = 0;
    render();
  });
  list.addEventListener("click", (e) => {
    if (e.target.closest(".modal-item")) close();
  });
  $("[data-close]", el).addEventListener("click", close);
  scrim.addEventListener("click", close);
  render();
  input.focus();
}

// ==========================================================================
// List pages
// ==========================================================================
const PAGES = {
  recents: { title: "채팅", action: "새 채팅", placeholder: "채팅 검색...", onAction: () => (location.hash = "#/") },
  projects: {
    title: "프로젝트", action: "새 프로젝트", placeholder: "프로젝트 검색...", empty: {
      icon: "i-folder", title: "아직 프로젝트가 없어요", desc: "프로젝트를 만들면 관련된 채팅과 파일, 지침을 한곳에 모아 둘 수 있어요.",
    },
  },
  artifacts: {
    title: "아티팩트", action: "새 아티팩트", placeholder: "아티팩트 검색...", empty: {
      icon: "i-artifact", title: "아직 아티팩트가 없어요", desc: "채팅에서 만든 문서, 코드, 앱 같은 결과물이 여기에 모여요.",
    },
  },
};
let currentPage = null;

function renderPageBody() {
  const body = $("#pageBody");
  const q = $("#pageSearch").value.trim().toLowerCase();
  const page = PAGES[currentPage];
  if (currentPage === "recents") {
    const list = allChats().filter((c) => !q || c.title.toLowerCase().includes(q) || (c.messages || []).some((m) => m.text.toLowerCase().includes(q)));
    body.innerHTML =
      `<div class="page-meta">${q ? `검색 결과 ${list.length}개` : `채팅 ${list.length}개`}</div>` +
      (list.length
        ? list
            .map((c) => `<a class="list-row" href="#/c/${encodeURIComponent(c.slug)}"><div class="list-row-title">${escapeHtml(c.title)}</div><div class="list-row-sub">${escapeHtml(chatPreview(c))}</div></a>`)
            .join("")
        : `<div class="empty"><div class="empty-title">검색 결과가 없어요</div></div>`);
    return;
  }
  const e = page.empty;
  body.innerHTML = `<div class="empty"><div class="empty-icon">${icon(e.icon)}</div><div class="empty-title">${e.title}</div><div class="empty-desc">${e.desc}</div></div>`;
}

function renderPage(name) {
  const page = PAGES[name];
  const changed = currentPage !== name;
  currentPage = name;
  $("#pageTitle").textContent = page.title;
  $("#tbPageTitle").textContent = page.title;
  $("#pageAction span").textContent = page.action;
  if (changed) $("#pageSearch").value = "";
  $("#pageSearch").placeholder = page.placeholder;
  renderPageBody();
  $(".view-page").scrollTop = 0;
  topbar.classList.remove("scrolled");
  document.title = `${page.title} - Jinsun`;
}
$("#pageSearch").addEventListener("input", renderPageBody);
$("#pageAction").addEventListener("click", () => (PAGES[currentPage].onAction ? PAGES[currentPage].onAction() : toast(SOON)));

// ==========================================================================
// Share / chat title / incognito
// ==========================================================================
function shareChat(c) {
  const url = location.origin + location.pathname + (c ? `#/c/${encodeURIComponent(c.slug)}` : location.hash);
  if (navigator.share && isNarrow()) {
    navigator.share({ title: c?.title || "Jinsun", url }).catch(() => {});
    return;
  }
  navigator.clipboard?.writeText(url).then(
    () => toast("링크를 복사했어요", "i-link"),
    () => toast(SOON)
  );
}

$("#shareBtn").addEventListener("click", () => shareChat(convMap[currentSlug]));
$("#chatTitleBtn").addEventListener("click", (e) => convMenu(e.currentTarget, currentSlug));

const ghostBtn = $("#ghostBtn");
function setIncognito(on) {
  state.incognito = on;
  document.body.classList.toggle("incognito", on);
  ghostBtn.setAttribute("aria-pressed", String(on));
  ghostBtn.dataset.tooltip = on ? "시크릿 채팅 끄기" : "시크릿 채팅";
  ghostBtn.setAttribute("aria-label", ghostBtn.dataset.tooltip);
  renderGreeting();
  closeSuggestions();
}
ghostBtn.addEventListener("click", () => {
  hideTip();
  setIncognito(!state.incognito);
});

// ==========================================================================
// Routing
// ==========================================================================
let currentSlug = null;

function parseHash() {
  const h = location.hash || "#/";
  if (h.startsWith("#/c/")) return { view: "chat", slug: decodeURIComponent(h.slice(4)) };
  const name = h.slice(2);
  if (PAGES[name]) return { view: "page", page: name };
  return { view: "home" };
}

function setActive(route) {
  $$(".nav-item").forEach((a) => a.classList.remove("active"));
  if (route.view === "home") $('[data-route="home"]')?.classList.add("active");
  else if (route.view === "page") $(`[data-route="${route.page}"]`)?.classList.add("active");
  else if (route.view === "chat") $$(`.nav-item[data-slug="${CSS.escape(route.slug)}"]`).forEach((a) => a.classList.add("active"));
}

function render() {
  const route = parseHash();
  closeMenu();
  hideTip();
  document.body.dataset.view = route.view;
  $$(".view").forEach((v) => (v.hidden = v.dataset.view !== route.view));
  topbar.classList.remove("scrolled");
  currentSlug = route.slug || null;

  if (route.view === "chat") {
    if (state.incognito) setIncognito(false);
    renderChat(route.slug);
  } else if (route.view === "page") {
    renderPage(route.page);
  } else {
    document.title = "Jinsun";
    closeSuggestions();
  }
  setActive(route);
  closeDrawer();
}

// ==========================================================================
// Sidebar collapse / mobile drawer
// ==========================================================================
const backdrop = $("#backdrop");
const toggle = $("#toggleSidebar");
const mobileToggle = $("#mobileToggle");

function setCollapsed(collapsed) {
  sidebar.classList.toggle("collapsed", collapsed);
  const label = collapsed ? "사이드바 열기" : "사이드바 접기";
  toggle.setAttribute("aria-label", label);
  toggle.dataset.tooltip = label;
}
function closeDrawer() {
  sidebar.classList.remove("drawer-open");
  backdrop.classList.remove("show");
  sidebar.style.transform = "";
}
function openDrawer() {
  sidebar.classList.add("drawer-open");
  backdrop.classList.add("show");
}

toggle.addEventListener("click", () => {
  hideTip();
  if (isNarrow()) return closeDrawer();
  const collapsed = !sidebar.classList.contains("collapsed");
  setCollapsed(collapsed);
  store.set("sidebarCollapsed", collapsed);
});
mobileToggle.addEventListener("click", openDrawer);
backdrop.addEventListener("click", closeDrawer);

function applyLayout() {
  if (isNarrow()) {
    setCollapsed(false);
    toggle.setAttribute("aria-label", "사이드바 닫기");
  } else {
    closeDrawer();
    setCollapsed(store.get("sidebarCollapsed", false));
  }
}
mqNarrow.addEventListener("change", applyLayout);

// 드로어: 왼쪽으로 쓸어서 닫기
(() => {
  let startX = 0;
  let dx = 0;
  let dragging = false;
  sidebar.addEventListener("touchstart", (e) => {
    if (!sidebar.classList.contains("drawer-open")) return;
    startX = e.touches[0].clientX;
    dx = 0;
    dragging = true;
  }, { passive: true });
  sidebar.addEventListener("touchmove", (e) => {
    if (!dragging) return;
    dx = Math.min(0, e.touches[0].clientX - startX);
    sidebar.style.transition = "none";
    sidebar.style.transform = `translateX(${dx}px)`;
  }, { passive: true });
  sidebar.addEventListener("touchend", () => {
    if (!dragging) return;
    dragging = false;
    sidebar.style.transition = "";
    sidebar.style.transform = "";
    if (dx < -60) closeDrawer();
  });
})();

// ==========================================================================
// Keyboard shortcuts
// ==========================================================================
document.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === "k") {
    e.preventDefault();
    openSearch();
  } else if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
    e.preventDefault();
    location.hash = "#/";
  } else if (mod && e.key === ".") {
    e.preventDefault();
    toggle.click();
  } else if (e.key === "Escape" && sidebar.classList.contains("drawer-open")) {
    closeDrawer();
  }
});

// ==========================================================================
// Init
// ==========================================================================
renderGreeting();
renderSidebarLists();
syncComposerState();
applyLayout();

homeComposer = setupComposer($("#composerInput"), (text) => {
  // 홈에서 보내면 새 채팅 시작 (이번 세션에만 유지)
  const slug = "new-" + Date.now().toString(36);
  const chat = { slug, title: text.split("\n")[0].slice(0, 40), messages: [{ role: "user", text }] };
  convMap[slug] = chat;
  if (!state.incognito) {
    sessionChats.unshift(chat);
    renderSidebarLists();
  }
  location.hash = `#/c/${slug}`;
});

setupComposer($("#chatInput"), (text) => {
  if (currentSlug) (extraMessages[currentSlug] ||= []).push({ role: "user", text });
  thread.insertAdjacentHTML("beforeend", msgHTML({ role: "user", text }));
  markLast();
  chatScroll.scrollTo({ top: chatScroll.scrollHeight, behavior: "smooth" });
});

window.addEventListener("hashchange", render);
render();
