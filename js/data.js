/*
 * 오늘의 식탁 — Single Source of Truth (SSOT)
 * ---------------------------------------------------------------------------
 * 1) INGREDIENTS : 모든 재료의 마스터 사전 (고유 id · 한국어명 · 중문 검색어 · 고정 단위 · 코너 · pantry · freshDays)
 * 2) RECIPES     : 1인분 기준 레시피 31개 (평소 27 + 별식 4)
 * 3) DEFAULT_WEEK: 기본 주간 식단 11끼 (평일 저녁 1끼 × 5일 + 주말 아침·점심·저녁 3끼 × 2일)
 * 4) DAY / SLOT  : 요일·끼니 메타 (평일 = 저녁만, 주말 = 세 끼)
 *
 * 규칙
 * - 수량(qtyPerPerson)은 항상 "1인분 기준"으로만 저장한다. 인원수를 곱하는 계산은 store.js 한 곳에서만 한다.
 * - 단위(unit)는 재료마다 하나로 고정한다. (단위 충돌 원천 차단)
 * - pantry: true(기본 양념)는 재고·장보기 수량 계산에서 완전히 분리한다.
 * - mealTypes 에 'lunch' 가 있는 레시피는 'dinner' 도 함께 가진다. (점심 메뉴도 저녁 옵션에서 선택 가능)
 */
(function (global) {
  'use strict';

  var CATEGORIES = ['채소', '두부/달걀', '정육/해산물', '곡물/잡곡', '기본 양념', '생활용품'];

  var UNITS = ['개', '모', '알', 'g', '단', '컵', '팩', '대'];

  var INGREDIENTS = {
    /* ── 채소 ─────────────────────────────────────────── */
    cucumber:       { name: '오이',       zh: '黄瓜',     unit: '개', cat: '채소', pantry: false, freshDays: 7 },
    wintermelon:    { name: '동과',       zh: '冬瓜',     unit: 'g',  cat: '채소', pantry: false, freshDays: 14 },
    lotusroot:      { name: '연근',       zh: '莲藕',     unit: 'g',  cat: '채소', pantry: false, freshDays: 14 },
    waterdropwort:  { name: '미나리',     zh: '水芹',     unit: '단', cat: '채소', pantry: false, freshDays: 5 },
    mungbeansprout: { name: '숙주',       zh: '绿豆芽',   unit: 'g',  cat: '채소', pantry: false, freshDays: 4 },
    radish:         { name: '무',         zh: '白萝卜',   unit: 'g',  cat: '채소', pantry: false, freshDays: 14 },
    napa:           { name: '배추',       zh: '大白菜',   unit: '개', cat: '채소', pantry: false, freshDays: 14 },
    bokchoy:        { name: '청경채',     zh: '上海青',   unit: '단', cat: '채소', pantry: false, freshDays: 5 },
    shiitake:       { name: '표고버섯',   zh: '香菇',     unit: 'g',  cat: '채소', pantry: false, freshDays: 5 },
    enoki:          { name: '팽이버섯',   zh: '金针菇',   unit: '팩', cat: '채소', pantry: false, freshDays: 5 },
    kingoyster:     { name: '새송이버섯', zh: '杏鲍菇',   unit: '개', cat: '채소', pantry: false, freshDays: 7 },
    tomato:         { name: '토마토',     zh: '番茄',     unit: '개', cat: '채소', pantry: false, freshDays: 7 },
    carrot:         { name: '당근',       zh: '胡萝卜',   unit: '개', cat: '채소', pantry: false, freshDays: 14 },
    onion:          { name: '양파',       zh: '洋葱',     unit: '개', cat: '채소', pantry: false, freshDays: 14 },
    potato:         { name: '감자',       zh: '土豆',     unit: '개', cat: '채소', pantry: false, freshDays: 14 },
    zucchini:       { name: '애호박',     zh: '西葫芦',   unit: '개', cat: '채소', pantry: false, freshDays: 7 },
    spinach:        { name: '시금치',     zh: '菠菜',     unit: 'g',  cat: '채소', pantry: false, freshDays: 5 },
    cabbage:        { name: '양배추',     zh: '卷心菜',   unit: '개', cat: '채소', pantry: false, freshDays: 14 },
    broccoli:       { name: '브로콜리',   zh: '西兰花',   unit: '개', cat: '채소', pantry: false, freshDays: 7 },
    green_onion:    { name: '대파',       zh: '大葱',     unit: '대', cat: '채소', pantry: false, freshDays: 7 },

    /* ── 두부/달걀 ─────────────────────────────────────── */
    tofu_soft:      { name: '연두부',     zh: '嫩豆腐',   unit: '모', cat: '두부/달걀', pantry: false, freshDays: 4 },
    tofu_firm:      { name: '두부',       zh: '老豆腐',   unit: '모', cat: '두부/달걀', pantry: false, freshDays: 4 },
    egg:            { name: '달걀',       zh: '鸡蛋',     unit: '알', cat: '두부/달걀', pantry: false, freshDays: 21 },

    /* ── 정육/해산물 ───────────────────────────────────── */
    cod:            { name: '대구살',     zh: '鳕鱼',     unit: 'g',  cat: '정육/해산물', pantry: false, freshDays: 2 },
    shrimp:         { name: '새우',       zh: '鲜虾',     unit: 'g',  cat: '정육/해산물', pantry: false, freshDays: 2 },
    chicken_breast: { name: '닭안심',     zh: '鸡小胸',   unit: 'g',  cat: '정육/해산물', pantry: false, freshDays: 2 },
    pork_mince:     { name: '돼지고기 다진 것', zh: '猪肉末', unit: 'g',  cat: '정육/해산물', pantry: false, freshDays: 2 },
    beef_shank:     { name: '소고기 사태', zh: '牛腱子',   unit: 'g',  cat: '정육/해산물', pantry: false, freshDays: 2 },
    beef_tender:    { name: '소고기 안심', zh: '牛里脊',   unit: 'g',  cat: '정육/해산물', pantry: false, freshDays: 2 },
    lamb:           { name: '양고기',     zh: '羊肉',     unit: 'g',  cat: '정육/해산물', pantry: false, freshDays: 2 },
    seaweed:        { name: '미역',       zh: '裙带菜',   unit: 'g',  cat: '정육/해산물', pantry: false, freshDays: 180 },

    /* ── 곡물/잡곡 ─────────────────────────────────────── */
    rice:           { name: '멥쌀',       zh: '大米',     unit: 'g',  cat: '곡물/잡곡', pantry: false, freshDays: 180 },
    mixedgrain:     { name: '잡곡',       zh: '杂粮',     unit: 'g',  cat: '곡물/잡곡', pantry: false, freshDays: 180 },
    coix:           { name: '율무',       zh: '薏仁米',   unit: 'g',  cat: '곡물/잡곡', pantry: false, freshDays: 180 },
    mungbean:       { name: '녹두',       zh: '绿豆',     unit: 'g',  cat: '곡물/잡곡', pantry: false, freshDays: 180 },
    adzuki:         { name: '적소두',     zh: '赤小豆',   unit: 'g',  cat: '곡물/잡곡', pantry: false, freshDays: 180 },
    flour:          { name: '밀가루',     zh: '面粉',     unit: 'g',  cat: '곡물/잡곡', pantry: false, freshDays: 180 },
    noodle:         { name: '소면',       zh: '挂面',     unit: 'g',  cat: '곡물/잡곡', pantry: false, freshDays: 180 },

    /* ── 기본 양념 (pantry: 재고·차감 계산 분리) ─────────── */
    soy_sauce:      { name: '간장',       zh: '生抽',     unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },
    soup_soy:       { name: '국간장',     zh: '蒸鱼豉油', unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },
    salt:           { name: '소금',       zh: '盐',       unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 999 },
    sesame_oil:     { name: '참기름',     zh: '香油',     unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },
    olive_oil:      { name: '올리브유',   zh: '橄榄油',   unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },
    frying_oil:     { name: '식용유',     zh: '食用油',   unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },
    garlic:         { name: '다진 마늘',  zh: '蒜末',     unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 14 },
    ginger:         { name: '생강',       zh: '生姜',     unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 14 },
    sesame:         { name: '참깨',       zh: '白芝麻',   unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },
    vinegar:        { name: '식초',       zh: '米醋',     unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },
    pepper:         { name: '후추',       zh: '黑胡椒',   unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },
    gochugaru:      { name: '고춧가루',   zh: '辣椒面',   unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },
    doubanjiang:    { name: '두반장',     zh: '豆瓣酱',   unit: 'g',  cat: '기본 양념', pantry: true, freshDays: 365 },

    /* ── 생활용품 (장보기 직접 추가용) ──────────────────── */
    kitchen_towel:  { name: '키친타월',   zh: '厨房纸巾', unit: '팩', cat: '생활용품', pantry: false, freshDays: 999 },
    dish_soap:      { name: '주방세제',   zh: '洗洁精',   unit: '개', cat: '생활용품', pantry: false, freshDays: 999 },
    trash_bag:      { name: '쓰레기봉투', zh: '垃圾袋',   unit: '팩', cat: '생활용품', pantry: false, freshDays: 999 },
    tissue:         { name: '휴지',       zh: '抽纸',     unit: '팩', cat: '생활용품', pantry: false, freshDays: 999 },
    water:          { name: '생수',       zh: '矿泉水',   unit: '팩', cat: '생활용품', pantry: false, freshDays: 999 },
    wrap:           { name: '비닐랩',     zh: '保鲜膜',   unit: '개', cat: '생활용품', pantry: false, freshDays: 999 },
    zipper_bag:     { name: '지퍼백',     zh: '密封袋',   unit: '팩', cat: '생활용품', pantry: false, freshDays: 999 },
    detergent:      { name: '세탁세제',   zh: '洗衣液',   unit: '개', cat: '생활용품', pantry: false, freshDays: 999 }
  };

  /* 기본 양념은 '약간/적당량' — 수량 계산에 쓰지 않는다. */
  function P(id, note) { return { id: id, qtyPerPerson: 0, note: note || '적당량' }; }
  function Q(id, qty, note) {
    var o = { id: id, qtyPerPerson: qty };
    if (note) o.note = note;
    return o;
  }

  var RECIPES = [
    /* ══════════════ 아침 (8) ══════════════ */
    {
      id: 'coix_adzuki_porridge',
      title: '율무·적소두 죽',
      mealTypes: ['breakfast'],
      tags: ['습기↓', '소화 편함', '아침'],
      timeMin: 30,
      special: false,
      benefits: ['습기↓', '소화 편함'],
      ingredients: [Q('coix', 25), Q('adzuki', 15), Q('rice', 20), P('salt', '한 꼬집')],
      steps: [
        '율무·적소두·멥쌀을 씻어 30분 불려요. 전날 불려 두면 아침에 더 빨라요.',
        '냄비에 물 600ml와 불린 잡곡을 넣고 센 불에서 끓여요.',
        '끓어오르면 약불로 줄이고 저어 가며 20분 끓여요.',
        '쌀알이 퍼지면 소금을 살짝 넣어 마무리해요.'
      ],
      tip: '습기 빼는 아침 죽 — 율무(薏仁米)와 적소두(赤小豆)를 1.5:1로 섞어 두면 편해요.'
    },
    {
      id: 'lotus_mushroom_egg_porridge',
      title: '연근·표고 달걀죽',
      mealTypes: ['breakfast'],
      tags: ['소화 편함', '습기↓', '아침'],
      timeMin: 15,
      special: false,
      benefits: ['소화 편함', '습기↓'],
      ingredients: [Q('rice', 40), Q('lotusroot', 40), Q('shiitake', 30), Q('egg', 0.5), Q('green_onion', 0.25), P('soup_soy'), P('sesame_oil'), P('salt', '약간')],
      steps: [
        '연근과 표고버섯은 잘게 다져요.',
        '냄비에 참기름을 살짝 두르고 멥쌀과 연근·표고를 2분 볶아요.',
        '물 500ml를 넣고 끓어오르면 약불에서 8분 저어 가며 끓여요.',
        '달걀을 풀어 넣고 국간장·소금으로 간한 뒤 대파를 올려요.'
      ],
      tip: '연근의 아삭한 식감을 살리려면 마지막 3분에 넣어도 좋아요.'
    },
    {
      id: 'tofu_cucumber_egg_soup',
      title: '두부·오이 달걀국 + 잡곡밥',
      mealTypes: ['breakfast'],
      tags: ['열기↓', '습기↓', '오이', '15분', '아침'],
      timeMin: 15,
      special: false,
      benefits: ['열기↓', '습기↓', '소화 편함'],
      ingredients: [Q('tofu_soft', 0.25), Q('cucumber', 0.25), Q('egg', 0.5), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('soup_soy'), P('sesame_oil'), P('garlic'), P('salt', '약간')],
      steps: [
        '연두부는 큼직하게, 오이는 반달 모양으로 썰어요.',
        '냄비에 참기름과 다진 마늘을 볶다가 물 600ml를 넣고 끓여요.',
        '연두부와 오이를 넣고 3분 끓인 뒤 달걀을 풀어 넣어요.',
        '국간장·소금으로 간하고 대파를 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '오이는 마지막에 넣어야 아삭함이 살아 있어요. 은서가 좋아하는 오이 국!'
    },
    {
      id: 'mungbean_porridge',
      title: '녹두죽',
      mealTypes: ['breakfast'],
      tags: ['열기↓', '소화 편함', '아침'],
      timeMin: 30,
      special: false,
      benefits: ['열기↓', '소화 편함'],
      ingredients: [Q('mungbean', 30), Q('rice', 25), P('salt', '약간')],
      steps: [
        '녹두는 씻어 20분 불리고, 멥쌀도 씻어 둬요.',
        '냄비에 물 600ml와 녹두를 먼저 10분 끓여요.',
        '쌀을 넣고 저어 가며 15분 더 끓여요.',
        '소금을 살짝 넣어 간해요.'
      ],
      tip: '녹두 껍질이 살짝 터질 때까지 끓이면 더 부드러워요.'
    },
    {
      id: 'bokchoy_egg_stirfry_bowl',
      title: '청경채·달걀 볶음 + 잡곡밥',
      mealTypes: ['breakfast'],
      tags: ['열기↓', '15분', '아침'],
      timeMin: 10,
      special: false,
      benefits: ['열기↓', '소화 편함'],
      ingredients: [Q('bokchoy', 0.5), Q('egg', 1), Q('rice', 50), Q('mixedgrain', 20), P('garlic'), P('sesame_oil'), P('salt', '약간'), P('sesame')],
      steps: [
        '청경채는 씻어 4cm로 자르고, 달걀은 풀어 둬요.',
        '팬에 참기름과 다진 마늘을 볶다가 달걀을 넣고 반쯤 익으면 건져요.',
        '같은 팬에 청경채를 넣고 센 불에서 1분 볶아요.',
        '달걀을 다시 넣고 소금·참깨로 마무리해요. 잡곡밥과 함께 내요.'
      ],
      tip: '청경채 줄기부터 넣으면 아삭하게 익어요.'
    },
    {
      id: 'cucumber_egg_soup',
      title: '오이 달걀국',
      mealTypes: ['breakfast'],
      tags: ['열기↓', '습기↓', '오이', '15분', '아침'],
      timeMin: 10,
      special: false,
      benefits: ['열기↓', '습기↓'],
      ingredients: [Q('cucumber', 0.25), Q('egg', 0.5), Q('green_onion', 0.25), P('soup_soy'), P('sesame_oil'), P('salt', '약간')],
      steps: [
        '오이는 얇게 반달로 썰고 달걀은 풀어요.',
        '냄비에 참기름을 살짝 두르고 오이를 30초 볶아요.',
        '물 500ml를 넣고 끓어오르면 달걀을 풀어 넣어요.',
        '국간장·소금으로 간하고 대파를 올려요.'
      ],
      tip: '간단하지만 은서가 좋아하는 오이 달걀국이에요. 잡곡밥을 곁들여도 좋아요.'
    },
    {
      id: 'seaweed_tofu_soup_bowl',
      title: '미역 두부국 + 잡곡밥',
      mealTypes: ['breakfast'],
      tags: ['습기↓', '15분', '아침'],
      timeMin: 15,
      special: false,
      benefits: ['습기↓', '소화 편함'],
      ingredients: [Q('seaweed', 5), Q('tofu_firm', 0.25), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('garlic'), P('sesame_oil'), P('soup_soy'), P('salt', '약간')],
      steps: [
        '미역은 물에 불려 씻고 두부는 깍둑썰기해요.',
        '냄비에 참기름·다진 마늘과 미역을 1분 볶아요.',
        '물 600ml를 넣고 끓어오르면 두부를 넣고 5분 끓여요.',
        '국간장·소금으로 간하고 대파를 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '미역은 5g만 불려도 한 그릇 가득 불어나요.'
    },
    {
      id: 'cucumber_egg_stirfry_bowl',
      title: '오이 계란 볶음 + 잡곡밥',
      mealTypes: ['breakfast'],
      tags: ['열기↓', '습기↓', '오이', '15분', '아침'],
      timeMin: 10,
      special: false,
      benefits: ['열기↓', '습기↓', '소화 편함'],
      ingredients: [Q('cucumber', 0.5), Q('egg', 1), Q('rice', 50), Q('mixedgrain', 20), P('garlic'), P('sesame_oil'), P('salt', '약간'), P('sesame')],
      steps: [
        '오이는 반달로 얇게 썰고 달걀은 풀어요.',
        '팬에 참기름을 두르고 달걀을 반쯤 익혀 건져요.',
        '같은 팬에 오이를 넣고 센 불에서 1분 볶아요.',
        '달걀을 넣고 소금·참깨로 마무리해요. 잡곡밥과 함께 내요.'
      ],
      tip: '오이의 아삭함을 살리려고 오래 볶지 않아요.'
    },

    /* ══════════════ 점심 · 저녁 겸용 (10) ══════════════ */
    {
      id: 'cucumber_shrimp_noodles',
      title: '오이·새우 비빔국수',
      mealTypes: ['lunch', 'dinner'],
      tags: ['오이', '열기↓', '습기↓', '15분', '한그릇'],
      timeMin: 15,
      special: false,
      benefits: ['열기↓', '습기↓'],
      ingredients: [Q('noodle', 80), Q('cucumber', 0.5), Q('shrimp', 60), Q('mungbeansprout', 50), P('soy_sauce'), P('vinegar'), P('sesame_oil'), P('sesame'), P('garlic')],
      steps: [
        '소면을 끓는 물에 3분 삶아 찬물에 헹궈요.',
        '새우와 숙주는 끓는 물에 1분 데쳐요.',
        '오이는 곱게 채 썰어요.',
        '간장·식초·참기름·다진 마늘·참깨를 섞어 양념장을 만들고 면과 재료에 비벼요.'
      ],
      tip: '맵지 않게 간장·식초로 새콤하게 비벼 은서도 같이 먹을 수 있어요.'
    },
    {
      id: 'chicken_cucumber_ricebowl',
      title: '닭안심·오이 샐러드 덮밥',
      mealTypes: ['lunch', 'dinner'],
      tags: ['오이', '열기↓', '15분', '한그릇'],
      timeMin: 15,
      special: false,
      benefits: ['열기↓', '소화 편함'],
      ingredients: [Q('chicken_breast', 80), Q('cucumber', 0.5), Q('tomato', 0.25), Q('spinach', 30), Q('rice', 70), Q('mixedgrain', 20), P('olive_oil'), P('vinegar'), P('soy_sauce'), P('sesame'), P('pepper')],
      steps: [
        '닭안심은 결 반대로 썰어 소금·후추를 살짝 뿌려요.',
        '달군 팬에 올리브유를 두르고 닭안심을 5분 앞뒤로 구워요.',
        '오이·토마토는 먹기 좋게 썰고 시금치는 살짝 데쳐요.',
        '잡곡밥 위에 재료를 올리고 간장·식초·참기름 소스를 뿌려요.'
      ],
      tip: '닭안심은 익힌 뒤 1분 쉬었다 썰면 촉촉해요.'
    },
    {
      id: 'sprout_mushroom_tofu_bowl',
      title: '숙주·버섯 두부덮밥',
      mealTypes: ['lunch', 'dinner'],
      tags: ['습기↓', '15분', '한그릇'],
      timeMin: 15,
      special: false,
      benefits: ['습기↓', '소화 편함'],
      ingredients: [Q('mungbeansprout', 100), Q('shiitake', 30), Q('enoki', 0.25), Q('tofu_firm', 0.25), Q('rice', 70), Q('mixedgrain', 20), Q('green_onion', 0.25), P('soy_sauce'), P('sesame_oil'), P('garlic')],
      steps: [
        '두부는 깍둑썰어 키친타월로 물기를 빼요.',
        '팬에 참기름을 두르고 두부를 노릇하게 구워 건져요.',
        '같은 팬에 표고·팽이버섯·숙주·다진 마늘을 넣고 2분 볶아요.',
        '간장으로 간하고 잡곡밥 위에 두부와 함께 올려 대파를 뿌려요.'
      ],
      tip: '숙주는 오래 볶지 말고 센 불에서 아삭하게!'
    },
    {
      id: 'cabbage_shrimp_sujebi',
      title: '배추·새우 맑은 수제비',
      mealTypes: ['lunch', 'dinner'],
      tags: ['열기↓', '국/찌개', '한그릇'],
      timeMin: 25,
      special: false,
      benefits: ['열기↓', '소화 편함'],
      ingredients: [Q('flour', 60), Q('napa', 0.25), Q('shrimp', 60), Q('zucchini', 0.25), Q('green_onion', 0.25), P('soup_soy'), P('garlic'), P('sesame_oil'), P('salt', '약간')],
      steps: [
        '밀가루에 물을 조금씩 넣어 되직한 반죽을 만들고 10분 쉬게 해요.',
        '냄비에 참기름·다진 마늘을 볶다가 물 700ml를 넣고 끓여요.',
        '배추와 애호박, 새우를 넣고 반죽을 뜯어 넣어요.',
        '반죽이 떠오르면 국간장·소금으로 간하고 대파를 올려요.'
      ],
      tip: '반죽은 최대한 얇게 뜯어야 속까지 금방 익어요.'
    },
    {
      id: 'cod_waterdropwort_rice_soup',
      title: '대구살·미나리 맑은 탕밥',
      mealTypes: ['lunch', 'dinner'],
      tags: ['습기↓', '국/찌개', '한그릇'],
      timeMin: 20,
      special: false,
      benefits: ['습기↓', '소화 편함'],
      ingredients: [Q('cod', 100), Q('waterdropwort', 0.25), Q('radish', 50), Q('rice', 60), Q('green_onion', 0.25), P('soup_soy'), P('garlic'), P('sesame_oil'), P('salt', '약간'), P('pepper')],
      steps: [
        '대구살은 키친타월로 물기를 빼고 무는 얇게 썰어요.',
        '냄비에 참기름·다진 마늘과 무를 2분 볶다가 물 700ml를 넣고 끓여요.',
        '무가 익으면 대구살을 넣고 4분 끓여요.',
        '국간장·소금·후추로 간하고 미나리와 대파를 올려 밥에 부어요.'
      ],
      tip: '대구살은 마지막에 넣어야 부서지지 않아요.'
    },
    {
      id: 'tomato_tofu_egg_bowl',
      title: '토마토·두부 달걀 덮밥',
      mealTypes: ['lunch', 'dinner'],
      tags: ['열기↓', '15분', '한그릇'],
      timeMin: 15,
      special: false,
      benefits: ['열기↓', '소화 편함'],
      ingredients: [Q('tomato', 0.5), Q('tofu_soft', 0.25), Q('egg', 0.5), Q('rice', 70), Q('mixedgrain', 20), Q('green_onion', 0.25), P('olive_oil'), P('salt', '약간'), P('pepper')],
      steps: [
        '토마토는 깍둑썰기, 연두부는 큼직하게 썰어요.',
        '팬에 올리브유를 두르고 토마토를 2분 볶아 즙을 내요.',
        '연두부와 물 100ml를 넣고 끓어오르면 달걀을 풀어 넣어요.',
        '소금·후추로 간하고 잡곡밥 위에 올려 대파를 뿌려요.'
      ],
      tip: '토마토는 잘 익을수록 단맛이 올라가요.'
    },
    {
      id: 'cucumber_cold_soup_rice',
      title: '오이 냉국 + 잡곡밥',
      mealTypes: ['lunch', 'dinner'],
      tags: ['오이', '열기↓', '습기↓', '15분', '국/찌개'],
      timeMin: 10,
      special: false,
      benefits: ['열기↓', '습기↓'],
      ingredients: [Q('cucumber', 0.5), Q('mungbeansprout', 50), Q('rice', 60), Q('mixedgrain', 20), P('sesame'), P('vinegar'), P('soy_sauce'), P('sesame_oil'), P('salt', '약간')],
      steps: [
        '오이는 곱게 채 썰고 숙주는 끓는 물에 1분 데쳐요.',
        '간장·식초·참기름·참깨·소금에 찬물 400ml를 섞어 국물을 만들어요.',
        '그릇에 오이와 숙주를 담고 국물을 부어요.',
        '얼음을 띄워 차갑게 내고 잡곡밥과 함께 먹어요.'
      ],
      tip: '여름철 열기·습기 뺄 때 시원하게 먹기 좋아요.'
    },
    {
      id: 'potato_egg_soup_rice',
      title: '감자 달걀국 + 잡곡밥',
      mealTypes: ['lunch', 'dinner'],
      tags: ['소화 편함', '15분', '국/찌개'],
      timeMin: 15,
      special: false,
      benefits: ['소화 편함'],
      ingredients: [Q('potato', 0.5), Q('egg', 0.5), Q('onion', 0.25), Q('green_onion', 0.25), Q('rice', 60), Q('mixedgrain', 20), P('soup_soy'), P('garlic'), P('sesame_oil'), P('salt', '약간')],
      steps: [
        '감자와 양파는 얇게 썰어요.',
        '냄비에 참기름·다진 마늘을 볶다가 감자·양파를 2분 볶아요.',
        '물 600ml를 넣고 감자가 익을 때까지 8분 끓여요.',
        '달걀을 풀어 넣고 국간장·소금으로 간한 뒤 대파를 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '감자는 물에 담가 전분을 빼면 국물이 더 맑아요.'
    },
    {
      id: 'broccoli_shrimp_ricebowl',
      title: '브로콜리·새우 덮밥',
      mealTypes: ['lunch', 'dinner'],
      tags: ['열기↓', '15분', '한그릇'],
      timeMin: 15,
      special: false,
      benefits: ['열기↓'],
      ingredients: [Q('broccoli', 0.25), Q('shrimp', 60), Q('onion', 0.25), Q('rice', 70), Q('mixedgrain', 20), P('olive_oil'), P('garlic'), P('soy_sauce'), P('pepper'), P('sesame')],
      steps: [
        '브로콜리는 작게 나눠 끓는 물에 1분 데쳐요.',
        '팬에 올리브유와 다진 마늘을 볶다가 새우를 넣고 2분 볶아요.',
        '양파와 브로콜리를 넣고 1분 볶아요.',
        '간장·후추로 간하고 잡곡밥 위에 올려 참깨를 뿌려요.'
      ],
      tip: '새우는 핏물을 키친타월로 닦으면 비린내가 줄어요.'
    },
    {
      id: 'pork_tteokgalbi',
      title: '돼지고기 떡갈비',
      mealTypes: ['lunch', 'dinner'],
      tags: ['소화 편함', '돼지고기', '저녁'],
      timeMin: 20,
      special: false,
      benefits: ['소화 편함'],
      ingredients: [Q('pork_mince', 80), Q('tofu_firm', 0.25), Q('onion', 0.25), Q('shiitake', 20), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('soy_sauce'), P('garlic'), P('sesame_oil'), P('frying_oil'), P('pepper'), P('sesame')],
      steps: [
        '두부는 키친타월로 물기를 꼭 짜 으깨고, 양파·표고버섯·대파는 곱게 다져요.',
        '돼지고기 다진 것에 두부·채소·간장·다진 마늘·참기름·후추를 넣고 끈기가 생길 때까지 치대요.',
        '한입보다 조금 크게 둥글납작하게 빚어, 기름을 살짝 두른 팬에 약불~중불로 앞뒤를 노릇하게 구워요.',
        '간장·물을 조금 넣고 약불에서 1~2분 졸여 촉촉하게 마무리한 뒤 참깨를 뿌려요. 잡곡밥과 함께 내요.'
      ],
      tip: '두부 물기를 꼭 짜고 약불에서 천천히 구우면 기름지지 않고 부드러워요.'
    },

    /* ══════════════ 저녁 (9) ══════════════ */
    {
      id: 'wintermelon_shrimp_soup',
      title: '동과·새우탕',
      mealTypes: ['dinner'],
      tags: ['열기↓', '습기↓', '국/찌개', '저녁'],
      timeMin: 20,
      special: false,
      benefits: ['열기↓', '습기↓'],
      ingredients: [Q('wintermelon', 120), Q('shrimp', 70), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('soup_soy'), P('garlic'), P('ginger'), P('sesame_oil'), P('salt', '약간'), P('pepper')],
      steps: [
        '동과는 껍질과 씨를 제거하고 도톰하게 썰어요.',
        '냄비에 참기름·다진 마늘·생강을 볶다가 동과를 2분 볶아요.',
        '물 700ml를 넣고 동과가 투명해질 때까지 10분 끓여요.',
        '새우를 넣고 3분 더 끓인 뒤 국간장·소금·후추로 간하고 대파를 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '동과는 열기·습기를 빼 주는 대표 채소예요.'
    },
    {
      id: 'beef_radish_soup',
      title: '맑은 소고기 무국',
      mealTypes: ['dinner'],
      tags: ['소고기', '소화 편함', '국/찌개', '저녁'],
      timeMin: 25,
      special: false,
      benefits: ['소화 편함'],
      ingredients: [Q('beef_shank', 70), Q('radish', 100), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('garlic'), P('soup_soy'), P('sesame_oil'), P('salt', '약간'), P('pepper')],
      steps: [
        '소고기 사태는 찬물에 10분 담가 핏물을 빼고 깍둑썰기해요.',
        '냄비에 참기름·다진 마늘을 볶다가 소고기와 무를 넣어 3분 볶아요.',
        '물 800ml를 넣고 끓어오르면 약불에서 15분 끓여요.',
        '국간장·소금·후추로 간하고 대파를 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '기름을 걷어 맑게 끓이면 속이 한결 편해요.'
    },
    {
      id: 'vegetable_beef_steam',
      title: '채소 소고기 찜',
      mealTypes: ['dinner'],
      tags: ['소고기', '열기↓', '소화 편함', '저녁'],
      timeMin: 25,
      special: false,
      benefits: ['열기↓', '소화 편함'],
      ingredients: [Q('beef_shank', 70), Q('cabbage', 0.25), Q('carrot', 0.25), Q('onion', 0.25), Q('shiitake', 30), Q('rice', 50), Q('mixedgrain', 20), P('soy_sauce'), P('garlic'), P('sesame_oil'), P('pepper')],
      steps: [
        '소고기 사태는 얇게 썰고 양배추·당근·양파·표고는 먹기 좋게 썰어요.',
        '냄비에 양배추를 깔고 소고기와 채소를 번갈아 담아요.',
        '간장·다진 마늘·참기름·물 150ml를 섞어 부어요.',
        '뚜껑을 덮고 약불에서 15분 찐 뒤 후추를 뿌려요. 잡곡밥과 함께 내요.'
      ],
      tip: '채소에서 나오는 물로 촉촉하게 익어요. 기름은 거의 쓰지 않아요.'
    },
    {
      id: 'cod_tofu_braise',
      title: '흰살생선·두부 맑은 조림',
      mealTypes: ['dinner'],
      tags: ['습기↓', '소화 편함', '저녁'],
      timeMin: 20,
      special: false,
      benefits: ['습기↓', '소화 편함'],
      ingredients: [Q('cod', 100), Q('tofu_firm', 0.25), Q('radish', 50), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('soup_soy'), P('garlic'), P('ginger'), P('sesame_oil'), P('pepper')],
      steps: [
        '대구살은 물기를 빼고 두부·무는 도톰하게 썰어요.',
        '냄비에 국간장·다진 마늘·생강·물 200ml를 넣고 끓여요.',
        '무와 두부를 먼저 넣고 5분 익힌 뒤 대구살을 올려요.',
        '뚜껑을 덮고 7분 더 조린 뒤 참기름과 대파를 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '대구살은 뒤집지 말고 국물을 끼얹어 익히면 부서지지 않아요.'
    },
    {
      id: 'waterdropwort_lotus_stirfry',
      title: '미나리·연근 볶음',
      mealTypes: ['dinner'],
      tags: ['열기↓', '습기↓', '15분', '저녁'],
      timeMin: 15,
      special: false,
      benefits: ['열기↓', '습기↓'],
      ingredients: [Q('waterdropwort', 0.25), Q('lotusroot', 60), Q('tofu_firm', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('olive_oil'), P('garlic'), P('salt', '약간'), P('sesame')],
      steps: [
        '연근은 얇게 썰어 끓는 물에 1분 데치고, 미나리는 4cm로 자르고요.',
        '두부는 깍둑썰어 팬에 노릇하게 구워 건져요.',
        '같은 팬에 올리브유·다진 마늘을 볶다가 연근과 미나리를 센 불에서 1분 볶아요.',
        '소금·참깨로 간하고 두부를 곁들여요. 잡곡밥과 함께 내요.'
      ],
      tip: '미나리는 줄기부터 넣고 잎은 마지막에!'
    },
    {
      id: 'bokchoy_mushroom_beef_stirfry',
      title: '청경채·버섯 소고기 볶음',
      mealTypes: ['dinner'],
      tags: ['소고기', '열기↓', '15분', '저녁'],
      timeMin: 15,
      special: false,
      benefits: ['열기↓', '소화 편함'],
      ingredients: [Q('beef_tender', 60), Q('bokchoy', 0.25), Q('shiitake', 30), Q('kingoyster', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('soy_sauce'), P('garlic'), P('sesame_oil'), P('pepper'), P('sesame')],
      steps: [
        '소고기 안심은 얇게 썰어 간장·후추에 5분 재워요.',
        '청경채·표고·새송이버섯은 먹기 좋게 썰어요.',
        '팬에 참기름·다진 마늘을 볶다가 소고기를 넣고 센 불에서 2분 볶아요.',
        '채소와 버섯을 넣고 2분 더 볶은 뒤 참깨를 뿌려요. 잡곡밥과 함께 내요.'
      ],
      tip: '소고기는 안심 부위를 얇게 썰어야 부드러워요.'
    },
    {
      id: 'wintermelon_chicken_meatball_soup',
      title: '동과·닭안심 완자국',
      mealTypes: ['dinner'],
      tags: ['열기↓', '습기↓', '국/찌개', '저녁'],
      timeMin: 25,
      special: false,
      benefits: ['열기↓', '습기↓', '소화 편함'],
      ingredients: [Q('wintermelon', 120), Q('chicken_breast', 70), Q('egg', 0.25), Q('onion', 0.25), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('garlic'), P('ginger'), P('soup_soy'), P('salt', '약간'), P('pepper')],
      steps: [
        '닭안심은 다져 양파·달걀·소금·후추와 치대 완자를 빚어요.',
        '냄비에 물 800ml와 생강을 넣고 끓어오르면 동과를 넣어요.',
        '동과가 반쯤 익으면 완자를 한입 크기로 넣고 6분 끓여요.',
        '국간장·소금으로 간하고 대파를 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '완자는 약불에서 천천히 익혀야 부서지지 않아요.'
    },
    {
      id: 'cucumber_tofu_salad',
      title: '오이·두부 무침',
      mealTypes: ['dinner'],
      tags: ['오이', '열기↓', '습기↓', '15분', '저녁'],
      timeMin: 10,
      special: false,
      benefits: ['열기↓', '습기↓', '소화 편함'],
      ingredients: [Q('cucumber', 0.5), Q('tofu_firm', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('soy_sauce'), P('vinegar'), P('sesame_oil'), P('garlic'), P('sesame')],
      steps: [
        '두부는 키친타월로 물기를 빼고 손으로 으깨요.',
        '오이는 반달로 얇게 썰어 소금에 5분 절였다가 물기를 짜요.',
        '간장·식초·참기름·다진 마늘·참깨를 섞어 양념장을 만들어요.',
        '오이와 두부를 양념장에 버무려요. 잡곡밥과 함께 내요.'
      ],
      tip: '오이를 살짝 절이면 물기가 적어 담백해져요.'
    },
    {
      id: 'beef_vegetable_soup',
      title: '소고기 야채탕',
      mealTypes: ['dinner'],
      tags: ['소고기', '국/찌개', '소화 편함', '저녁'],
      timeMin: 25,
      special: false,
      benefits: ['소화 편함', '열기↓'],
      ingredients: [Q('beef_shank', 60), Q('radish', 60), Q('napa', 0.25), Q('carrot', 0.25), Q('onion', 0.25), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('garlic'), P('soup_soy'), P('sesame_oil'), P('pepper')],
      steps: [
        '소고기 사태는 찬물에 담가 핏물을 빼고, 채소는 한입 크기로 썰어요.',
        '냄비에 참기름·다진 마늘을 볶다가 소고기를 넣고 3분 볶아요.',
        '물 900ml를 넣고 10분 끓인 뒤 무·배추·당근·양파를 넣어요.',
        '채소가 익으면 국간장·후추로 간하고 대파를 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '채소를 듬뿍 넣어 국물이 맑고 담백해요.'
    },

    /* ══════════════ 별식 (4) — 기본 식단·자동 추천에서 제외 ══════════════ */
    {
      id: 'lamb_cabbage_hotpot',
      title: '양고기 배추 전골',
      mealTypes: ['dinner'],
      tags: ['별식', '뜨거운 성질', '저녁'],
      timeMin: 30,
      special: true,
      benefits: [],
      ingredients: [Q('lamb', 100), Q('napa', 0.5), Q('tofu_firm', 0.25), Q('shiitake', 30), Q('enoki', 0.25), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('garlic'), P('soy_sauce'), P('sesame_oil'), P('gochugaru'), P('salt', '약간')],
      steps: [
        '양고기는 찬물에 10분 담가 핏물을 빼요.',
        '냄비에 배추를 깔고 두부·표고·팽이버섯·양고기를 돌려 담아요.',
        '간장·다진 마늘·고춧가루·물 700ml를 섞어 부어요.',
        '끓어오르면 15분 끓이고 대파와 참기름을 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '뜨겁고 기운이 강한 별식이에요. 속이 부담될 때는 양을 줄여요.'
    },
    {
      id: 'mala_vegetable_stirfry',
      title: '마라풍 채소볶음',
      mealTypes: ['lunch', 'dinner'],
      tags: ['별식', '뜨거운 성질', '15분', '한그릇'],
      timeMin: 15,
      special: true,
      benefits: [],
      ingredients: [Q('potato', 0.25), Q('lotusroot', 50), Q('bokchoy', 0.25), Q('mungbeansprout', 60), Q('shiitake', 30), Q('rice', 50), Q('mixedgrain', 20), P('doubanjiang'), P('gochugaru'), P('garlic'), P('frying_oil'), P('sesame')],
      steps: [
        '감자·연근은 얇게 썰어 끓는 물에 2분 데쳐요.',
        '팬에 식용유와 다진 마늘·두반장·고춧가루를 볶아 마라 소스를 만들어요.',
        '감자·연근·표고·숙주·청경채를 넣고 센 불에서 3분 볶아요.',
        '참깨를 뿌려요. 잡곡밥과 함께 내요.'
      ],
      tip: '맵고 기름진 별식이에요. 평소에는 자극이 적은 메뉴를 골라요.'
    },
    {
      id: 'spicy_beef_radish_soup',
      title: '얼큰 소고기 무국',
      mealTypes: ['lunch', 'dinner'],
      tags: ['별식', '뜨거운 성질', '소고기', '국/찌개'],
      timeMin: 25,
      special: true,
      benefits: [],
      ingredients: [Q('beef_shank', 70), Q('radish', 100), Q('green_onion', 0.25), Q('rice', 50), Q('mixedgrain', 20), P('gochugaru'), P('doubanjiang'), P('garlic'), P('sesame_oil'), P('soup_soy')],
      steps: [
        '소고기 사태는 핏물을 빼고 무는 깍둑썰기해요.',
        '냄비에 참기름·다진 마늘·고춧가루·두반장을 볶아요.',
        '소고기와 무를 넣고 3분 볶다가 물 800ml를 넣고 15분 끓여요.',
        '국간장으로 간하고 대파를 올려요. 잡곡밥과 함께 내요.'
      ],
      tip: '얼큰하고 뜨거운 성질이 강한 별식이에요. 평소엔 맑은 소고기 무국을 골라요.'
    },
    {
      id: 'crispy_shrimp',
      title: '바삭 새우튀김',
      mealTypes: ['lunch', 'dinner'],
      tags: ['별식', '뜨거운 성질', '튀김'],
      timeMin: 25,
      special: true,
      benefits: [],
      ingredients: [Q('shrimp', 100), Q('flour', 40), Q('egg', 0.5), Q('rice', 50), Q('mixedgrain', 20), P('frying_oil'), P('salt', '약간'), P('pepper')],
      steps: [
        '새우는 껍질을 벗기고 핏물을 닦아요.',
        '밀가루·달걀·물 50ml를 섞어 반죽을 만들어요.',
        '팬에 식용유를 넉넉히 두르고 새우에 반죽을 입혀 노릇하게 튀겨요.',
        '소금·후추를 뿌려요. 잡곡밥과 함께 내요.'
      ],
      tip: '기름에 튀긴 별식이에요. 자주 먹기보다 원할 때만 골라요.'
    }
  ];

  /* 요일 메타 — 평일은 저녁 1끼, 주말은 아침·점심·저녁 3끼 */
  var DAYS = [
    { key: 'mon', label: '월', full: '월요일', weekend: false },
    { key: 'tue', label: '화', full: '화요일', weekend: false },
    { key: 'wed', label: '수', full: '수요일', weekend: false },
    { key: 'thu', label: '목', full: '목요일', weekend: false },
    { key: 'fri', label: '금', full: '금요일', weekend: false },
    { key: 'sat', label: '토', full: '토요일', weekend: true },
    { key: 'sun', label: '일', full: '일요일', weekend: true }
  ];

  var DAY_KEYS = DAYS.map(function (d) { return d.key; });

  var SLOTS = [
    { key: 'breakfast', label: '아침', en: 'Breakfast' },
    { key: 'lunch', label: '점심', en: 'Lunch' },
    { key: 'dinner', label: '저녁', en: 'Dinner' }
  ];
  var SLOT_KEYS = SLOTS.map(function (s) { return s.key; });

  function dayMeta(dayKey) {
    for (var i = 0; i < DAYS.length; i++) if (DAYS[i].key === dayKey) return DAYS[i];
    return null;
  }
  function slotMeta(slotKey) {
    for (var i = 0; i < SLOTS.length; i++) if (SLOTS[i].key === slotKey) return SLOTS[i];
    return null;
  }
  /* 평일(월~금) = ['dinner'] , 주말(토·일) = ['breakfast', 'lunch', 'dinner'] */
  function slotsForDay(dayKey) {
    var d = dayMeta(dayKey);
    return d && d.weekend ? ['breakfast', 'lunch', 'dinner'] : ['dinner'];
  }

  /* 기본 주간 식단 11끼 — 별식 0건, 담백한 소고기·오이 포함, 11끼 모두 다른 메뉴 */
  var DEFAULT_WEEK = {
    mon: { dinner: 'beef_radish_soup' },
    tue: { dinner: 'wintermelon_shrimp_soup' },
    wed: { dinner: 'vegetable_beef_steam' },
    thu: { dinner: 'wintermelon_chicken_meatball_soup' },
    fri: { dinner: 'bokchoy_mushroom_beef_stirfry' },
    sat: { breakfast: 'coix_adzuki_porridge', lunch: 'cucumber_shrimp_noodles', dinner: 'cod_tofu_braise' },
    sun: { breakfast: 'mungbean_porridge', lunch: 'chicken_cucumber_ricebowl', dinner: 'cucumber_tofu_salad' }
  };

  global.MEAL_DATA = {
    CATEGORIES: CATEGORIES,
    UNITS: UNITS,
    INGREDIENTS: INGREDIENTS,
    RECIPES: RECIPES,
    DAYS: DAYS,
    DAY_KEYS: DAY_KEYS,
    SLOTS: SLOTS,
    SLOT_KEYS: SLOT_KEYS,
    DEFAULT_WEEK: DEFAULT_WEEK,
    dayMeta: dayMeta,
    slotMeta: slotMeta,
    slotsForDay: slotsForDay
  };
})(window);
