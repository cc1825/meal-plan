# 오늘의 식탁

우리 집(3인) 맞춤 **청열·거습(열기·습기 빼는) 주간 식단 · 장보기 · 냉장고 관리** 웹앱.
무료 정적 사이트(GitHub Pages) · `localStorage` 저장 · 계정/서버 없음.

- 라이브: https://cc1825.github.io/meal-plan/
- 구성: `식단` · `레시피` · `장보기 | 냉장고` 3탭
- 기본 주간 식단 11끼: 평일(월~금) 저녁 1끼 + 주말(토·일) 아침·점심·저녁 3끼
- 레시피 30개(평소 26 + 별식 4) · 재료 사전 58종(한국어 + 딩동·허마 검색용 중문)
- 핵심 순환: 장보기 자동 계산 → 구매 체크 시 냉장고 입고(해제 시 정확히 되돌림) → 냉장고 기반 `바로 가능` 매칭·메뉴 바꾸기 → `✓ 요리 완료` 시 인원수만큼 자동 차감(끼니당 1회 잠금, `되돌리기` 지원)
- v2 사진(전수 반영): 요리 완성 30장(`assets/recipes/{id}.webp`, 640×480) · 재료 썸네일 58종(`assets/ingredients/{id}.webp`, 160×160) · 조리 단계 사진 120장(`assets/steps/{id}-{step}.webp`, 480×360) — `data.js` 수정 없이 app.js 규칙 기반 경로 + `onerror` 세이지 폴백, 모든 `<img>` `loading="lazy" decoding="async"`, `sw.js`(`meal-plan-v2`)는 앱 셸만 precache하고 사진은 런타임 캐시(`meal-plan-v2-images`, cache-first)

## 파일

- `index.html`, `styles.css`, `js/data.js`(단일 데이터 모델), `js/store.js`(상태·재고 순환 엔진), `js/app.js`(화면·이벤트)
- `manifest.webmanifest`, `sw.js`, `assets/icon.svg` + `icon-32/180/192/512.png`
- `assets/recipes/`(30) · `assets/ingredients/`(58) · `assets/steps/`(120) — 총 208장 WebP
- `verify_mealplan.py`(워크스페이스 루트): Playwright 전수 검증 스크립트 (자산·로드·라이트박스 검증 포함)
