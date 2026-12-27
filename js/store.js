/*
 * 오늘의 식탁 — Store (상태 관리 + 재고 순환 엔진)
 * ---------------------------------------------------------------------------
 * 단일 데이터 모델(state)을 이 파일에서만 바꾼다. UI(app.js)는 읽고 표시만 한다.
 *
 * 핵심 순환 4단계
 *  1) 장보기 자동 계산 = (이번 주 아직 요리 완료 안 한 끼니의 필요량 합 − 냉장고 보유량)
 *  2) 구매 체크       → 산 수량만큼 냉장고 입고 / 체크 해제 → 입고했던 수량만큼 정확히 되돌림
 *  3) 레시피 매칭     → 바로 가능 / N개 부족 / 장보기 필요 (fridge × servings 기준)
 *  4) 요리 완료       → 1인분 수량 × 인원수만큼 냉장고 차감 + deducted 스냅샷 / 되돌리기 = 스냅샷 복원
 *
 * 안전장치
 *  - pantry(기본 양념)·생활용품은 재고·차감 계산에서 완전히 분리 (단위 충돌 0)
 *  - 완료한 끼니는 done:true 로 잠금 (이중 차감 원천 차단)
 *  - 인원수·수량 변경은 모두 1인분 기준 수량에서 다시 계산 (누적 오차 없음)
 */
(function (global) {
  'use strict';

  var DATA = global.MEAL_DATA;
  var STORAGE_KEY = 'kayla-meal-plan-v1';
  var STATE_VERSION = 1;
  var DAY_MS = 24 * 60 * 60 * 1000;

  /* 장보기 반올림 단위: 개/모/알 = 0.5, g = 10g */
  var UNIT_STEP = { '개': 0.5, '모': 0.5, '알': 0.5, 'g': 10, '단': 0.5, '컵': 0.25, '팩': 1, '대': 0.5 };
  /* 냉장고 +/− 버튼 한 번에 움직이는 양 */
  var ADJUST_STEP = { '개': 0.5, '모': 0.5, '알': 1, 'g': 100, '단': 1, '컵': 0.25, '팩': 1, '대': 1 };
  var STOCKED_CATS = { '채소': 1, '두부/달걀': 1, '정육/해산물': 1, '곡물/잡곡': 1 };
  var STATUS_RANK = { ready: 0, almost: 1, need: 2 };

  /* ── 기본 사전 인덱스 (읽기 전용) ───────────────────── */
  var BASE_ING = {};
  var BASE_ING_ORDER = [];
  Object.keys(DATA.INGREDIENTS).forEach(function (id) {
    var d = DATA.INGREDIENTS[id];
    BASE_ING[id] = { id: id, name: d.name, zh: d.zh, unit: d.unit, cat: d.cat, pantry: !!d.pantry, freshDays: d.freshDays, custom: false };
    BASE_ING_ORDER.push(id);
  });

  var BASE_RECIPE = {};
  DATA.RECIPES.forEach(function (r) {
    BASE_RECIPE[r.id] = r;
  });

  /* ── 작은 유틸 ─────────────────────────────────────── */
  function nowIso() { return new Date().toISOString(); }
  function round3(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function fmtNum(n) {
    var v = round3(n);
    if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
    return String(Math.round(v * 100) / 100);
  }
  function formatQty(qty, unit) { return fmtNum(qty) + (unit || ''); }
  function stepFor(unit) { return UNIT_STEP[unit] || 1; }
  /* 반올림(올림): 개/모/알 0.5 단위, g 10g 단위 */
  function roundUp(qty, unit) {
    var step = stepFor(unit);
    if (!(qty > 0)) return 0;
    return round3(Math.ceil(qty / step - 1e-9) * step);
  }
  /* 가장 가까운 단위 눈금으로 (최소 한 눈금) */
  function roundQty(qty, unit) {
    var step = stepFor(unit);
    if (!(qty > 0)) return step;
    return round3(Math.max(step, Math.round(qty / step) * step));
  }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function defaultFreshDays(cat) {
    if (cat === '정육/해산물') return 2;
    if (cat === '두부/달걀') return 5;
    if (cat === '곡물/잡곡') return 180;
    if (cat === '기본 양념') return 365;
    if (cat === '생활용품') return 999;
    return 7;
  }

  /* ── 상태 ──────────────────────────────────────────── */
  var state = null;
  var listeners = [];

  function defaultMealSlot(recipeId) {
    return { recipeId: recipeId, done: false, doneAt: null, deducted: null };
  }

  function createDefaultState() {
    var week = {};
    DATA.DAY_KEYS.forEach(function (day) {
      week[day] = {};
      DATA.slotsForDay(day).forEach(function (slot) {
        week[day][slot] = defaultMealSlot(DATA.DEFAULT_WEEK[day][slot]);
      });
    });
    return {
      version: STATE_VERSION,
      servings: 3,
      week: week,
      fridge: {},          // id -> { qty, addedAt }
      purchases: {},       // id -> { kind:'fresh'|'pantry', qty, at }
      groceryQty: {},      // id -> number (사용자가 수정한 실제 구매 수량)
      groceryExtra: [],    // [{ key, ingredientId, name, zh, cat, unit, qty, checked, createdAt }]
      customIngredients: {}, // id -> { name, zh, unit, cat, pantry:false, freshDays, custom:true }
      customRecipes: [],   // 사용자가 직접 추가한 레시피
      favorites: {},       // recipeId -> true
      hidePantry: true,
      purchaseLog: [],     // 최근 입고/되돌림 기록
      updatedAt: null
    };
  }

  function sanitize(raw) {
    var s = createDefaultState();
    if (!raw || typeof raw !== 'object') return s;

    s.servings = clamp(Math.round(Number(raw.servings) || 3), 1, 6);

    /* 주간 식단 — 구조(평일 저녁 / 주말 세 끼)에 맞는 슬롯만 복원 */
    DATA.DAY_KEYS.forEach(function (day) {
      DATA.slotsForDay(day).forEach(function (slot) {
        var m = raw.week && raw.week[day] && raw.week[day][slot];
        if (m && m.recipeId && (BASE_RECIPE[m.recipeId] || (raw.customRecipes || []).some(function (r) { return r.id === m.recipeId; }))) {
          s.week[day][slot] = {
            recipeId: m.recipeId,
            done: !!m.done,
            doneAt: m.doneAt || null,
            deducted: Array.isArray(m.deducted) ? m.deducted : null
          };
        }
      });
    });

    /* 사용자 재료 */
    if (raw.customIngredients && typeof raw.customIngredients === 'object') {
      Object.keys(raw.customIngredients).forEach(function (id) {
        var d = raw.customIngredients[id];
        if (!d || !d.name) return;
        s.customIngredients[id] = {
          name: String(d.name), zh: String(d.zh || d.name),
          unit: DATA.UNITS.indexOf(d.unit) !== -1 ? d.unit : '개',
          cat: DATA.CATEGORIES.indexOf(d.cat) !== -1 ? d.cat : '채소',
          pantry: !!d.pantry, freshDays: Number(d.freshDays) || defaultFreshDays(d.cat),
          custom: true
        };
      });
    }

    /* 사용자 레시피 */
    if (Array.isArray(raw.customRecipes)) {
      raw.customRecipes.forEach(function (r) {
        if (!r || !r.id || !r.title || !Array.isArray(r.ingredients)) return;
        var recipe = normalizeCustomRecipe(r);
        if (recipe) s.customRecipes.push(recipe);
      });
    }

    function ingExists(id) { return !!BASE_ING[id] || !!s.customIngredients[id]; }
    function isStockedMeta(meta) { return meta && !meta.pantry && !!STOCKED_CATS[meta.cat]; }
    function metaOf(id) { return s.customIngredients[id] ? Object.assign({ id: id, custom: true }, s.customIngredients[id]) : BASE_ING[id]; }

    /* 냉장고 — 재고 추적 대상(신선·곡물)만 복원 */
    if (raw.fridge && typeof raw.fridge === 'object') {
      Object.keys(raw.fridge).forEach(function (id) {
        var e = raw.fridge[id];
        var meta = metaOf(id);
        if (!e || !meta || !isStockedMeta(meta)) return;
        var qty = round3(e.qty);
        if (!(qty > 0)) return;
        var t = Date.parse(e.addedAt);
        s.fridge[id] = { qty: qty, addedAt: isNaN(t) ? nowIso() : new Date(t).toISOString() };
      });
    }

    /* 구매 체크 */
    if (raw.purchases && typeof raw.purchases === 'object') {
      Object.keys(raw.purchases).forEach(function (id) {
        var p = raw.purchases[id];
        var meta = metaOf(id);
        if (!p || !meta) return;
        if (p.kind === 'pantry' || meta.pantry || !isStockedMeta(meta)) {
          s.purchases[id] = { kind: 'pantry', qty: null, at: p.at || nowIso() };
        } else {
          var q = round3(p.qty);
          if (!(q > 0)) return;
          s.purchases[id] = { kind: 'fresh', qty: q, at: p.at || nowIso() };
        }
      });
    }

    /* 수정한 구매 수량 */
    if (raw.groceryQty && typeof raw.groceryQty === 'object') {
      Object.keys(raw.groceryQty).forEach(function (id) {
        var q = round3(raw.groceryQty[id]);
        if (metaOf(id) && q > 0) s.groceryQty[id] = q;
      });
    }

    /* 장보기 직접 추가 */
    if (Array.isArray(raw.groceryExtra)) {
      raw.groceryExtra.forEach(function (x) {
        if (!x || !x.key) return;
        var linked = x.ingredientId && metaOf(x.ingredientId) ? x.ingredientId : null;
        if (!linked && !x.name) return;
        s.groceryExtra.push({
          key: String(x.key), ingredientId: linked,
          name: String(x.name || ''), zh: String(x.zh || ''),
          cat: DATA.CATEGORIES.indexOf(x.cat) !== -1 ? x.cat : '채소',
          unit: DATA.UNITS.indexOf(x.unit) !== -1 ? x.unit : '개',
          qty: round3(x.qty) > 0 ? round3(x.qty) : 1,
          checked: !!x.checked, createdAt: x.createdAt || nowIso()
        });
      });
    }

    if (raw.favorites && typeof raw.favorites === 'object') {
      Object.keys(raw.favorites).forEach(function (id) { if (raw.favorites[id]) s.favorites[id] = true; });
    }
    s.hidePantry = raw.hidePantry !== false;
    if (Array.isArray(raw.purchaseLog)) s.purchaseLog = raw.purchaseLog.slice(-300);
    s.updatedAt = raw.updatedAt || null;
    return s;
  }

  function normalizeCustomRecipe(r) {
    var mealTypes = Array.isArray(r.mealTypes) ? r.mealTypes.filter(function (t) { return DATA.SLOT_KEYS.indexOf(t) !== -1; }) : [];
    if (!mealTypes.length) return null;
    /* 규칙: 점심(lunch) 메뉴는 저녁(dinner) 옵션에서도 고를 수 있게 항상 함께 가진다 */
    if (mealTypes.indexOf('lunch') !== -1 && mealTypes.indexOf('dinner') === -1) mealTypes.push('dinner');
    var ingredients = [];
    (r.ingredients || []).forEach(function (ri) {
      if (!ri || !ri.id) return;
      ingredients.push({ id: String(ri.id), qtyPerPerson: round3(ri.qtyPerPerson) > 0 ? round3(ri.qtyPerPerson) : 0, note: ri.note ? String(ri.note) : undefined });
    });
    if (!ingredients.length) return null;
    var benefits = Array.isArray(r.benefits) ? r.benefits.filter(function (b) { return ['열기↓', '습기↓', '소화 편함'].indexOf(b) !== -1; }) : [];
    var tags = Array.isArray(r.tags) ? r.tags.slice() : [];
    benefits.forEach(function (b) { if (tags.indexOf(b) === -1) tags.push(b); });
    var timeMin = clamp(Math.round(Number(r.timeMin) || 15), 1, 240);
    if (timeMin <= 15 && tags.indexOf('15분') === -1) tags.push('15분');
    return {
      id: String(r.id), title: String(r.title), mealTypes: mealTypes, tags: tags, timeMin: timeMin,
      special: !!r.special, benefits: benefits, ingredients: ingredients,
      steps: Array.isArray(r.steps) ? r.steps.map(String).filter(Boolean) : [],
      tip: String(r.tip || ''), custom: true
    };
  }

  function load() {
    var raw = null;
    try { raw = JSON.parse(global.localStorage.getItem(STORAGE_KEY)); } catch (e) { raw = null; }
    return sanitize(raw);
  }

  function persist() {
    state.updatedAt = nowIso();
    try { global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* 저장소 없음 */ }
  }

  function emit(reason) {
    listeners.forEach(function (fn) {
      try { fn(reason); } catch (e) { if (global.console) console.error(e); }
    });
  }

  function commit(reason) {
    persist();
    emit(reason);
  }

  /* ── 사전 조회 ─────────────────────────────────────── */
  function getIngredient(id) {
    if (state && state.customIngredients[id]) {
      var d = state.customIngredients[id];
      return { id: id, name: d.name, zh: d.zh, unit: d.unit, cat: d.cat, pantry: !!d.pantry, freshDays: d.freshDays, custom: true };
    }
    return BASE_ING[id] || null;
  }
  function getAllIngredients() {
    var list = BASE_ING_ORDER.map(getIngredient);
    Object.keys(state.customIngredients).forEach(function (id) { list.push(getIngredient(id)); });
    return list;
  }
  function isStocked(meta) {
    return !!(meta && !meta.pantry && STOCKED_CATS[meta.cat]);
  }
  function getAllRecipes() {
    return DATA.RECIPES.concat(state.customRecipes);
  }
  function findRecipe(id) {
    if (BASE_RECIPE[id]) return BASE_RECIPE[id];
    for (var i = 0; i < state.customRecipes.length; i++) if (state.customRecipes[i].id === id) return state.customRecipes[i];
    return null;
  }
  function findIngredientByName(q) {
    if (!q) return null;
    var key = String(q).trim().toLowerCase();
    if (!key) return null;
    var all = getAllIngredients();
    var hit = null;
    for (var i = 0; i < all.length; i++) {
      if (all[i].name.toLowerCase() === key || (all[i].zh || '').toLowerCase() === key) { hit = all[i]; break; }
    }
    return hit;
  }

  /* ── 끼니 ─────────────────────────────────────────── */
  function getMeal(day, slot) {
    if (!state || !state.week[day]) return null;
    return state.week[day][slot] || null;
  }
  function getWeekMeals() {
    var out = [];
    DATA.DAY_KEYS.forEach(function (day) {
      data_slots(day).forEach(function (slot) {
        var m = state.week[day][slot];
        if (!m) return;
        out.push({ day: day, slot: slot, meal: m, recipe: findRecipe(m.recipeId) });
      });
    });
    return out;
  }
  function data_slots(day) { return DATA.slotsForDay(day); }
  function getProgress() {
    var total = 0, done = 0;
    getWeekMeals().forEach(function (w) { total++; if (w.meal.done) done++; });
    return { total: total, done: done };
  }

  /* ── 냉장고 내부 연산 (commit 없음) ─────────────────── */
  function _fridgeAdd(id, qty) {
    var meta = getIngredient(id);
    if (!isStocked(meta)) return false;
    qty = round3(qty);
    if (!(qty > 0)) return false;
    var cur = state.fridge[id];
    state.fridge[id] = { qty: round3((cur ? cur.qty : 0) + qty), addedAt: nowIso() };
    return true;
  }
  function _fridgeSubtract(id, qty) {
    qty = round3(qty);
    if (!(qty > 0)) return 0;
    var cur = state.fridge[id];
    if (!cur) return 0;
    var take = round3(Math.min(cur.qty, qty));
    var left = round3(cur.qty - take);
    if (left <= 0.0001) delete state.fridge[id];
    else cur.qty = left;
    return take;
  }
  function _log(entry) {
    state.purchaseLog.push(Object.assign({ at: nowIso() }, entry));
    if (state.purchaseLog.length > 300) state.purchaseLog = state.purchaseLog.slice(-300);
  }

  /* ── 필요량 · 장보기 ───────────────────────────────── */
  /* 이번 주 아직 요리 완료 안 한 끼니의 재료별 필요량 합 (1인분 수량 × 인원수) */
  function computeNeeds() {
    var needs = {};
    getWeekMeals().forEach(function (w) {
      if (w.meal.done || !w.recipe) return;
      w.recipe.ingredients.forEach(function (ri) {
        var meta = getIngredient(ri.id);
        if (!isStocked(meta)) return;
        needs[ri.id] = round3((needs[ri.id] || 0) + ri.qtyPerPerson * state.servings);
      });
    });
    return needs;
  }

  function computePantryUsed() {
    var seen = {}, order = [];
    getWeekMeals().forEach(function (w) {
      if (w.meal.done || !w.recipe) return;
      w.recipe.ingredients.forEach(function (ri) {
        if (seen[ri.id]) return;
        var meta = getIngredient(ri.id);
        if (meta && meta.pantry) { seen[ri.id] = 1; order.push(ri.id); }
      });
    });
    return order;
  }

  function getGrocery() {
    var needs = computeNeeds();
    var ids = [];
    var seen = {};
    getWeekMeals().forEach(function (w) {
      if (!w.recipe) return;
      w.recipe.ingredients.forEach(function (ri) {
        if (seen[ri.id]) return;
        seen[ri.id] = 1;
        ids.push(ri.id);
      });
    });
    Object.keys(state.purchases).forEach(function (id) {
      if (!seen[id]) { seen[id] = 1; ids.push(id); }
    });

    var fresh = [];
    ids.forEach(function (id) {
      var meta = getIngredient(id);
      if (!isStocked(meta)) return;
      var need = round3(needs[id] || 0);
      var have = state.fridge[id] ? round3(state.fridge[id].qty) : 0;
      var remaining = round3(need - have);
      var suggested = remaining > 0.0001 ? roundUp(remaining, meta.unit) : 0;
      var purchase = state.purchases[id] && state.purchases[id].kind === 'fresh' ? state.purchases[id] : null;
      var override = typeof state.groceryQty[id] === 'number' ? state.groceryQty[id] : null;
      if (!purchase && suggested <= 0) return; /* 지금은 살 필요 없는 재료 */
      var qty = purchase ? purchase.qty : (override != null ? override : suggested);
      fresh.push({
        kind: 'fresh', key: id, id: id, name: meta.name, zh: meta.zh, unit: meta.unit, cat: meta.cat,
        need: need, have: have, remaining: remaining > 0 ? remaining : 0,
        suggested: suggested, override: override, qty: qty,
        checked: !!purchase, purchasedQty: purchase ? purchase.qty : null,
        moreNeeded: purchase && remaining > 0.0001 ? roundUp(remaining, meta.unit) : 0,
        stocked: true,
        adjustStep: ADJUST_STEP[meta.unit] || 0.5
      });
    });

    var pantry = computePantryUsed().map(function (id) {
      var meta = getIngredient(id);
      var purchase = state.purchases[id] && state.purchases[id].kind === 'pantry' ? state.purchases[id] : null;
      return {
        kind: 'pantry', key: id, id: id, name: meta.name, zh: meta.zh, unit: meta.unit, cat: '기본 양념',
        qty: null, qtyText: '적당량', checked: !!purchase, stocked: false
      };
    });

    var extra = state.groceryExtra.map(function (x) {
      var meta = x.ingredientId ? getIngredient(x.ingredientId) : null;
      var unit = meta ? meta.unit : x.unit;
      return {
        kind: 'extra', key: x.key, id: x.ingredientId || null,
        name: meta ? meta.name : x.name, zh: meta ? meta.zh : (x.zh || ''),
        cat: meta ? meta.cat : x.cat, unit: unit,
        qty: x.qty, qtyText: (meta && meta.pantry) ? '적당량' : null,
        checked: !!x.checked, stocked: meta ? isStocked(meta) : false,
        adjustStep: ADJUST_STEP[unit] || 0.5
      };
    });

    return { fresh: fresh, pantry: pantry, extra: extra, needs: needs };
  }

  function getGroceryGroups(opts) {
    opts = opts || {};
    var hidePantry = opts.hidePantry != null ? opts.hidePantry : state.hidePantry;
    var g = getGrocery();
    var groups = [];
    DATA.CATEGORIES.forEach(function (cat) {
      var items = [];
      g.fresh.forEach(function (it) { if (it.cat === cat && !it.checked) items.push(it); });
      g.extra.forEach(function (it) { if (it.cat === cat && !it.checked) items.push(it); });
      if (cat === '기본 양념' && !hidePantry) g.pantry.forEach(function (it) { if (!it.checked) items.push(it); });
      g.fresh.forEach(function (it) { if (it.cat === cat && it.checked) items.push(it); });
      g.extra.forEach(function (it) { if (it.cat === cat && it.checked) items.push(it); });
      if (cat === '기본 양념' && !hidePantry) g.pantry.forEach(function (it) { if (it.checked) items.push(it); });
      if (items.length) groups.push({ cat: cat, items: items });
    });
    return groups;
  }

  /* ── 2단계: 구매 체크 → 입고 / 체크 해제 → 되돌림 ───── */
  function togglePurchase(id) {
    var meta = getIngredient(id);
    if (!meta) return { ok: false, reason: 'unknown' };
    if (meta.pantry) return togglePantry(id);
    if (!isStocked(meta)) return { ok: false, reason: 'not-stocked' };

    var existing = state.purchases[id];
    if (existing && existing.kind === 'fresh') {
      _fridgeSubtract(id, existing.qty);
      delete state.purchases[id];
      _log({ type: 'purchase-undo', id: id, qty: existing.qty });
      commit('purchase');
      return { ok: true, action: 'unchecked', id: id, qty: existing.qty, name: meta.name, zh: meta.zh, unit: meta.unit };
    }

    var g = getGrocery();
    var item = null;
    for (var i = 0; i < g.fresh.length; i++) if (g.fresh[i].id === id) { item = g.fresh[i]; break; }
    if (!item) return { ok: false, reason: 'nothing-needed' };
    var qty = item.override != null ? item.override : item.suggested;
    if (!(qty > 0)) return { ok: false, reason: 'nothing-needed' };

    _fridgeAdd(id, qty);
    state.purchases[id] = { kind: 'fresh', qty: round3(qty), at: nowIso() };
    _log({ type: 'purchase', id: id, qty: round3(qty) });
    commit('purchase');
    return { ok: true, action: 'checked', id: id, qty: round3(qty), name: meta.name, zh: meta.zh, unit: meta.unit };
  }

  function togglePantry(id) {
    var meta = getIngredient(id);
    if (!meta) return { ok: false, reason: 'unknown' };
    var existing = state.purchases[id];
    if (existing) {
      delete state.purchases[id];
      commit('purchase');
      return { ok: true, action: 'unchecked', id: id, pantry: true, name: meta.name, zh: meta.zh };
    }
    state.purchases[id] = { kind: 'pantry', qty: null, at: nowIso() };
    commit('purchase');
    return { ok: true, action: 'checked', id: id, pantry: true, name: meta.name, zh: meta.zh };
  }

  /* 실제 구매 수량 수정 — 체크 전이면 다음 입고 수량에, 체크 후면 냉장고에 차이만큼 반영 */
  function setGroceryQty(id, newQty) {
    var meta = getIngredient(id);
    if (!meta || !isStocked(meta)) return { ok: false, reason: 'not-stocked' };
    newQty = Number(newQty);
    if (!isFinite(newQty) || newQty <= 0) return { ok: false, reason: 'invalid' };
    newQty = roundQty(newQty, meta.unit);

    var purchase = state.purchases[id] && state.purchases[id].kind === 'fresh' ? state.purchases[id] : null;
    if (purchase) {
      var delta = round3(newQty - purchase.qty);
      if (delta > 0) _fridgeAdd(id, delta);
      else if (delta < 0) _fridgeSubtract(id, -delta);
      purchase.qty = newQty;
      _log({ type: 'purchase-qty', id: id, qty: newQty });
    }

    var needs = computeNeeds();
    var need = round3(needs[id] || 0);
    var have = state.fridge[id] ? state.fridge[id].qty : 0;
    var rem = round3(need - have);
    var suggested = rem > 0.0001 ? roundUp(rem, meta.unit) : 0;
    if (Math.abs(suggested - newQty) < 0.0001) delete state.groceryQty[id];
    else state.groceryQty[id] = newQty;

    commit('grocery-qty');
    return { ok: true, id: id, qty: newQty, checked: !!purchase };
  }

  /* ── 냉장고 직접 관리 ──────────────────────────────── */
  function addFridge(id, qty) {
    var meta = getIngredient(id);
    if (!meta) return { ok: false, reason: 'unknown' };
    if (!isStocked(meta)) return { ok: false, reason: 'not-stocked' };
    qty = Number(qty);
    if (!isFinite(qty) || qty <= 0) return { ok: false, reason: 'invalid' };
    qty = round3(qty);
    _fridgeAdd(id, qty);
    _log({ type: 'fridge-add', id: id, qty: qty });
    commit('fridge');
    return { ok: true, id: id, qty: qty, name: meta.name, zh: meta.zh, unit: meta.unit };
  }

  function adjustFridge(id, delta) {
    var meta = getIngredient(id);
    if (!meta) return { ok: false };
    var cur = state.fridge[id];
    if (!cur) return { ok: false, reason: 'empty' };
    var next = round3(cur.qty + Number(delta));
    if (next <= 0.0001) delete state.fridge[id];
    else cur.qty = next;
    commit('fridge');
    return { ok: true, id: id, qty: next > 0 ? next : 0 };
  }

  function removeFridge(id) {
    if (!state.fridge[id]) return { ok: false };
    var meta = getIngredient(id);
    delete state.fridge[id];
    _log({ type: 'fridge-remove', id: id });
    commit('fridge');
    return { ok: true, id: id, name: meta ? meta.name : id };
  }

  function addCustomIngredient(input) {
    input = input || {};
    var name = String(input.name || '').trim();
    if (!name) return { ok: false, reason: 'name' };
    var existing = findIngredientByName(name) || (input.zh ? findIngredientByName(input.zh) : null);
    if (existing) return { ok: true, id: existing.id, ingredient: existing, reused: true };
    var unit = DATA.UNITS.indexOf(input.unit) !== -1 ? input.unit : '개';
    var cat = DATA.CATEGORIES.indexOf(input.cat) !== -1 ? input.cat : '채소';
    var id = 'ci_' + Date.now().toString(36) + Math.floor(Math.random() * 1000);
    state.customIngredients[id] = {
      name: name, zh: String(input.zh || '').trim() || name, unit: unit, cat: cat,
      pantry: false, freshDays: Number(input.freshDays) || defaultFreshDays(cat), custom: true
    };
    commit('custom-ingredient');
    return { ok: true, id: id, ingredient: getIngredient(id), reused: false };
  }

  function getFridgeItems() {
    var items = [];
    Object.keys(state.fridge).forEach(function (id) {
      var meta = getIngredient(id);
      if (!meta) return;
      var entry = state.fridge[id];
      var t = new Date(entry.addedAt).getTime();
      var days = Math.max(0, Math.floor((Date.now() - (isNaN(t) ? Date.now() : t)) / DAY_MS));
      var freshDays = meta.freshDays || 7;
      var fresh = days < freshDays;
      items.push({
        id: id, name: meta.name, zh: meta.zh, unit: meta.unit, cat: meta.cat, qty: entry.qty,
        addedAt: entry.addedAt, days: days, freshDays: freshDays, fresh: fresh,
        statusText: fresh ? ('D+' + days + ' · 신선') : '빨리 쓰기',
        adjustStep: ADJUST_STEP[meta.unit] || 0.5
      });
    });
    items.sort(function (a, b) {
      if (a.fresh !== b.fresh) return a.fresh ? 1 : -1; /* 빨리 쓰기 먼저 */
      var ra = a.days / a.freshDays, rb = b.days / b.freshDays;
      if (Math.abs(rb - ra) > 1e-9) return rb - ra;
      return new Date(a.addedAt) - new Date(b.addedAt);
    });
    return items;
  }

  /* ── 3단계: 레시피 매칭 ────────────────────────────── */
  function matchRecipe(recipe, servingsOverride) {
    var servings = servingsOverride || state.servings;
    var matched = [], missing = [], pantry = [];
    recipe.ingredients.forEach(function (ri) {
      var meta = getIngredient(ri.id);
      if (!meta) return;
      if (!isStocked(meta)) {
        pantry.push({ id: ri.id, name: meta.name, zh: meta.zh, note: ri.note || (meta.pantry ? '적당량' : '') });
        return;
      }
      var need = round3(ri.qtyPerPerson * servings);
      var entry = state.fridge[ri.id];
      var have = entry ? round3(entry.qty) : 0;
      var row = { id: ri.id, name: meta.name, zh: meta.zh, unit: meta.unit, need: need, have: have };
      if (have >= need - 0.0001) {
        row.short = 0;
        matched.push(row);
      } else {
        row.short = round3(need - have);
        missing.push(row);
      }
    });
    var status = missing.length === 0 ? 'ready' : (missing.length === 1 ? 'almost' : 'need');
    return { status: status, matched: matched, missing: missing, pantry: pantry, total: matched.length + missing.length, haveCount: matched.length };
  }

  /* ── 4단계: 요리 완료 → 차감 / 되돌리기 ────────────── */
  function completeMeal(day, slot) {
    var meal = getMeal(day, slot);
    if (!meal) return { ok: false, reason: 'no-meal' };
    if (meal.done) return { ok: false, reason: 'already-done' }; /* 이중 차감 원천 차단 */
    var recipe = findRecipe(meal.recipeId);
    if (!recipe) return { ok: false, reason: 'no-recipe' };

    var deducted = [];
    recipe.ingredients.forEach(function (ri) {
      var meta = getIngredient(ri.id);
      if (!isStocked(meta)) return;
      var entry = state.fridge[ri.id];
      if (!entry) return;
      var need = round3(ri.qtyPerPerson * state.servings);
      var take = round3(Math.min(entry.qty, need));
      if (!(take > 0)) return;
      var prevAddedAt = entry.addedAt;
      _fridgeSubtract(ri.id, take);
      deducted.push({ id: ri.id, qty: take, need: need, prevAddedAt: prevAddedAt });
    });

    meal.done = true;
    meal.doneAt = nowIso();
    meal.deducted = deducted;
    _log({ type: 'cook-done', day: day, slot: slot, recipeId: recipe.id, items: deducted.length });
    commit('meal-done');

    return {
      ok: true, day: day, slot: slot, recipeTitle: recipe.title,
      deducted: deducted.map(function (d) {
        var m = getIngredient(d.id);
        return { id: d.id, name: m.name, zh: m.zh, unit: m.unit, qty: d.qty };
      })
    };
  }

  function undoMeal(day, slot) {
    var meal = getMeal(day, slot);
    if (!meal || !meal.done) return { ok: false, reason: 'not-done' };
    var restored = [];
    (meal.deducted || []).forEach(function (d) {
      if (!(d.qty > 0)) return;
      var meta = getIngredient(d.id);
      if (!isStocked(meta)) return;
      var cur = state.fridge[d.id];
      if (cur) cur.qty = round3(cur.qty + d.qty);
      else state.fridge[d.id] = { qty: round3(d.qty), addedAt: d.prevAddedAt || nowIso() };
      restored.push({ id: d.id, qty: d.qty });
    });
    meal.done = false;
    meal.doneAt = null;
    meal.deducted = null;
    _log({ type: 'cook-undo', day: day, slot: slot });
    commit('meal-undo');
    return { ok: true, restored: restored };
  }

  function swapMeal(day, slot, recipeId) {
    var meal = getMeal(day, slot);
    if (!meal) return { ok: false, reason: 'no-meal' };
    if (meal.done) return { ok: false, reason: 'done' };
    var recipe = findRecipe(recipeId);
    if (!recipe) return { ok: false, reason: 'no-recipe' };
    meal.recipeId = recipeId;
    meal.done = false; meal.doneAt = null; meal.deducted = null;
    commit('swap');
    return { ok: true, day: day, slot: slot, recipeId: recipeId, title: recipe.title };
  }

  function getSwapCandidates(day, slot, opts) {
    opts = opts || {};
    var includeSpecial = !!opts.includeSpecial;
    var offset = Number(opts.offset) || 0;
    var limit = Number(opts.limit) || 5;
    var meal = getMeal(day, slot);
    if (!meal) return { items: [], total: 0, offset: 0, nextOffset: 0, hasMore: false };

    var usedSameSlot = {}, usedAny = {};
    getWeekMeals().forEach(function (w) {
      if (w.day === day && w.slot === slot) return;
      usedAny[w.meal.recipeId] = (usedAny[w.meal.recipeId] || 0) + 1;
      if (w.slot === slot) usedSameSlot[w.meal.recipeId] = true;
    });

    var pool = getAllRecipes().filter(function (r) {
      if (r.id === meal.recipeId) return false;
      if (r.special && !includeSpecial) return false;
      return r.mealTypes.indexOf(slot) !== -1;
    });

    var scored = pool.map(function (r) {
      var match = matchRecipe(r);
      return { recipe: r, match: match, usedSameSlot: !!usedSameSlot[r.id], usedCount: usedAny[r.id] || 0 };
    });

    scored.sort(function (a, b) {
      var ra = STATUS_RANK[a.match.status], rb = STATUS_RANK[b.match.status];
      if (ra !== rb) return ra - rb;
      if (a.match.missing.length !== b.match.missing.length) return a.match.missing.length - b.match.missing.length;
      if (a.match.matched.length !== b.match.matched.length) return b.match.matched.length - a.match.matched.length;
      if (a.usedSameSlot !== b.usedSameSlot) return a.usedSameSlot ? 1 : -1;
      if (a.recipe.special !== b.recipe.special) return a.recipe.special ? 1 : -1;
      return 0;
    });

    var total = scored.length;
    var start = total > 0 ? ((offset % total) + total) % total : 0;
    var items = [];
    for (var i = 0; i < Math.min(limit, total); i++) items.push(scored[(start + i) % total]);
    return {
      items: items, total: total, offset: start, nextOffset: total > 0 ? (start + limit) % total : 0,
      hasMore: total > limit, includeSpecial: includeSpecial
    };
  }

  /* 🔀 이번 주 새로 짜기 — 완료한 끼니는 그대로, 나머지 11끼 슬롯만 냉장고 우선으로 새로 추천 (별식 기본 제외) */
  function regenerateWeek(opts) {
    opts = opts || {};
    var includeSpecial = !!opts.includeSpecial;
    var pools = {};
    function poolFor(slot) {
      if (!pools[slot]) {
        pools[slot] = shuffle(getAllRecipes().filter(function (r) {
          if (r.special && !includeSpecial) return false;
          return r.mealTypes.indexOf(slot) !== -1;
        }));
      }
      return pools[slot];
    }
    var used = {};
    getWeekMeals().forEach(function (w) { if (w.meal.done) used[w.meal.recipeId] = (used[w.meal.recipeId] || 0) + 1; });

    var changed = 0, kept = 0;
    DATA.DAY_KEYS.forEach(function (day) {
      DATA.slotsForDay(day).forEach(function (slot) {
        var meal = state.week[day][slot];
        if (!meal) return;
        if (meal.done) { kept++; return; }
        var pool = poolFor(slot);
        if (!pool.length) return;
        var scored = pool.map(function (r, i) {
          var m = matchRecipe(r);
          return { r: r, i: i, used: used[r.id] || 0, rank: STATUS_RANK[m.status], matched: m.matched.length };
        });
        scored.sort(function (a, b) {
          if (a.used !== b.used) return a.used - b.used;           /* 이번 주에 안 쓴 메뉴 우선 */
          if (a.rank !== b.rank) return a.rank - b.rank;           /* 바로 가능 → 부족 적은 순 */
          if (a.matched !== b.matched) return b.matched - a.matched;
          return a.i - b.i;                                        /* 섞인 순서 = 무작위 */
        });
        var pick = scored[0].r;
        if (meal.recipeId !== pick.id) changed++;
        meal.recipeId = pick.id;
        meal.done = false; meal.doneAt = null; meal.deducted = null;
        used[pick.id] = (used[pick.id] || 0) + 1;
      });
    });
    commit('regenerate');
    return { ok: true, changed: changed, kept: kept };
  }

  function setServings(n) {
    n = clamp(Math.round(Number(n) || 3), 1, 6);
    if (n === state.servings) return { ok: true, servings: n, changed: false };
    state.servings = n;
    commit('servings');
    return { ok: true, servings: n, changed: true };
  }

  function toggleFavorite(recipeId) {
    if (state.favorites[recipeId]) delete state.favorites[recipeId];
    else state.favorites[recipeId] = true;
    commit('favorite');
    return { ok: true, favorite: !!state.favorites[recipeId] };
  }

  function setHidePantry(v) {
    state.hidePantry = !!v;
    commit('hide-pantry');
    return { ok: true, hidePantry: state.hidePantry };
  }

  /* ── 사용자 레시피 ─────────────────────────────────── */
  function addCustomRecipe(input) {
    input = input || {};
    var title = String(input.title || '').trim();
    if (!title) return { ok: false, reason: 'title' };
    var recipe = normalizeCustomRecipe({
      id: 'cr_' + Date.now().toString(36) + Math.floor(Math.random() * 1000),
      title: title,
      mealTypes: input.mealTypes,
      timeMin: input.timeMin,
      benefits: input.benefits,
      tags: input.tags,
      ingredients: input.ingredients,
      steps: input.steps,
      tip: input.tip
    });
    if (!recipe) return { ok: false, reason: 'ingredients-or-mealtype' };
    recipe.custom = true;
    state.customRecipes.push(recipe);
    commit('custom-recipe');
    return { ok: true, recipe: recipe };
  }

  function deleteCustomRecipe(id) {
    var before = state.customRecipes.length;
    state.customRecipes = state.customRecipes.filter(function (r) { return r.id !== id; });
    if (state.customRecipes.length === before) return { ok: false };
    DATA.DAY_KEYS.forEach(function (day) {
      DATA.slotsForDay(day).forEach(function (slot) {
        var m = state.week[day][slot];
        if (m && m.recipeId === id) state.week[day][slot] = defaultMealSlot(DATA.DEFAULT_WEEK[day][slot]);
      });
    });
    delete state.favorites[id];
    commit('custom-recipe');
    return { ok: true };
  }

  /* ── 장보기 직접 추가 ──────────────────────────────── */
  function addGroceryExtra(input) {
    input = input || {};
    var x = {
      key: 'x_' + Date.now().toString(36) + Math.floor(Math.random() * 1000),
      ingredientId: null, name: '', zh: '', cat: '채소', unit: '개', qty: 1, checked: false, createdAt: nowIso()
    };
    if (input.ingredientId) {
      var meta = getIngredient(input.ingredientId);
      if (!meta) return { ok: false, reason: 'unknown' };
      x.ingredientId = meta.id; x.name = meta.name; x.zh = meta.zh; x.cat = meta.cat; x.unit = meta.unit;
    } else {
      x.name = String(input.name || '').trim();
      if (!x.name) return { ok: false, reason: 'name' };
      x.zh = String(input.zh || '').trim();
      x.cat = DATA.CATEGORIES.indexOf(input.cat) !== -1 ? input.cat : '채소';
      x.unit = DATA.UNITS.indexOf(input.unit) !== -1 ? input.unit : '개';
    }
    var qty = Number(input.qty);
    x.qty = (isFinite(qty) && qty > 0) ? round3(qty) : 1;
    state.groceryExtra.push(x);
    commit('grocery-extra');
    return { ok: true, extra: x };
  }

  function _findExtra(key) {
    for (var i = 0; i < state.groceryExtra.length; i++) if (state.groceryExtra[i].key === key) return state.groceryExtra[i];
    return null;
  }
  function toggleGroceryExtra(key) {
    var x = _findExtra(key);
    if (!x) return { ok: false };
    var meta = x.ingredientId ? getIngredient(x.ingredientId) : null;
    if (!x.checked) {
      if (meta && isStocked(meta)) _fridgeAdd(meta.id, x.qty);
      x.checked = true;
      commit('grocery-extra');
      return { ok: true, action: 'checked', extra: x };
    }
    if (meta && isStocked(meta)) _fridgeSubtract(meta.id, x.qty);
    x.checked = false;
    commit('grocery-extra');
    return { ok: true, action: 'unchecked', extra: x };
  }
  function setGroceryExtraQty(key, qty) {
    var x = _findExtra(key);
    if (!x) return { ok: false };
    qty = Number(qty);
    if (!isFinite(qty) || qty <= 0) return { ok: false };
    qty = round3(qty);
    var meta = x.ingredientId ? getIngredient(x.ingredientId) : null;
    if (x.checked && meta && isStocked(meta)) {
      var delta = round3(qty - x.qty);
      if (delta > 0) _fridgeAdd(meta.id, delta);
      else if (delta < 0) _fridgeSubtract(meta.id, -delta);
    }
    x.qty = qty;
    commit('grocery-extra');
    return { ok: true, key: key, qty: qty };
  }
  function removeGroceryExtra(key) {
    var x = _findExtra(key);
    if (!x) return { ok: false };
    var meta = x.ingredientId ? getIngredient(x.ingredientId) : null;
    if (x.checked && meta && isStocked(meta)) _fridgeSubtract(meta.id, x.qty);
    state.groceryExtra = state.groceryExtra.filter(function (e) { return e.key !== key; });
    commit('grocery-extra');
    return { ok: true };
  }

  /* ── 텍스트 복사 (딩동·허마 검색용 중문 포함) ───────── */
  function buildShareText() {
    var progress = getProgress();
    var groups = getGroceryGroups({ hidePantry: state.hidePantry });
    var lines = ['🛒 오늘의 식탁 장보기 (' + state.servings + '인분 · ' + progress.total + '끼)'];
    groups.forEach(function (g) {
      lines.push('');
      lines.push('[' + g.cat + ']');
      g.items.forEach(function (it) {
        var mark = it.checked ? '✓' : '□';
        var zh = it.zh ? ' ' + it.zh : '';
        var qtyText = it.kind === 'pantry' ? '적당량' : formatQty(it.qty, it.unit);
        lines.push(mark + ' ' + it.name + zh + ' — ' + qtyText);
      });
    });
    return lines.join('\n');
  }

  function resetWeek() {
    DATA.DAY_KEYS.forEach(function (day) {
      DATA.slotsForDay(day).forEach(function (slot) {
        state.week[day][slot] = defaultMealSlot(DATA.DEFAULT_WEEK[day][slot]);
      });
    });
    commit('reset-week');
    return { ok: true };
  }

  function resetAll() {
    state = createDefaultState();
    commit('reset-all');
    return { ok: true };
  }

  function init() {
    state = load();
    return state;
  }

  function subscribe(fn) {
    listeners.push(fn);
    return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
  }

  global.MealStore = {
    STORAGE_KEY: STORAGE_KEY,
    init: init,
    subscribe: subscribe,
    getState: function () { return state; },
    saveNow: persist,

    getIngredient: getIngredient,
    getAllIngredients: getAllIngredients,
    findIngredientByName: findIngredientByName,
    isStocked: isStocked,
    getAllRecipes: getAllRecipes,
    findRecipe: findRecipe,

    roundUp: roundUp,
    roundQty: roundQty,
    formatQty: formatQty,
    unitStep: stepFor,
    adjustStepFor: function (unit) { return ADJUST_STEP[unit] || 0.5; },

    getMeal: getMeal,
    getWeekMeals: getWeekMeals,
    getProgress: getProgress,

    matchRecipe: matchRecipe,
    computeNeeds: computeNeeds,
    getGrocery: getGrocery,
    getGroceryGroups: getGroceryGroups,
    getFridgeItems: getFridgeItems,

    togglePurchase: togglePurchase,
    togglePantry: togglePantry,
    setGroceryQty: setGroceryQty,
    addFridge: addFridge,
    adjustFridge: adjustFridge,
    removeFridge: removeFridge,
    addCustomIngredient: addCustomIngredient,

    completeMeal: completeMeal,
    undoMeal: undoMeal,
    swapMeal: swapMeal,
    getSwapCandidates: getSwapCandidates,
    regenerateWeek: regenerateWeek,
    setServings: setServings,
    toggleFavorite: toggleFavorite,
    setHidePantry: setHidePantry,

    addCustomRecipe: addCustomRecipe,
    deleteCustomRecipe: deleteCustomRecipe,

    addGroceryExtra: addGroceryExtra,
    toggleGroceryExtra: toggleGroceryExtra,
    setGroceryExtraQty: setGroceryExtraQty,
    removeGroceryExtra: removeGroceryExtra,

    buildShareText: buildShareText,
    resetWeek: resetWeek,
    resetAll: resetAll
  };
})(window);
