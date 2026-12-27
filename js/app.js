/*
 * 오늘의 식탁 — App (화면 렌더링 · 시트 · 이벤트)
 * 상태는 store.js 한 곳에서만 바뀐다. 여기서는 읽어서 그리고, 사용자 동작을 store 메서드로 넘긴다.
 */
(function () {
  'use strict';

  var D = window.MEAL_DATA;
  var S = window.MealStore;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function r3(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }
  function fmtQty(q, u) { return S.formatQty(q, u); }

  function todayKey() {
    return D.DAY_KEYS[(new Date().getDay() + 6) % 7];
  }

  var FILTERS = [
    { key: 'all', label: '전체' },
    { key: 'ready', label: '바로 가능' },
    { key: 'heat', label: '열기↓' },
    { key: 'cool', label: '습기↓' },
    { key: 'cucumber', label: '오이' },
    { key: 'beef', label: '소고기' },
    { key: 'quick', label: '15분 컷' },
    { key: 'soup', label: '국/찌개' },
    { key: 'special', label: '별식' },
    { key: 'fav', label: '♥' }
  ];

  var ui = {
    tab: 'plan',
    day: todayKey(),
    recipeFilter: 'all',
    search: '',
    grocerySegment: 'grocery',
    editingQtyKey: null,
    sheets: [],
    lightbox: null
  };

  /* ── 레시피 숏헬퍼 ─────────────────────────────────── */
  function hasTagOrBenefit(r, t) {
    return (r.tags || []).indexOf(t) !== -1 || (r.benefits || []).indexOf(t) !== -1;
  }
  function hasIngredient(r, ids) {
    return (r.ingredients || []).some(function (ri) { return ids.indexOf(ri.id) !== -1; });
  }
  function isCucumber(r) { return hasIngredient(r, ['cucumber']); }
  function isBeef(r) { return hasIngredient(r, ['beef_shank', 'beef_tender']); }

  /* ── 사진 헬퍼: 규칙 기반 경로 + 연한 세이지 플레이스홀더 폴백 ── */
  function phWrap(src, cls, alt) {
    if (!src) return '<span class="ph ' + cls + ' ph-empty" aria-hidden="true"></span>';
    return '<span class="ph ' + cls + '"><img class="ph-img" src="' + esc(src) + '" alt="' + esc(alt || '') + '" loading="lazy" decoding="async"></span>';
  }
  function recipePhoto(r) { return r && !r.custom ? 'assets/recipes/' + r.id + '.webp' : ''; }
  function ingPhoto(id) { return (id && D.INGREDIENTS[id]) ? 'assets/ingredients/' + id + '.webp' : ''; }
  function stepPhoto(id, idx) { return 'assets/steps/' + id + '-' + idx + '.webp'; }
  function stepCountWithPhoto(r) { return r && !r.custom ? Math.min(r.steps ? r.steps.length : 0, 4) : 0; }

  function mealTypesLabel(r) {
    var arr = [];
    if (r.mealTypes.indexOf('breakfast') !== -1) arr.push('아침');
    if (r.mealTypes.indexOf('lunch') !== -1) arr.push('점심');
    if (r.mealTypes.indexOf('dinner') !== -1) arr.push('저녁');
    return arr.join('·');
  }

  /* 대표 태그 배지: 열기↓ · 습기↓ · 오이 · 15분 · 소고기 · 별식 */
  function cardTags(r) {
    if (r.special) return '<span class="tag warm">별식 · 뜨거운 성질</span>';
    var out = [];
    if (hasTagOrBenefit(r, '열기↓')) out.push('<span class="tag sage">열기↓</span>');
    if (hasTagOrBenefit(r, '습기↓')) out.push('<span class="tag sage">습기↓</span>');
    if (isCucumber(r)) out.push('<span class="tag sage">오이</span>');
    if (isBeef(r)) out.push('<span class="tag beef">소고기</span>');
    if (r.timeMin <= 15) out.push('<span class="tag neutral">15분</span>');
    if ((r.tags || []).indexOf('국/찌개') !== -1) out.push('<span class="tag neutral">국/찌개</span>');
    return out.join('');
  }

  function statusBadge(m) {
    if (m.status === 'ready') return '<span class="badge badge-ready">바로 가능</span>';
    if (m.status === 'almost') return '<span class="badge badge-almost">' + m.missing.length + '개 부족</span>';
    return '<span class="badge badge-need">장보기 필요</span>';
  }

  function matchedSummary(m) {
    if (!m.matched.length) return '';
    var parts = m.matched.slice(0, 3).map(function (x) { return x.name + ' ' + fmtQty(x.have, x.unit); });
    return '🧊 ' + parts.join(' · ') + ' 활용' + (m.matched.length > 3 ? ' 외 ' + (m.matched.length - 3) : '');
  }

  /* ── 토스트 ────────────────────────────────────────── */
  var toastTimer = null;
  function toast(msg) {
    var root = $('#toastRoot');
    if (!root) return;
    root.innerHTML = '<div class="toast">' + esc(msg) + '</div>';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { root.innerHTML = ''; }, 2800);
  }

  /* ── 탭 전환 ───────────────────────────────────────── */
  function setTab(tab) {
    ui.tab = tab;
    $$('.view').forEach(function (v) { v.hidden = v.getAttribute('data-view') !== tab; });
    $$('.tab-btn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tab') === tab); });
    window.scrollTo(0, 0);
  }

  /* ── 식단 탭 ───────────────────────────────────────── */
  function renderPlan() {
    var st = S.getState();
    var today = todayKey();

    $('#dayChips').innerHTML = D.DAYS.map(function (d) {
      var cls = 'day-chip' + (d.weekend ? ' weekend' : '') + (ui.day === d.key ? ' active' : '') + (today === d.key ? ' today' : '');
      return '<button type="button" class="' + cls + '" role="tab" aria-selected="' + (ui.day === d.key) + '" data-action="day-chip" data-day="' + d.key + '">' +
        '<span class="dc-main">' + d.label + '</span><span class="dc-sub">' + (d.weekend ? '3끼' : '저녁') + '</span></button>';
    }).join('');

    var prog = S.getProgress();
    $('#weekProgress').textContent = prog.done === prog.total
      ? '이번 주 ' + prog.total + '끼 모두 완료! 🎉'
      : '이번 주 ' + prog.total + '끼 · ' + prog.done + '끼 완료';

    var slots = D.slotsForDay(ui.day);
    var solo = slots.length === 1;
    $('#mealList').innerHTML = slots.map(function (slot) {
      var meal = S.getMeal(ui.day, slot);
      var recipe = meal ? S.findRecipe(meal.recipeId) : null;
      if (!recipe) return '';
      var sm = D.slotMeta(slot);
      var match = S.matchRecipe(recipe);
      var pill;
      if (match.status === 'ready') pill = '<span class="match-pill">🧊 냉장고 재료로 바로 가능</span>';
      else if (match.matched.length > 0) pill = '<span class="match-pill partial">🧊 보유 재료 ' + match.matched.length + '가지 활용</span>';
      else pill = '<span class="match-pill blank">·</span>';
      return '<article class="meal-card' + (solo ? ' solo' : '') + (meal.done ? ' done' : '') + '" role="button" tabindex="0" ' +
        'data-action="open-meal" data-day="' + ui.day + '" data-slot="' + slot + '" data-recipe-id="' + esc(recipe.id) + '" data-done="' + (meal.done ? '1' : '0') + '">' +
        '<div class="meal-card-top">' +
          '<span class="slot-pill">' + sm.label + '</span>' +
          '<span class="meal-meta">⏱ ' + recipe.timeMin + '분 · ' + st.servings + '인분</span>' +
          (meal.done ? '<span class="badge-done">✓ 완료</span>' : '') +
        '</div>' +
        phWrap(recipePhoto(recipe), 'meal-photo', '') +
        '<h3 class="meal-title">' + esc(recipe.title) + '</h3>' +
        '<div class="tag-row">' + cardTags(recipe) + '</div>' +
        '<div class="meal-card-bottom">' + pill + '<span class="meal-arrow">›</span></div>' +
      '</article>';
    }).join('');
  }

  /* ── 레시피 탭 ─────────────────────────────────────── */
  function filteredRecipes() {
    var st = S.getState();
    var q = ui.search.trim().toLowerCase();
    var rank = { ready: 0, almost: 1, need: 2 };
    var list = S.getAllRecipes().map(function (r, i) {
      return { r: r, order: i, match: S.matchRecipe(r) };
    }).filter(function (x) {
      var r = x.r;
      if (q) {
        var hay = [r.title, (r.tags || []).join(' '), (r.benefits || []).join(' ')].join(' ').toLowerCase();
        var ingHay = (r.ingredients || []).map(function (ri) { var m = S.getIngredient(ri.id); return m ? m.name + ' ' + (m.zh || '') : ''; }).join(' ').toLowerCase();
        if (hay.indexOf(q) === -1 && ingHay.indexOf(q) === -1) return false;
      }
      switch (ui.recipeFilter) {
        case 'all': return true;
        case 'ready': return x.match.status === 'ready';
        case 'heat': return hasTagOrBenefit(r, '열기↓');
        case 'cool': return hasTagOrBenefit(r, '습기↓');
        case 'cucumber': return isCucumber(r);
        case 'beef': return isBeef(r);
        case 'quick': return r.timeMin <= 15;
        case 'soup': return (r.tags || []).indexOf('국/찌개') !== -1;
        case 'special': return !!r.special;
        case 'fav': return !!st.favorites[r.id];
        default: return true;
      }
    });
    list.sort(function (a, b) {
      var ra = rank[a.match.status], rb = rank[b.match.status];
      if (ra !== rb) return ra - rb;
      if (a.match.missing.length !== b.match.missing.length) return a.match.missing.length - b.match.missing.length;
      if (a.match.matched.length !== b.match.matched.length) return b.match.matched.length - a.match.matched.length;
      if (!!a.r.special !== !!b.r.special) return a.r.special ? 1 : -1;
      return a.order - b.order;
    });
    return list;
  }

  function renderRecipes() {
    var st = S.getState();
    $('#recipeFilters').innerHTML = FILTERS.map(function (f) {
      return '<button type="button" class="chip' + (ui.recipeFilter === f.key ? ' active' : '') + (f.key === 'fav' ? ' fav' : '') + '" role="tab" aria-selected="' + (ui.recipeFilter === f.key) + '" data-action="filter" data-filter="' + f.key + '">' + f.label + '</button>';
    }).join('');

    var list = filteredRecipes();
    $('#recipeList').innerHTML = list.length ? list.map(function (x) {
      var r = x.r, m = x.match;
      var favOn = !!st.favorites[r.id];
      var ms = matchedSummary(m);
      return '<article class="recipe-card' + (r.special ? ' special' : '') + '" role="button" tabindex="0" data-action="open-recipe" data-recipe-id="' + esc(r.id) + '" ' +
        'data-match-status="' + m.status + '" data-missing="' + m.missing.length + '" data-special="' + (r.special ? '1' : '0') + '" data-meal-types="' + r.mealTypes.join(',') + '">' +
        '<div class="recipe-card-row">' +
          phWrap(recipePhoto(r), 'recipe-thumb', '') +
          '<div class="recipe-card-body">' +
            '<div class="recipe-card-head">' +
              '<div class="recipe-card-title-wrap"><h3>' + esc(r.title) + '</h3>' +
              '<div class="recipe-meta">' + mealTypesLabel(r) + ' · ⏱ ' + r.timeMin + '분' + (r.custom ? ' · 직접 추가' : '') + '</div></div>' +
              '<button type="button" class="heart-btn' + (favOn ? ' on' : '') + '" data-action="toggle-fav" data-recipe-id="' + esc(r.id) + '" aria-label="즐겨찾기" aria-pressed="' + favOn + '">' + (favOn ? '♥' : '♡') + '</button>' +
            '</div>' +
            '<div class="tag-row">' + cardTags(r) + '</div>' +
            '<div class="recipe-card-foot">' + statusBadge(m) + (ms ? '<span class="match-line">' + esc(ms) + '</span>' : '') + '</div>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('') : '<div class="empty-state"><div class="empty-emoji">🥒</div><p>조건에 맞는 레시피가 없어요</p><p class="sub">검색어나 필터를 바꿔 보세요.</p></div>';

    var all = S.getAllRecipes();
    var readyCount = all.filter(function (r) { return S.matchRecipe(r).status === 'ready'; }).length;
    $('#recipeCountNote').textContent = '레시피 ' + all.length + '개 · 지금 냉장고로 바로 가능한 메뉴 ' + readyCount + '개 · 바로 가능 → 부족 적은 순으로 정렬했어요';
  }

  /* ── 장보기 · 냉장고 탭 ────────────────────────────── */
  function groceryRowHtml(it) {
    var key = esc(it.key);
    var editing = ui.editingQtyKey === it.key;
    var qtyArea;
    if (editing) {
      qtyArea = '<div class="qty-editor">' +
        '<input type="number" class="qty-input" data-key="' + key + '" value="' + it.qty + '" step="' + (it.adjustStep || 0.5) + '" min="0" inputmode="decimal" aria-label="실제 구매 수량">' +
        '<span class="unit">' + esc(it.unit) + '</span>' +
        '<button type="button" class="qty-save" data-action="save-qty" data-key="' + key + '">저장</button>' +
        '<button type="button" class="qty-cancel" data-action="cancel-qty" aria-label="취소">×</button>' +
      '</div>';
    } else if (it.kind === 'pantry') {
      qtyArea = '<span class="qty-static">' + esc(it.qtyText || '적당량') + '</span>';
    } else {
      var edited = (it.kind === 'fresh' && it.override != null && !it.checked) || it.kind === 'extra';
      qtyArea = '<button type="button" class="qty-btn' + (edited ? ' edited' : '') + '" data-action="edit-qty" data-key="' + key + '" aria-label="실제 구매 수량 수정">' + esc(fmtQty(it.qty, it.unit)) + '<span class="pencil">✎</span></button>';
    }
    var extraMark = it.kind === 'extra' ? '<span class="extra-mark">직접 추가</span>' : '';
    var more = it.moreNeeded ? '<div><span class="more-needed">+' + esc(fmtQty(it.moreNeeded, it.unit)) + ' 더 필요</span></div>' : '';
    var xBtn = it.kind === 'extra' ? '<button type="button" class="row-x" data-action="remove-extra" data-key="' + key + '" aria-label="장보기에서 삭제">×</button>' : '';
    return '<div class="grocery-row' + (it.checked ? ' checked' : '') + '" data-key="' + key + '" data-kind="' + it.kind + '" data-cat="' + esc(it.cat) + '" data-qty="' + (it.qty == null ? '' : it.qty) + '" data-unit="' + esc(it.unit) + '">' +
      '<button type="button" class="check' + (it.checked ? ' on' : '') + '" data-action="toggle-item" data-key="' + key + '" data-kind="' + it.kind + '" aria-label="' + esc(it.name) + ' 구매 체크" aria-pressed="' + (!!it.checked) + '">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' +
      '</button>' +
      phWrap(ingPhoto(it.id), 'grocery-thumb', '') +
      '<div class="grocery-main">' +
        '<div class="grocery-name-line"><span class="item-name">' + esc(it.name) + '</span>' + (it.zh ? '<span class="item-zh">' + esc(it.zh) + '</span>' : '') + extraMark + '</div>' +
        more +
      '</div>' +
      '<div class="grocery-qty">' + qtyArea + xBtn + '</div>' +
    '</div>';
  }

  function fridgeRowHtml(it) {
    return '<div class="fridge-row' + (it.fresh ? '' : ' urgent') + '" data-id="' + esc(it.id) + '" data-qty="' + it.qty + '" data-unit="' + esc(it.unit) + '" data-fresh="' + (it.fresh ? '1' : '0') + '">' +
      phWrap(ingPhoto(it.id), 'fridge-thumb', '') +
      '<div class="fridge-main">' +
        '<div class="grocery-name-line"><span class="item-name">' + esc(it.name) + '</span><span class="item-zh">' + esc(it.zh) + '</span></div>' +
        '<span class="fresh-badge ' + (it.fresh ? 'fresh' : 'use-soon') + '">' + esc(it.statusText) + '</span>' +
      '</div>' +
      '<div class="fridge-qty-ctrl">' +
        '<button type="button" class="step-btn" data-action="fridge-adjust" data-id="' + esc(it.id) + '" data-dir="-1" aria-label="' + esc(it.name) + ' 빼기">−</button>' +
        '<span class="fridge-qty" data-qty="' + it.qty + '">' + esc(fmtQty(it.qty, it.unit)) + '</span>' +
        '<button type="button" class="step-btn" data-action="fridge-adjust" data-id="' + esc(it.id) + '" data-dir="1" aria-label="' + esc(it.name) + ' 더하기">+</button>' +
      '</div>' +
      '<button type="button" class="row-x" data-action="fridge-remove" data-id="' + esc(it.id) + '" aria-label="냉장고에서 삭제">×</button>' +
    '</div>';
  }

  function renderGrocery() {
    var st = S.getState();
    var fridgeItems = S.getFridgeItems();
    $('#fridgeCount').textContent = '(' + fridgeItems.length + ')';

    var isG = ui.grocerySegment === 'grocery';
    $('#segGrocery').classList.toggle('active', isG);
    $('#segFridge').classList.toggle('active', !isG);
    $('#paneGrocery').hidden = !isG;
    $('#paneFridge').hidden = isG;
    $('#toggleHidePantry').checked = !!st.hidePantry;

    var groups = S.getGroceryGroups({ hidePantry: !!st.hidePantry });
    var unchecked = 0, checked = 0;
    groups.forEach(function (g) { g.items.forEach(function (it) { if (it.checked) checked++; else unchecked++; }); });
    $('#grocerySummary').textContent = '🛒 살 것 ' + unchecked + '가지 · 구매 완료 ' + checked + '가지';

    if (!groups.length) {
      $('#groceryGroups').innerHTML = '<div class="empty-state"><div class="empty-emoji">🎉</div><p>이번 주 장보기, 다 준비됐어요!</p><p class="sub">필요한 재료가 모두 냉장고에 있거나 이미 구매했어요.' + (st.hidePantry ? ' 기본 양념은 숨김 상태예요.' : '') + '</p></div>';
    } else {
      $('#groceryGroups').innerHTML = groups.map(function (g) {
        return '<section class="grocery-group" data-cat="' + esc(g.cat) + '">' +
          '<h2 class="group-title">' + esc(g.cat) + ' <span class="group-count">' + g.items.length + '</span></h2>' +
          g.items.map(groceryRowHtml).join('') +
        '</section>';
      }).join('');
    }

    if (ui.editingQtyKey) {
      var inp = $('#groceryGroups .qty-input');
      if (inp) { try { inp.focus(); inp.select(); } catch (e) { /* noop */ } }
    }

    if (!fridgeItems.length) {
      $('#fridgeSummary').textContent = '🧊 냉장고가 비어 있어요';
      $('#fridgeList').innerHTML = '<div class="empty-state"><div class="empty-emoji">🧊</div><p>냉장고가 비어 있어요</p><p class="sub">장보기에서 산 재료를 체크하면 수량 그대로 자동 입고돼요.</p></div>';
    } else {
      var urgent = fridgeItems.filter(function (i) { return !i.fresh; }).length;
      $('#fridgeSummary').textContent = '🧊 냉장고 ' + fridgeItems.length + '가지' + (urgent ? ' · 빨리 쓸 재료 ' + urgent + '가지' : ' · 모두 신선해요');
      $('#fridgeList').innerHTML = fridgeItems.map(fridgeRowHtml).join('');
    }
  }

  function renderMain() {
    var st = S.getState();
    if (!st) return;
    $('#servingsBadge').textContent = st.servings + '인';
    renderPlan();
    renderRecipes();
    renderGrocery();
    $$('.view').forEach(function (v) { v.hidden = v.getAttribute('data-view') !== ui.tab; });
  }

  /* ── 사진 크게 보기 라이트박스 ──────────────────────── */
  function renderLightbox() {
    var root = $('#lightboxRoot');
    if (!root) return;
    if (!ui.lightbox) {
      root.innerHTML = '';
      document.body.classList.remove('lightbox-open');
      return;
    }
    root.innerHTML = '<div class="lightbox" role="dialog" aria-modal="true" aria-label="사진 크게 보기" data-action="close-lightbox">' +
      '<img class="lightbox-img" src="' + esc(ui.lightbox.src) + '" alt="' + esc(ui.lightbox.alt || '') + '">' +
      '<button type="button" class="lightbox-x" data-action="close-lightbox" aria-label="닫기">×</button>' +
    '</div>';
    document.body.classList.add('lightbox-open');
  }

  /* ── 시트 ──────────────────────────────────────────── */
  function topSheet() { return ui.sheets.length ? ui.sheets[ui.sheets.length - 1] : null; }
  function pushSheet(sh) { ui.sheets.push(sh); renderSheet(); }
  function popSheet() { ui.sheets.pop(); renderSheet(); }
  function closeAllSheets() { ui.sheets = []; renderSheet(); }

  function sheetShell(title, bodyHtml, footHtml) {
    return '<div class="sheet-grip"></div>' +
      '<div class="sheet-head"><h2 class="sheet-title">' + title + '</h2><button type="button" class="sheet-close" data-action="close-sheet" aria-label="닫기">×</button></div>' +
      '<div class="sheet-body">' + bodyHtml + '</div>' +
      (footHtml ? '<div class="sheet-foot">' + footHtml + '</div>' : '');
  }

  function recipeSheetHtml(sh) {
    var r = S.findRecipe(sh.recipeId);
    if (!r) return '';
    var st = S.getState();
    var servings = st.servings;
    var favOn = !!st.favorites[r.id];
    var ctx = (sh.day && sh.slot) ? { day: sh.day, slot: sh.slot, meal: S.getMeal(sh.day, sh.slot) } : null;
    var dm = ctx ? D.dayMeta(ctx.day) : null;
    var sm = ctx ? D.slotMeta(ctx.slot) : null;

    var ingHtml = (r.ingredients || []).map(function (ri) {
      var meta = S.getIngredient(ri.id);
      if (!meta) return '';
      var thumb = phWrap(ingPhoto(ri.id), 'ing-thumb', '');
      if (!S.isStocked(meta)) {
        return '<li class="ing-row pantry" data-ing="' + esc(ri.id) + '">' + thumb +
          '<div class="ing-main"><div class="ing-top"><span class="ing-name">' + esc(meta.name) + ' <small>' + esc(meta.zh || '') + '</small></span>' +
          '<span class="ing-need" style="font-weight:600;color:#7C8C81;font-size:12.5px">기본 양념 · ' + esc(ri.note || '적당량') + '</span></div></div></li>';
      }
      var need = r3(ri.qtyPerPerson * servings);
      var entry = st.fridge[ri.id];
      var have = entry ? r3(entry.qty) : 0;
      var ok = have >= need - 0.0001;
      var shortQty = Math.max(0, r3(need - have));
      return '<li class="ing-row ' + (ok ? 'ok' : 'short') + '" data-ing="' + esc(ri.id) + '" data-need="' + need + '" data-have="' + have + '">' + thumb +
        '<div class="ing-main">' +
          '<div class="ing-top"><span class="ing-name">' + esc(meta.name) + ' <small>' + esc(meta.zh || '') + '</small></span><span class="ing-need">필요 ' + esc(fmtQty(need, meta.unit)) + '</span></div>' +
          '<div class="ing-bottom"><span class="ing-have">보유 ' + esc(fmtQty(have, meta.unit)) + ' / 필요 ' + esc(fmtQty(need, meta.unit)) + '</span>' +
          '<span class="ing-badge">' + (ok ? '✓ 충분' : esc(fmtQty(shortQty, meta.unit)) + ' 부족') + '</span></div>' +
        '</div>' +
      '</li>';
    }).join('');

    var stepsHtml = (r.steps || []).map(function (s, idx) {
      if (idx < stepCountWithPhoto(r)) {
        var sp = stepPhoto(r.id, idx);
        var libAlt = r.title + ' 조리 ' + (idx + 1) + '단계';
        return '<li class="step-card">' +
          '<span class="ph step-photo" role="button" tabindex="0" data-action="open-lightbox" data-src="' + esc(sp) + '" data-alt="' + esc(libAlt) + '" aria-label="' + esc(libAlt + ' 사진 크게 보기') + '">' +
            '<img class="ph-img" src="' + esc(sp) + '" alt="" loading="lazy" decoding="async"></span>' +
          '<span class="step-text">' + esc(s) + '</span></li>';
      }
      return '<li>' + esc(s) + '</li>';
    }).join('');

    var contextNote = ctx
      ? '<p class="sheet-sub">' + dm.full + ' ' + sm.label + ' · ' + servings + '인분 기준</p>'
      : '<p class="sheet-sub">' + mealTypesLabel(r) + ' · ⏱ ' + r.timeMin + '분 · ' + servings + '인분 기준</p>';

    var doneHtml = '';
    if (ctx && ctx.meal.done) {
      var dedText = (ctx.meal.deducted && ctx.meal.deducted.length)
        ? ctx.meal.deducted.map(function (d) { var m = S.getIngredient(d.id); return esc(m ? m.name : d.id) + ' ' + esc(fmtQty(d.qty, m ? m.unit : '')); }).join(' · ') + ' 차감됨'
        : '냉장고 차감 없이 완료';
      doneHtml = '<div class="done-box" data-done-box="1">✓ 요리 완료 · ' + dedText + '</div>';
    }

    var pickerHtml = '';
    if (sh.pickerOpen && !ctx) {
      pickerHtml = '<div class="slot-picker" id="slotPicker"><h3 class="sec-title">어느 끼니에 넣을까요? <span class="sec-sub">완료한 끼니는 되돌리기 후 바꿀 수 있어요</span></h3>' +
        D.DAY_KEYS.map(function (day) {
          var dmeta = D.dayMeta(day);
          return '<div class="picker-day"><span class="picker-day-label">' + dmeta.label + (dmeta.weekend ? ' · 주말' : '') + '</span><div class="picker-slots">' +
            D.slotsForDay(day).map(function (slot) {
              var meal = S.getMeal(day, slot);
              var smeta = D.slotMeta(slot);
              var cur = meal.recipeId === r.id;
              return '<button type="button" class="pick-slot' + (cur ? ' current' : '') + '" ' + (meal.done ? 'disabled' : '') + ' data-action="pick-slot" data-day="' + day + '" data-slot="' + slot + '">' + smeta.label + (meal.done ? ' ✓' : '') + '</button>';
            }).join('') +
          '</div></div>';
        }).join('') + '</div>';
    }

    var delHtml = r.custom ? '<div style="text-align:right"><button type="button" class="link-btn" data-action="ask-delete-recipe" data-recipe-id="' + esc(r.id) + '">이 레시피 삭제</button></div>' : '';

    var heroHtml = '';
    if (!r.custom) {
      var heroSrc = recipePhoto(r);
      heroHtml = '<span class="ph sheet-hero" role="button" tabindex="0" data-action="open-lightbox" data-src="' + esc(heroSrc) + '" data-alt="' + esc(r.title) + '" aria-label="' + esc(r.title + ' 사진 크게 보기') + '">' +
        '<img class="ph-img" src="' + esc(heroSrc) + '" alt="' + esc(r.title) + '" loading="lazy" decoding="async"></span>';
    }

    var body = heroHtml + contextNote +
      '<div class="tag-row">' + cardTags(r) + '</div>' +
      (r.special ? '<div class="special-banner">별식 · 뜨거운 성질 — 양고기·맵고 기름진 메뉴예요. 평소 식단에서는 빼 두고 원할 때만 골라요.</div>' : '') +
      doneHtml + delHtml +
      '<h3 class="sec-title">재료 <span class="sec-sub">보유량 / 필요량 · ' + servings + '인분 기준</span></h3>' +
      '<ul class="ing-list">' + ingHtml + '</ul>' +
      '<h3 class="sec-title">조리 순서</h3>' +
      '<ol class="step-list">' + stepsHtml + '</ol>' +
      (r.tip ? '<div class="tip-box">💡 ' + esc(r.tip) + '</div>' : '') +
      pickerHtml;

    var foot;
    if (ctx) {
      if (ctx.meal.done) {
        foot = '<button type="button" class="btn btn-warm" data-action="undo-meal" data-day="' + ctx.day + '" data-slot="' + ctx.slot + '">↩ 되돌리기</button>' +
          '<button type="button" class="btn btn-soft" disabled title="완료된 끼니는 되돌리기 후 바꿀 수 있어요">🔀 메뉴 바꾸기</button>';
      } else {
        foot = '<button type="button" class="btn btn-soft" data-action="open-swap">🔀 메뉴 바꾸기</button>' +
          '<button type="button" class="btn btn-primary" data-action="complete-meal" data-day="' + ctx.day + '" data-slot="' + ctx.slot + '">✓ 요리 완료 (재료 차감)</button>';
      }
    } else {
      foot = '<button type="button" class="btn btn-outline icon' + (favOn ? ' fav-on' : '') + '" data-action="toggle-fav-sheet" data-recipe-id="' + esc(r.id) + '" aria-label="즐겨찾기">' + (favOn ? '♥' : '♡') + '</button>' +
        '<button type="button" class="btn btn-primary" data-action="toggle-picker">🍽 식단에 넣기</button>';
    }
    return sheetShell(esc(r.title), body, foot);
  }

  function swapSheetHtml(sh) {
    var dm = D.dayMeta(sh.day), sm = D.slotMeta(sh.slot);
    var cur = S.getMeal(sh.day, sh.slot);
    var curRecipe = cur ? S.findRecipe(cur.recipeId) : null;
    var res = S.getSwapCandidates(sh.day, sh.slot, { includeSpecial: !!sh.includeSpecial, offset: sh.offset || 0, limit: 5 });

    var cards = res.items.length ? res.items.map(function (it) {
      var r = it.recipe, m = it.match;
      var detail;
      if (m.status === 'ready') {
        detail = '🧊 ' + m.matched.slice(0, 3).map(function (x) { return x.name + ' ' + fmtQty(x.need, x.unit); }).join(' · ') +
          (m.matched.length > 3 ? ' 외 ' + (m.matched.length - 3) : '') + ' 모두 보유';
      } else {
        detail = '부족: ' + m.missing.slice(0, 2).map(function (x) { return x.name + ' ' + fmtQty(x.short, x.unit); }).join(' · ') +
          (m.missing.length > 2 ? ' 외 ' + (m.missing.length - 2) + '가지' : '') +
          (m.matched.length ? ' · 활용: ' + m.matched.slice(0, 2).map(function (x) { return x.name + ' ' + fmtQty(x.have, x.unit); }).join(' · ') : '');
      }
      return '<button type="button" class="swap-card' + (m.status === 'ready' ? ' ready' : '') + '" data-action="swap-pick" data-recipe-id="' + esc(r.id) + '" data-status="' + m.status + '" data-meal-types="' + r.mealTypes.join(',') + '" data-special="' + (r.special ? '1' : '0') + '">' +
        phWrap(recipePhoto(r), 'swap-thumb', '') +
        '<div class="swap-body">' +
          '<div class="swap-title-row"><h3>' + esc(r.title) + '</h3>' + statusBadge(m) + '</div>' +
          '<div class="swap-meta">' + mealTypesLabel(r) + ' · ⏱ ' + r.timeMin + '분' + (it.usedSameSlot ? ' <span class="used-chip">이번 주 같은 끼니에 있는 메뉴</span>' : '') + '</div>' +
          '<div class="tag-row">' + cardTags(r) + '</div>' +
          '<div class="swap-detail">' + esc(detail) + '</div>' +
        '</div>' +
      '</button>';
    }).join('') : '<div class="empty-state"><div class="empty-emoji">🥒</div><p>바꿀 수 있는 후보가 없어요</p></div>';

    var info = res.total
      ? '냉장고 기준 <b>바로 가능 → 부족 적은 순</b> · ' + (res.offset + 1) + '–' + (res.offset + res.items.length) + ' / ' + res.total + '개' + (sh.includeSpecial ? ' · 별식 포함' : '')
      : '';

    var body =
      '<p class="sheet-sub">' + dm.full + ' ' + sm.label + ' · 지금 ‘' + esc(curRecipe ? curRecipe.title : '') + '’</p>' +
      '<div class="swap-head-row">' +
        '<label class="switch-label swap-toggle"><input type="checkbox" id="swapIncludeSpecial"' + (sh.includeSpecial ? ' checked' : '') + '><span class="switch"></span><span>별식 포함 <span style="font-weight:600;color:#B8662F">뜨거운 성질</span></span></label>' +
      '</div>' +
      '<p class="swap-info" id="swapInfo">' + info + '</p>' +
      cards +
      (res.hasMore ? '<button type="button" class="btn btn-soft btn-block" data-action="swap-more">🔀 다른 후보 보기</button>' : '') +
      '<p class="foot-note">마음에 드는 메뉴를 탭하면 이 끼니가 바로 바뀌어요.</p>';

    return sheetShell('메뉴 바꾸기', body, '');
  }

  function settingsSheetHtml() {
    var st = S.getState();
    var s = st.servings;
    var body =
      '<div class="settings-sec"><h3>우리 집 식단 원칙</h3>' +
        '<div class="principle"><b>청열·거습</b><span>열기와 습기를 빼 주는 담백한 집밥</span></div>' +
        '<div class="principle"><b>별식</b><span>양고기·맵고 기름진 튀김은 원할 때만 (기본 제외)</span></div>' +
        '<div class="principle"><b>주간 구성</b><span>평일 저녁 1끼 · 주말 아침·점심·저녁 3끼 (총 11끼)</span></div>' +
      '</div>' +
      '<div class="settings-sec"><h3>인원수</h3>' +
        '<div class="stepper">' +
          '<button type="button" class="step-btn" data-action="servings-step" data-delta="-1" ' + (s <= 1 ? 'disabled' : '') + ' aria-label="인원수 줄이기">−</button>' +
          '<span class="count" id="settingsServings" data-servings="' + s + '">' + s + '인</span>' +
          '<button type="button" class="step-btn" data-action="servings-step" data-delta="1" ' + (s >= 6 ? 'disabled' : '') + ' aria-label="인원수 늘리기">+</button>' +
        '</div>' +
        '<p class="settings-note">레시피는 1인분 기준으로 저장돼 있어요. 인원수를 바꾸면 식단·장보기·재료 차감량이 모두 자동으로 다시 계산돼요. (1~6인)</p>' +
      '</div>' +
      '<div class="settings-sec"><h3>초기화</h3>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-outline btn-sm" data-action="ask-reset-week">주간 식단 기본으로</button>' +
          '<button type="button" class="btn btn-danger btn-sm" data-action="ask-reset-all">모든 데이터 초기화</button>' +
        '</div>' +
        '<p class="settings-note">이 기기의 localStorage에만 저장해요. 무료 · 계정 없음</p>' +
      '</div>';
    return sheetShell('설정', body, '<button type="button" class="btn btn-primary" data-action="close-sheet">닫기</button>');
  }

  function confirmSheetHtml(sh) {
    var body = '<div class="confirm-msg">' + sh.message + '</div>';
    var foot = '<button type="button" class="btn btn-outline" data-action="close-sheet">취소</button>' +
      '<button type="button" class="btn ' + (sh.danger ? 'btn-danger' : 'btn-primary') + '" data-action="confirm-run">' + esc(sh.confirmLabel || '확인') + '</button>';
    return sheetShell(esc(sh.title), body, foot);
  }

  function ingredientDatalistHtml(id) {
    return '<datalist id="' + id + '">' + S.getAllIngredients().map(function (m) {
      return '<option value="' + esc(m.name) + '" label="' + esc((m.zh || '') + ' · ' + m.cat) + '"></option>';
    }).join('') + '</datalist>';
  }

  function addItemSheetHtml(kind) {
    var isFridge = kind === 'fridge';
    var prefix = isFridge ? 'fridge' : 'grocery';
    var listId = prefix + 'IngList';
    var cats = D.CATEGORIES.filter(function (c) { return c !== '기본 양념'; });
    var body =
      '<div class="form-field"><label for="' + prefix + 'Name">' + (isFridge ? '냉장고에 넣을 재료' : '장보기에 추가할 품목') + '</label>' +
        '<input class="input" id="' + prefix + 'Name" list="' + listId + '" placeholder="예: 오이, 두부, 새우 / 휴지" autocomplete="off">' + ingredientDatalistHtml(listId) +
        '<div class="match-info" id="' + prefix + 'MatchInfo"></div>' +
        '<div class="form-hint">사전에 있는 재료는 단위·코너를 자동으로 찾아요. 없는 재료는 아래에서 골라 새로 추가해요.</div>' +
      '</div>' +
      '<div class="form-field" id="' + prefix + 'NewFields" hidden><label>새 품목 설정</label><div class="input-row">' +
        '<select class="input" id="' + prefix + 'NewUnit" aria-label="단위">' + D.UNITS.map(function (u) { return '<option value="' + u + '">' + u + '</option>'; }).join('') + '</select>' +
        '<select class="input" id="' + prefix + 'NewCat" aria-label="코너">' + cats.map(function (c) { return '<option value="' + c + '">' + c + '</option>'; }).join('') + '</select>' +
      '</div></div>' +
      '<div class="form-field"><label for="' + prefix + 'Qty">수량</label><div class="input-row">' +
        '<input class="input" id="' + prefix + 'Qty" type="number" inputmode="decimal" min="0" step="0.5" value="1">' +
        '<span class="input" id="' + prefix + 'UnitLabel" style="flex:0 0 60px;display:flex;align-items:center;justify-content:center;font-weight:800;color:#3F6B51">개</span>' +
      '</div></div>';
    var foot = isFridge
      ? '<button type="button" class="btn btn-primary" id="btnSubmitFridge" data-action="submit-fridge">냉장고에 넣기</button>'
      : '<button type="button" class="btn btn-primary" id="btnSubmitGrocery" data-action="submit-grocery">장보기에 추가</button>';
    return sheetShell(isFridge ? '직접 입고' : '장보기 직접 추가', body, foot);
  }

  function ingEditRowHtml() {
    return '<div class="ing-edit-row">' +
      '<input class="input ing-row-name" list="ingDatalistRecipe" placeholder="재료명 (예: 오이)" autocomplete="off">' +
      '<input class="input ing-row-qty" type="number" min="0" step="0.25" value="0.5" inputmode="decimal" aria-label="1인분 수량">' +
      '<select class="input ing-row-unit" aria-label="단위">' + D.UNITS.map(function (u) { return '<option>' + u + '</option>'; }).join('') + '</select>' +
      '<button type="button" class="row-x" data-action="remove-ing-row" aria-label="재료 줄 삭제">×</button>' +
    '</div>';
  }

  function addIngEditRow() {
    var box = $('#recipeIngRows');
    if (box) box.insertAdjacentHTML('beforeend', ingEditRowHtml());
  }

  function addRecipeSheetHtml() {
    var body =
      '<div class="form-field"><label for="recipeTitle">레시피 이름</label><input class="input" id="recipeTitle" placeholder="예: 오이 미역 냉국" autocomplete="off"></div>' +
      '<div class="form-field"><label>어느 끼니에 쓸까요?</label><div class="check-group" id="recipeMealTypes">' +
        '<label class="check-chip"><input type="checkbox" value="breakfast"> 아침</label>' +
        '<label class="check-chip"><input type="checkbox" value="lunch" checked> 점심</label>' +
        '<label class="check-chip"><input type="checkbox" value="dinner" checked> 저녁</label>' +
      '</div><div class="form-hint">점심 메뉴는 저녁 옵션에서도 자동으로 함께 보여요.</div></div>' +
      '<div class="form-field"><label>강조할 태그</label><div class="check-group" id="recipeBenefits">' +
        '<label class="check-chip"><input type="checkbox" value="열기↓" checked> 열기↓</label>' +
        '<label class="check-chip"><input type="checkbox" value="습기↓"> 습기↓</label>' +
        '<label class="check-chip"><input type="checkbox" value="소화 편함" checked> 소화 편함</label>' +
        '<label class="check-chip"><input type="checkbox" value="국/찌개"> 국/찌개</label>' +
      '</div></div>' +
      '<div class="form-field"><label for="recipeTime">조리 시간(분)</label><input class="input" id="recipeTime" type="number" min="1" max="240" value="15" inputmode="numeric" style="width:120px"></div>' +
      '<div class="form-field"><label>재료 <span style="font-weight:500;color:#8A998F">(1인분 기준)</span></label><div id="recipeIngRows"></div>' +
        '<button type="button" class="add-row-btn" data-action="add-ing-row">+ 재료 추가</button>' +
        '<div class="form-hint">사전의 재료(오이, 두부 등)를 쓰면 냉장고·장보기와 자동으로 연결돼요. 모르는 재료는 새 재료로 등록돼요.</div>' +
        ingredientDatalistHtml('ingDatalistRecipe') +
      '</div>' +
      '<div class="form-field"><label for="recipeSteps">조리 순서 <span style="font-weight:500;color:#8A998F">(한 줄에 한 단계)</span></label><textarea class="input" id="recipeSteps" rows="4" placeholder="오이는 얇게 썰어요.&#10;냄비에 물을 끓여요."></textarea></div>' +
      '<div class="form-field"><label for="recipeTip">한 줄 팁 (선택)</label><input class="input" id="recipeTip" placeholder="예: 오이는 마지막에 넣어야 아삭해요"></div>';
    return sheetShell('레시피 직접 추가', body, '<button type="button" class="btn btn-primary" id="btnSubmitRecipe" data-action="submit-recipe">레시피 저장</button>');
  }

  function renderSheet() {
    var root = $('#sheetRoot');
    var sh = topSheet();
    if (!sh) {
      root.innerHTML = '';
      document.body.classList.remove('sheet-open');
      return;
    }
    document.body.classList.add('sheet-open');
    var inner = '';
    switch (sh.type) {
      case 'recipe': inner = recipeSheetHtml(sh); break;
      case 'swap': inner = swapSheetHtml(sh); break;
      case 'settings': inner = settingsSheetHtml(); break;
      case 'addFridge': inner = addItemSheetHtml('fridge'); break;
      case 'addGrocery': inner = addItemSheetHtml('grocery'); break;
      case 'addRecipe': inner = addRecipeSheetHtml(); break;
      case 'confirm': inner = confirmSheetHtml(sh); break;
      default: inner = '';
    }
    root.innerHTML = '<div class="sheet-overlay" data-action="overlay-close"></div>' +
      '<div class="sheet" role="dialog" aria-modal="true" data-sheet="' + sh.type + '">' + inner + '</div>';
    afterSheetRender(sh);
  }

  function afterSheetRender(sh) {
    if (sh.type === 'addFridge' || sh.type === 'addGrocery') {
      var prefix = sh.type === 'addFridge' ? 'fridge' : 'grocery';
      var nameInput = $('#' + prefix + 'Name');
      if (nameInput) {
        nameInput.addEventListener('input', function () { refreshAddPreview(prefix); });
        nameInput.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            var b = $(prefix === 'fridge' ? '#btnSubmitFridge' : '#btnSubmitGrocery');
            if (b) b.click();
          }
        });
      }
      var unitSel = $('#' + prefix + 'NewUnit');
      if (unitSel) unitSel.addEventListener('change', function () { refreshAddPreview(prefix); });
      refreshAddPreview(prefix);
      if (nameInput) { try { nameInput.focus(); } catch (e) { /* noop */ } }
    }
    if (sh.type === 'addRecipe') {
      addIngEditRow();
    }
  }

  function refreshAddPreview(prefix) {
    var nameInput = $('#' + prefix + 'Name');
    var info = $('#' + prefix + 'MatchInfo');
    var newFields = $('#' + prefix + 'NewFields');
    var unitLabel = $('#' + prefix + 'UnitLabel');
    var unitSel = $('#' + prefix + 'NewUnit');
    if (!nameInput || !info) return;
    var q = nameInput.value.trim();
    var meta = q ? S.findIngredientByName(q) : null;
    if (meta) {
      info.className = 'match-info';
      info.textContent = '✓ ' + meta.name + ' ' + (meta.zh || '') + ' · 단위 ' + meta.unit + ' · ' + meta.cat + (meta.pantry ? ' (기본 양념)' : '');
      if (newFields) newFields.hidden = true;
      if (unitLabel) unitLabel.textContent = meta.unit;
    } else if (q) {
      info.className = 'match-info new';
      info.textContent = '사전에 없는 재료예요 · 아래에서 단위·코너를 골라 새 재료로 추가돼요';
      if (newFields) newFields.hidden = false;
      if (unitLabel) unitLabel.textContent = unitSel ? unitSel.value : '개';
    } else {
      info.className = 'match-info';
      info.textContent = '이름을 입력하면 사전에서 단위·코너를 찾아요.';
      if (newFields) newFields.hidden = true;
      if (unitLabel) unitLabel.textContent = unitSel ? unitSel.value : '개';
    }
  }

  /* ── 폼 제출 ───────────────────────────────────────── */
  function submitAddItem(kind) {
    var prefix = kind === 'fridge' ? 'fridge' : 'grocery';
    var nameInput = $('#' + prefix + 'Name');
    var qtyInput = $('#' + prefix + 'Qty');
    var name = nameInput ? nameInput.value.trim() : '';
    var qty = qtyInput ? Number(qtyInput.value) : 1;
    if (!name) { toast('재료 이름을 입력해 주세요'); return; }
    if (!isFinite(qty) || qty <= 0) { toast('수량은 0보다 커야 해요'); return; }
    var meta = S.findIngredientByName(name);
    if (!meta) {
      var unitSel = $('#' + prefix + 'NewUnit');
      var catSel = $('#' + prefix + 'NewCat');
      var created = S.addCustomIngredient({ name: name, unit: unitSel ? unitSel.value : '개', cat: catSel ? catSel.value : '채소' });
      if (!created.ok) { toast('재료를 추가하지 못했어요'); return; }
      meta = created.ingredient;
    }
    if (kind === 'fridge') {
      if (!S.isStocked(meta)) { toast(meta.pantry ? '기본 양념은 냉장고 재고에서 빼고 관리해요' : '생활용품은 냉장고 재고에 넣지 않아요'); return; }
      var res = S.addFridge(meta.id, qty);
      if (!res.ok) { toast('냉장고에 넣지 못했어요'); return; }
      closeAllSheets();
      toast(meta.name + ' ' + fmtQty(res.qty, meta.unit) + ' → 냉장고에 넣었어요');
    } else {
      var res2 = S.addGroceryExtra({ ingredientId: meta.id, qty: qty });
      if (!res2.ok) { toast('장보기에 추가하지 못했어요'); return; }
      closeAllSheets();
      toast(meta.name + ' ' + fmtQty(res2.extra.qty, meta.unit) + ' → 장보기에 담았어요');
    }
  }

  function submitAddRecipe() {
    var title = ($('#recipeTitle') || {}).value || '';
    var timeMin = Number(($('#recipeTime') || {}).value) || 15;
    var mealTypes = $$('#recipeMealTypes input:checked').map(function (i) { return i.value; });
    var checks = $$('#recipeBenefits input:checked').map(function (i) { return i.value; });
    var benefits = checks.filter(function (v) { return v !== '국/찌개'; });
    var tags = checks.filter(function (v) { return v === '국/찌개'; });

    if (!title.trim()) { toast('레시피 이름을 입력해 주세요'); return; }
    if (!mealTypes.length) { toast('아침·점심·저녁 중 하나 이상 골라 주세요'); return; }

    var rows = $$('#recipeIngRows .ing-edit-row');
    var ingredients = [];
    rows.forEach(function (row) {
      var name = $('.ing-row-name', row).value.trim();
      if (!name) return;
      var qty = Number($('.ing-row-qty', row).value);
      var unit = $('.ing-row-unit', row).value;
      var meta = S.findIngredientByName(name);
      if (!meta) {
        var created = S.addCustomIngredient({ name: name, unit: unit, cat: '채소' });
        if (!created.ok) return;
        meta = created.ingredient;
      }
      var q = meta.pantry ? 0 : (isFinite(qty) && qty > 0 ? qty : 0);
      var item = { id: meta.id, qtyPerPerson: q };
      if (meta.pantry) item.note = '적당량';
      ingredients.push(item);
    });
    if (!ingredients.length) { toast('재료를 한 가지 이상 넣어 주세요'); return; }

    var steps = (($('#recipeSteps') || {}).value || '').split('\n').map(function (s) {
      return s.trim().replace(/^(\d+[\.\)]\s*|[-•]\s*)/, '');
    }).filter(Boolean);
    var tip = (($('#recipeTip') || {}).value || '').trim();

    var res = S.addCustomRecipe({
      title: title.trim(), mealTypes: mealTypes, timeMin: timeMin,
      benefits: benefits, tags: tags, ingredients: ingredients,
      steps: steps.length ? steps : ['재료를 손질해 취향대로 조리해요.'], tip: tip
    });
    if (!res.ok) { toast('레시피를 저장하지 못했어요. 재료를 확인해 주세요'); return; }

    closeAllSheets();
    ui.recipeFilter = 'all';
    ui.search = '';
    var si = $('#recipeSearch');
    if (si) si.value = '';
    setTab('recipes');
    renderRecipes();
    toast("'" + res.recipe.title + "' 레시피를 추가했어요");
  }

  /* ── 복사 ──────────────────────────────────────────── */
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  function copyGrocery() {
    var text = S.buildShareText();
    function done(ok) {
      toast(ok ? '장보기 목록을 복사했어요 · 중문 검색어(薏仁米·绿豆·赤小豆) 포함' : '복사에 실패했어요');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
    } else {
      done(fallbackCopy(text));
    }
  }

  /* ── 동작 핸들러 ───────────────────────────────────── */
  function handleToggleItem(el) {
    var key = el.dataset.key, kind = el.dataset.kind;
    if (kind === 'extra') {
      var st = S.getState();
      var before = null;
      for (var i = 0; i < st.groceryExtra.length; i++) if (st.groceryExtra[i].key === key) before = st.groceryExtra[i];
      if (!before) return;
      var meta = before.ingredientId ? S.getIngredient(before.ingredientId) : null;
      var willCheck = !before.checked;
      var res = S.toggleGroceryExtra(key);
      if (!res.ok) return;
      if (meta && S.isStocked(meta)) {
        toast(meta.name + ' ' + fmtQty(before.qty, meta.unit) + (willCheck ? ' → 냉장고에 넣었어요' : ' → 냉장고에서 되돌렸어요'));
      } else {
        toast(before.name + (willCheck ? ' 구매 완료로 표시했어요' : ' 체크를 풀었어요'));
      }
      return;
    }
    var r = S.togglePurchase(key);
    if (!r.ok) return;
    if (r.pantry) {
      toast(r.name + (r.action === 'checked' ? ' 구매 완료로 표시했어요' : ' 체크를 풀었어요'));
    } else if (r.action === 'checked') {
      toast(r.name + ' ' + fmtQty(r.qty, r.unit) + ' → 냉장고에 넣었어요');
    } else {
      toast(r.name + ' ' + fmtQty(r.qty, r.unit) + ' → 냉장고에서 되돌렸어요');
    }
  }

  function findGroceryItem(key) {
    var groups = S.getGroceryGroups({ hidePantry: false });
    for (var i = 0; i < groups.length; i++) {
      for (var j = 0; j < groups[i].items.length; j++) if (groups[i].items[j].key === key) return groups[i].items[j];
    }
    return null;
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');

    switch (action) {
      case 'tab': setTab(el.dataset.tab); break;
      case 'open-lightbox': ui.lightbox = { src: el.dataset.src, alt: el.dataset.alt || '' }; renderLightbox(); break;
      case 'close-lightbox': ui.lightbox = null; renderLightbox(); break;
      case 'segment': ui.grocerySegment = el.dataset.segment; ui.editingQtyKey = null; renderGrocery(); break;
      case 'day-chip': ui.day = el.dataset.day; ui.editingQtyKey = null; renderPlan(); break;

      case 'open-settings': pushSheet({ type: 'settings' }); break;
      case 'open-meal': pushSheet({ type: 'recipe', recipeId: el.dataset.recipeId, day: el.dataset.day, slot: el.dataset.slot }); break;
      case 'open-recipe': pushSheet({ type: 'recipe', recipeId: el.dataset.recipeId, day: null, slot: null }); break;

      case 'close-sheet': popSheet(); break;
      case 'overlay-close': popSheet(); break;

      case 'toggle-fav': {
        var fr = S.toggleFavorite(el.dataset.recipeId);
        toast(fr.favorite ? '♥ 즐겨찾기에 담았어요' : '즐겨찾기를 뺐어요');
        break;
      }
      case 'toggle-fav-sheet': {
        var fr2 = S.toggleFavorite(el.dataset.recipeId);
        toast(fr2.favorite ? '♥ 즐겨찾기에 담았어요' : '즐겨찾기를 뺐어요');
        renderSheet();
        break;
      }
      case 'filter': ui.recipeFilter = el.dataset.filter; renderRecipes(); break;

      case 'open-swap': {
        var rs = topSheet();
        if (rs && rs.type === 'recipe' && rs.day) pushSheet({ type: 'swap', day: rs.day, slot: rs.slot, includeSpecial: false, offset: 0 });
        break;
      }
      case 'swap-more': {
        var ss = topSheet();
        if (ss && ss.type === 'swap') {
          var cur = S.getSwapCandidates(ss.day, ss.slot, { includeSpecial: !!ss.includeSpecial, offset: ss.offset || 0, limit: 5 });
          ss.offset = cur.nextOffset;
          renderSheet();
        }
        break;
      }
      case 'swap-pick': {
        var sw = topSheet();
        if (sw && sw.type === 'swap') {
          var resSwap = S.swapMeal(sw.day, sw.slot, el.dataset.recipeId);
          if (resSwap.ok) {
            closeAllSheets();
            toast(D.dayMeta(sw.day).full + ' ' + D.slotMeta(sw.slot).label + '을 ‘' + resSwap.title + '’으로 바꿨어요');
          } else if (resSwap.reason === 'done') {
            toast('완료된 끼니는 되돌리기 후 바꿀 수 있어요');
          }
        }
        break;
      }
      case 'complete-meal': {
        var cm = S.completeMeal(el.dataset.day, el.dataset.slot);
        if (cm.ok) {
          if (cm.deducted.length) {
            var parts = cm.deducted.slice(0, 3).map(function (d) { return d.name + ' ' + fmtQty(d.qty, d.unit); });
            var more = cm.deducted.length > 3 ? ' 외 ' + (cm.deducted.length - 3) : '';
            toast(parts.join(' · ') + more + ' 차감했어요');
          } else {
            toast('냉장고 재고가 없어 차감 없이 완료했어요');
          }
          renderSheet();
        } else if (cm.reason === 'already-done') {
          toast('이미 완료한 끼니예요');
        }
        break;
      }
      case 'undo-meal': {
        var um = S.undoMeal(el.dataset.day, el.dataset.slot);
        if (um.ok) {
          if (um.restored.length) {
            var rp = um.restored.slice(0, 3).map(function (x) { var m = S.getIngredient(x.id); return m.name + ' ' + fmtQty(x.qty, m.unit); });
            toast(rp.join(' · ') + ' 원상 복구했어요');
          } else {
            toast('완료를 되돌렸어요');
          }
          renderSheet();
        }
        break;
      }
      case 'toggle-picker': {
        var ps = topSheet();
        if (ps && ps.type === 'recipe') { ps.pickerOpen = !ps.pickerOpen; renderSheet(); }
        break;
      }
      case 'pick-slot': {
        var pk = topSheet();
        if (pk && pk.type === 'recipe') {
          var day = el.dataset.day, slot = el.dataset.slot;
          var meal = S.getMeal(day, slot);
          if (meal.done) { toast('완료된 끼니는 되돌리기 후 바꿀 수 있어요'); break; }
          var sw2 = S.swapMeal(day, slot, pk.recipeId);
          if (sw2.ok) {
            closeAllSheets();
            toast(D.dayMeta(day).full + ' ' + D.slotMeta(slot).label + '을 ‘' + sw2.title + '’으로 바꿨어요');
          }
        }
        break;
      }

      case 'edit-qty': ui.editingQtyKey = el.dataset.key; renderGrocery(); break;
      case 'cancel-qty': ui.editingQtyKey = null; renderGrocery(); break;
      case 'save-qty': {
        var key = el.dataset.key;
        var inp = $('#groceryGroups .qty-input');
        var val = inp ? inp.value : '';
        var item = findGroceryItem(key);
        ui.editingQtyKey = null;
        var sr = key.indexOf('x_') === 0 ? S.setGroceryExtraQty(key, val) : S.setGroceryQty(key, val);
        if (!sr.ok) {
          toast('수량은 0보다 커야 해요');
          renderGrocery();
        } else {
          var unit = item ? item.unit : '';
          toast((item ? item.name : '수량') + ' ' + fmtQty(sr.qty, unit) + '로 바꿨어요');
        }
        break;
      }
      case 'toggle-item': handleToggleItem(el); break;
      case 'remove-extra': {
        var exr = S.removeGroceryExtra(el.dataset.key);
        if (exr.ok) toast('장보기에서 뺐어요');
        break;
      }
      case 'fridge-adjust': {
        var id = el.dataset.id;
        var meta = S.getIngredient(id);
        var step = S.adjustStepFor(meta ? meta.unit : '개');
        S.adjustFridge(id, Number(el.dataset.dir) * step);
        break;
      }
      case 'fridge-remove': {
        var rr = S.removeFridge(el.dataset.id);
        if (rr.ok) toast(rr.name + '을(를) 냉장고에서 뺐어요');
        break;
      }

      case 'servings-step': {
        var curS = S.getState().servings;
        var nextS = Math.max(1, Math.min(6, curS + Number(el.dataset.delta)));
        if (nextS !== curS) {
          S.setServings(nextS);
          renderSheet();
          toast(nextS + '인으로 바꿨어요 · 장보기·재료량이 다시 계산됐어요');
        }
        break;
      }
      case 'ask-regenerate':
        pushSheet({
          type: 'confirm', title: '이번 주 새로 짜기',
          message: '완료한 끼니는 그대로 두고, 나머지 끼니를 냉장고 재료에 맞춰 새로 짤게요.<br><b>별식은 빼고</b> 평일 저녁·주말 세 끼(총 11끼) 기준으로 골라요.',
          confirmLabel: '새로 짜기', danger: false, run: { action: 'regenerate' }
        });
        break;
      case 'ask-reset-week':
        pushSheet({
          type: 'confirm', title: '주간 식단 기본으로',
          message: '이번 주 11끼를 처음 기본 식단으로 되돌려요. 냉장고·장보기 기록은 그대로 남아요.',
          confirmLabel: '되돌리기', danger: false, run: { action: 'reset-week' }
        });
        break;
      case 'ask-reset-all':
        pushSheet({
          type: 'confirm', title: '모든 데이터 초기화',
          message: '식단·냉장고·장보기·즐겨찾기·직접 추가한 레시피가 모두 지워지고 처음 상태가 돼요. 되돌릴 수 없어요.',
          confirmLabel: '전부 지우기', danger: true, run: { action: 'reset-all' }
        });
        break;
      case 'ask-delete-recipe':
        pushSheet({
          type: 'confirm', title: '레시피 삭제',
          message: '이 레시피를 삭제할까요? 식단에 들어 있던 끼니는 기본 식단으로 바뀌어요.',
          confirmLabel: '삭제', danger: true, run: { action: 'delete-recipe', id: el.dataset.recipeId }
        });
        break;
      case 'confirm-run': {
        var cf = topSheet();
        if (!cf || cf.type !== 'confirm' || !cf.run) break;
        var run = cf.run;
        closeAllSheets();
        if (run.action === 'regenerate') {
          var rg = S.regenerateWeek({ includeSpecial: false });
          toast(rg.kept ? '새로 짰어요 · 완료한 ' + rg.kept + '끼는 그대로 뒀어요' : '이번 주 11끼를 냉장고에 맞춰 새로 짰어요');
        } else if (run.action === 'reset-week') {
          S.resetWeek();
          toast('기본 주간 식단으로 되돌렸어요');
        } else if (run.action === 'reset-all') {
          S.resetAll();
          ui.day = todayKey(); ui.editingQtyKey = null;
          toast('모든 데이터를 초기화했어요');
        } else if (run.action === 'delete-recipe') {
          var dr = S.deleteCustomRecipe(run.id);
          if (dr.ok) toast('레시피를 삭제했어요');
        }
        break;
      }

      case 'add-recipe': pushSheet({ type: 'addRecipe' }); break;
      case 'add-grocery': pushSheet({ type: 'addGrocery' }); break;
      case 'add-fridge': pushSheet({ type: 'addFridge' }); break;
      case 'add-ing-row': addIngEditRow(); break;
      case 'remove-ing-row': {
        var row = el.closest('.ing-edit-row');
        if (row) row.parentNode.removeChild(row);
        break;
      }
      case 'submit-fridge': submitAddItem('fridge'); break;
      case 'submit-grocery': submitAddItem('grocery'); break;
      case 'submit-recipe': submitAddRecipe(); break;
      case 'copy-grocery': copyGrocery(); break;
      default: break;
    }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t) return;
    if (t.id === 'toggleHidePantry') {
      S.setHidePantry(t.checked);
    } else if (t.id === 'swapIncludeSpecial') {
      var sh = topSheet();
      if (sh && sh.type === 'swap') {
        sh.includeSpecial = t.checked;
        sh.offset = 0;
        renderSheet();
      }
    }
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.id === 'recipeSearch') {
      ui.search = t.value;
      renderRecipes();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (ui.lightbox) { e.preventDefault(); ui.lightbox = null; renderLightbox(); return; }
      if (ui.sheets.length) { e.preventDefault(); popSheet(); }
      return;
    }
    var t = e.target;
    if (e.key === 'Enter' && t && t.classList && t.classList.contains('qty-input')) {
      e.preventDefault();
      var btn = $('.qty-save');
      if (btn) btn.click();
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && t && t.getAttribute && t.getAttribute('role') === 'button' && t.dataset && t.dataset.action) {
      e.preventDefault();
      t.click();
    }
  });

  /* 사진 로드 실패 시 깨진 아이콘 대신 연한 세이지 플레이스홀더 (캡처 단계) */
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'IMG' && t.classList && t.classList.contains('ph-img')) {
      t.classList.add('img-missing');
    }
  }, true);

  /* ── 시작 ──────────────────────────────────────────── */
  function init() {
    S.init();
    S.subscribe(function () { renderMain(); });
    renderMain();
    setTab('plan');
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* noop */ });
      });
    }
  }

  init();
})();
