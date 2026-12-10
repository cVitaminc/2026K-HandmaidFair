/**
 * K-핸드메이드페어 2026 인터랙티브 배치도 & 출품업체/세미나 팝업 컨트롤러 (app.js)
 * - 제목 아래 '상세 정보 보기' 폴딩 토글 제어
 * - 부스 셀 클릭 시 부스 상세 팝업(부스명, 부스 번호/위치, 소개문구) 오픈
 * - 세미나 시간표 전용 팝업 모달 오픈 및 배치도 세미나장 연동
 */
(function () {
  'use strict';

  const DATA = window.FAIR_DATA;
  if (!DATA) {
    console.error('FAIR_DATA가 로드되지 않았습니다. data.js 연결을 확인하세요.');
    return;
  }

  const STORAGE_BOOKMARKS_KEY = 'khf2026_bookmarked_booths';
  const STORAGE_CUSTOM_INTRO_KEY = 'khf2026_custom_intros';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    activeCategory: 'all',
    activeZone: 'ALL',
    searchQuery: '',
    selectedId: null,
    bookmarks: loadBookmarks(),
    customIntros: loadCustomIntros(),
    activeDay: 'ALL',
    seminarQuery: '',
    isHeaderExpanded: false,
    isRightMenuVisible: true,
    isSubcatExpanded: true,
    // 뷰포트 변환 상태
    scale: 1,
    tx: 0,
    ty: 0,
    minScale: 0.75,
    maxScale: 5.5
  };

  // O(1) 조회를 위한 부스 및 주요 시설 맵 인덱싱
  const itemMap = new Map();
  DATA.booths.forEach((b) => {
    itemMap.set(b.id, {
      ...b,
      type: 'booth',
      searchBlob: `${b.id} ${b.nameKo || ''} ${b.nameEn || ''} ${b.subCategoryName || ''} ${b.zone}구역`.toUpperCase()
    });
  });

  itemMap.set(DATA.facilities.cafeteria.id, {
    ...DATA.facilities.cafeteria,
    type: 'facility',
    nameKo: DATA.facilities.cafeteria.name,
    nameEn: 'Cafeteria & Lounge',
    displayName: '카페테리아 (Cafeteria)',
    locationText: '코엑스 1층 B홀 서측 휴게 공간 (P-05 ~ P-08 부스 인접)',
    intro: '전시장 서측에 마련된 관람객 휴게 및 식음료 이용 공간입니다. 전시 관람 중 편안하게 휴식을 취하실 수 있습니다.',
    relatedBooths: [],
    zone: '서측 편의시설',
    searchBlob: 'FAC-CAFE 카페테리아 CAFETERIA 휴게공간'
  });

  itemMap.set(DATA.facilities.seminar.id, {
    ...DATA.facilities.seminar,
    type: 'facility',
    nameKo: DATA.facilities.seminar.name,
    nameEn: 'Seminar Hall',
    displayName: '세미나장 (Seminar Hall)',
    locationText: '코엑스 1층 B홀 서측 세미나장 (P-01 ~ P-03 부스 상단)',
    intro: '12월 17일(목)부터 12월 20일(일)까지 4일간 공예 사진, 컬러 브랜딩, 계약·법률, 부스 VMD, 글로벌 진출 등 총 11개 전문 강연이 진행되는 공식 세미나장입니다.',
    relatedBooths: [],
    zone: '서측 부대시설',
    searchBlob: 'FAC-SEMINAR 세미나장 SEMINAR 강연장'
  });

  // 구역(Zone)별 바운딩 박스 사전 계산 (구역 필터 클릭 시 즉시 화면 이동용)
  const zoneBoundsMap = new Map();
  DATA.zones.forEach((z) => {
    const zBooths = DATA.booths.filter((b) => b.zone === z);
    if (!zBooths.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    zBooths.forEach((b) => {
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x + b.w > maxX) maxX = b.x + b.w;
      if (b.y + b.h > maxY) maxY = b.y + b.h;
    });
    zoneBoundsMap.set(z, {
      x: minX,
      y: minY,
      w: maxX - minX,
      h: maxY - minY
    });
  });

  const dom = {};
  let lastBoothTrigger = null;
  let lastSeminarTrigger = null;

  function loadBookmarks() {
    try {
      const raw = localStorage.getItem(STORAGE_BOOKMARKS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveBookmarks() {
    try {
      localStorage.setItem(STORAGE_BOOKMARKS_KEY, JSON.stringify(Array.from(state.bookmarks)));
    } catch (_) {}
  }

  function loadCustomIntros() {
    try {
      const raw = localStorage.getItem(STORAGE_CUSTOM_INTRO_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveCustomIntros() {
    try {
      localStorage.setItem(STORAGE_CUSTOM_INTRO_KEY, JSON.stringify(state.customIntros));
    } catch (_) {}
  }

  function getEffectiveIntro(item) {
    if (state.customIntros[item.id]) {
      return state.customIntros[item.id];
    }
    return item.intro || item.desc || '';
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function debounce(fn, delay) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  function createSvgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function getCategoryMeta(catId) {
    return DATA.categories.find((c) => c.id === catId) || DATA.categories[5];
  }

  function getSubCategoryMeta(subId) {
    if (!subId || !Array.isArray(DATA.standardSubcategories)) return null;
    return DATA.standardSubcategories.find((s) => s.id === subId) || null;
  }

  function syncBodyModalLock() {
    const anyOpen =
      dom.modalBackdrop.classList.contains('open') ||
      dom.seminarModalBackdrop.classList.contains('open');
    document.body.classList.toggle('modal-open', anyOpen);
  }

  // ==========================================
  // 1. 헤더 '상세 정보 보기' 폴딩 토글
  // ==========================================
  function toggleHeaderDetail() {
    state.isHeaderExpanded = !state.isHeaderExpanded;
    dom.btnFoldInfo.setAttribute('aria-expanded', String(state.isHeaderExpanded));
    dom.foldBtnLabel.textContent = state.isHeaderExpanded ? '상세 정보 접기' : '상세 정보 보기';
    if (state.isHeaderExpanded) {
      dom.headerDetailPanel.removeAttribute('hidden');
    } else {
      dom.headerDetailPanel.setAttribute('hidden', '');
    }
  }

  // ==========================================
  // 2. SVG 배치도 일괄 렌더링 (DocumentFragment 최적화)
  // ==========================================
  function renderFloorPlan() {
    const svg = dom.svg;
    svg.setAttribute('viewBox', `0 0 ${DATA.svg.width} ${DATA.svg.height}`);

    const viewportLayer = createSvgEl('g', { id: 'viewport-layer' });
    const frag = document.createDocumentFragment();

    // 외벽 폴리곤
    const wallPoints = DATA.svg.wallPolygon.map((pt) => pt.join(',')).join(' ');
    frag.appendChild(createSvgEl('polygon', {
      points: wallPoints,
      class: 'hall-wall'
    }));

    // 카페테리아
    const cafe = DATA.facilities.cafeteria;
    const cafeGroup = createSvgEl('g', {
      class: 'facility-node',
      'data-item-id': cafe.id,
      'data-cat': 'cafeteria',
      role: 'button',
      tabindex: '0',
      'aria-label': '카페테리아 상세 보기'
    });
    cafeGroup.appendChild(createSvgEl('rect', {
      x: cafe.x, y: cafe.y, width: cafe.w, height: cafe.h,
      fill: '#ffcccc', stroke: '#e59898', 'stroke-width': 1.2, rx: 3
    }));
    const cx = cafe.x + cafe.w / 2;
    const cy = cafe.y + cafe.h / 2 - 14;
    cafeGroup.appendChild(createSvgEl('rect', {
      x: cx - 22, y: cy - 22, width: 44, height: 30, rx: 3,
      fill: '#fff5ee', stroke: '#5a3826', 'stroke-width': 1.5
    }));
    cafeGroup.appendChild(createSvgEl('path', {
      d: `M ${cx - 25} ${cy - 22} L ${cx + 25} ${cy - 22} L ${cx + 22} ${cy - 12} L ${cx - 22} ${cy - 12} Z`,
      fill: '#e05a47', stroke: '#5a3826', 'stroke-width': 1.3
    }));
    const cafeText = createSvgEl('text', {
      x: cx, y: cy + 32, fill: '#1e2024', 'font-size': 21, 'font-weight': 800, 'text-anchor': 'middle'
    });
    cafeText.textContent = '카페테리아';
    cafeGroup.appendChild(cafeText);
    frag.appendChild(cafeGroup);

    // 세미나장
    const sem = DATA.facilities.seminar;
    const semGroup = createSvgEl('g', {
      class: 'facility-node',
      'data-item-id': sem.id,
      'data-cat': 'seminar',
      role: 'button',
      tabindex: '0',
      'aria-label': '세미나장 상세 보기'
    });
    semGroup.appendChild(createSvgEl('rect', {
      x: sem.x, y: sem.y, width: sem.w, height: sem.h,
      fill: '#ffffcc', stroke: '#d8c95b', 'stroke-width': 1.2, rx: 3
    }));
    const semText = createSvgEl('text', {
      x: sem.x + sem.w / 2, y: sem.y + sem.h / 2 + 4,
      fill: '#1e2024', 'font-size': 21, 'font-weight': 800, 'text-anchor': 'middle'
    });
    semText.textContent = '세미나장';
    semGroup.appendChild(semText);
    frag.appendChild(semGroup);

    // 전체 417개 출품 부스 셀
    const boothsLayer = createSvgEl('g', { id: 'booths-layer' });
    DATA.booths.forEach((booth) => {
      const boothAttrs = {
        class: 'booth-node' + (state.bookmarks.has(booth.id) ? ' bookmarked' : ''),
        'data-item-id': booth.id,
        'data-cat': booth.category,
        'data-zone': booth.zone,
        role: 'button',
        tabindex: '0',
        'aria-label': `${booth.id} ${booth.nameKo || ''} 부스 상세 정보 열기`
      };
      if (booth.subCategory) {
        boothAttrs['data-subcat'] = booth.subCategory;
      }
      const g = createSvgEl('g', boothAttrs);
      g.appendChild(createSvgEl('rect', {
        x: booth.x,
        y: booth.y,
        width: booth.w,
        height: booth.h,
        rx: 1.4
      }));

      const minDim = Math.min(booth.w, booth.h);
      const fontSize = minDim > 45 ? 10.5 : minDim > 28 ? 7.6 : 6.4;
      const isFav = state.bookmarks.has(booth.id);
      const label = createSvgEl('text', {
        x: booth.x + booth.w / 2,
        y: booth.y + booth.h / 2,
        class: 'booth-label',
        'font-size': fontSize
      });
      const starSpan = createSvgEl('tspan', {
        class: 'booth-fav-star',
        display: isFav ? 'inline' : 'none'
      });
      starSpan.textContent = '★ ';
      const codeSpan = createSvgEl('tspan', {
        class: 'booth-code-text'
      });
      codeSpan.textContent = booth.id;
      label.appendChild(starSpan);
      label.appendChild(codeSpan);
      g.appendChild(label);
      boothsLayer.appendChild(g);
    });
    frag.appendChild(boothsLayer);

    // 기둥, 소화전, 출입구, 서비스센터, 화장실
    const structLayer = createSvgEl('g', { id: 'structure-layer', 'pointer-events': 'none' });
    DATA.facilities.pillars.forEach((p) => {
      structLayer.appendChild(createSvgEl('rect', {
        x: p.x, y: p.y, width: p.w, height: p.h, fill: '#111317'
      }));
      if (p.hydrant === 'right') {
        structLayer.appendChild(createSvgEl('rect', {
          x: p.x + p.w - 4.2, y: p.y + 2, width: 2.8, height: p.h - 4, fill: '#ef1c1c'
        }));
      } else if (p.hydrant === 'left') {
        structLayer.appendChild(createSvgEl('rect', {
          x: p.x + 1.6, y: p.y + 2, width: 2.8, height: p.h - 4, fill: '#ef1c1c'
        }));
      }
    });

    DATA.facilities.roundMarkers.forEach((m) => {
      structLayer.appendChild(createSvgEl('ellipse', {
        cx: m.x + m.w / 2, cy: m.y + m.h / 2, rx: m.w / 2, ry: m.h / 2, fill: '#111317'
      }));
    });

    DATA.facilities.entrances.forEach((ent) => {
      structLayer.appendChild(createSvgEl('rect', {
        x: ent.x, y: ent.y, width: ent.w, height: ent.h, fill: '#cf0e36', rx: 2
      }));
      const t = createSvgEl('text', {
        x: ent.x + ent.w / 2, y: ent.y + ent.h / 2 + 0.5,
        fill: '#ffffff', 'font-size': 8.6, 'font-weight': 800,
        'text-anchor': 'middle', 'dominant-baseline': 'central'
      });
      t.textContent = '출입구 Entrance / Exit';
      structLayer.appendChild(t);
    });

    const svc = DATA.facilities.serviceCenter;
    structLayer.appendChild(createSvgEl('rect', {
      x: svc.x, y: svc.y, width: svc.w, height: svc.h, fill: '#828282', rx: 1.5
    }));
    const svcText = createSvgEl('text', {
      x: svc.x + svc.w / 2, y: svc.y + svc.h / 2 + 0.4,
      fill: '#ffffff', 'font-size': 6.4, 'font-weight': 700,
      'text-anchor': 'middle', 'dominant-baseline': 'central'
    });
    svcText.textContent = '서비스센터';
    structLayer.appendChild(svcText);

    DATA.facilities.restrooms.forEach((wc) => {
      const cxWc = wc.x + wc.w / 2;
      const cyWc = wc.y + wc.h / 2;
      const color = wc.type === 'men' ? '#0c76c4' : '#f7778f';
      structLayer.appendChild(createSvgEl('circle', {
        cx: cxWc, cy: cyWc - 4, r: 2.3, fill: color
      }));
      structLayer.appendChild(createSvgEl('rect', {
        x: cxWc - 2.6, y: cyWc - 1, width: 5.2, height: 7.5, rx: 1.5, fill: color
      }));
    });

    frag.appendChild(structLayer);

    const focusLayer = createSvgEl('g', { id: 'focus-layer' });
    frag.appendChild(focusLayer);

    viewportLayer.appendChild(frag);
    svg.appendChild(viewportLayer);
    dom.viewportLayer = viewportLayer;
    dom.focusLayer = focusLayer;
  }

  // ==========================================
  // 3. 좌측 컨트롤 패널 렌더링
  // ==========================================
  function renderControls() {
    const counts = {
      all: DATA.booths.length,
      experience: 0,
      special: 0,
      standard: 0
    };
    const subCounts = {};
    DATA.booths.forEach((b) => {
      counts[b.category] = (counts[b.category] || 0) + 1;
      if (b.subCategory) {
        subCounts[b.subCategory] = (subCounts[b.subCategory] || 0) + 1;
      }
    });

    const filterCategories = DATA.categories.filter(
      (cat) => cat.id !== 'seminar' && cat.id !== 'cafeteria'
    );

    const legendFrag = document.createDocumentFragment();
    filterCategories.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'legend-btn' + (state.activeCategory === cat.id ? ' active' : '');
      btn.dataset.catId = cat.id;

      const swatchStyle = cat.id === 'all'
        ? `background: ${cat.color}; border-color: ${cat.color};`
        : `background: ${cat.color}; border-color: ${cat.border};`;

      btn.innerHTML = `
        <span class="legend-left">
          <span class="swatch" style="${swatchStyle}"></span>
          <span>${escapeHtml(cat.name)}</span>
        </span>
        <span class="legend-count">${counts[cat.id]}</span>
      `;
      legendFrag.appendChild(btn);

      // '일반 참가 부스' 바로 아래에 일반 참가 부스 세부 카테고리 목록 함께 표기
      if (cat.id === 'standard' && Array.isArray(DATA.standardSubcategories)) {
        const groupBox = document.createElement('div');
        groupBox.className = 'subcat-group-box';

        const headerDiv = document.createElement('div');
        headerDiv.className = 'subcat-group-header';
        headerDiv.innerHTML = `
          <span>일반 참가 부스 세부 분야 (${DATA.standardSubcategories.length})</span>
          <button type="button" class="subcat-toggle-btn" id="btn-toggle-subcats" aria-expanded="${state.isSubcatExpanded}">
            ${state.isSubcatExpanded ? '접기 ▴' : '펼치기 ▾'}
          </button>
        `;
        groupBox.appendChild(headerDiv);

        const subGrid = document.createElement('div');
        subGrid.className = 'subcat-grid';
        subGrid.id = 'subcat-grid';
        if (!state.isSubcatExpanded) {
          subGrid.setAttribute('hidden', '');
        }

        DATA.standardSubcategories.forEach((sub) => {
          const subBtn = document.createElement('button');
          subBtn.type = 'button';
          subBtn.className = 'legend-btn subcat-btn' + (state.activeCategory === sub.id ? ' active' : '');
          subBtn.dataset.catId = sub.id;
          subBtn.innerHTML = `
            <span class="legend-left">
              <span class="swatch" style="background:${sub.color};border-color:${sub.border};"></span>
              <span>${escapeHtml(sub.name)}</span>
            </span>
            <span class="legend-count">${subCounts[sub.id] || 0}</span>
          `;
          subGrid.appendChild(subBtn);
        });

        groupBox.appendChild(subGrid);
        legendFrag.appendChild(groupBox);
      }
    });

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = 'legend-btn' + (state.activeCategory === 'bookmarks' ? ' active' : '');
    favBtn.dataset.catId = 'bookmarks';
    favBtn.innerHTML = `
      <span class="legend-left">
        <span class="swatch" style="background:#ffe066;border-color:#d99b00;"></span>
        <span>★ 관심 부스 모아보기</span>
      </span>
      <span class="legend-count" id="fav-legend-count">${state.bookmarks.size}</span>
    `;
    legendFrag.appendChild(favBtn);

    dom.legendGrid.innerHTML = '';
    dom.legendGrid.appendChild(legendFrag);

    const zoneFrag = document.createDocumentFragment();
    ['ALL', ...DATA.zones].forEach((z) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'zone-chip' + (state.activeZone === z ? ' active' : '');
      chip.dataset.zone = z;
      chip.textContent = z === 'ALL' ? '전체 구역' : `${z}구역`;
      zoneFrag.appendChild(chip);
    });
    dom.zoneChips.innerHTML = '';
    dom.zoneChips.appendChild(zoneFrag);
  }

  // ==========================================
  // 4. 필터링 적용
  // ==========================================
  function applyFilters() {
    const q = state.searchQuery.trim().toUpperCase();
    let visibleCount = 0;

    const nodes = dom.svg.querySelectorAll('[data-item-id]');
    nodes.forEach((node) => {
      const id = node.getAttribute('data-item-id');
      const cat = node.getAttribute('data-cat');
      const zone = node.getAttribute('data-zone') || '';
      const item = itemMap.get(id);

      const subcat = node.getAttribute('data-subcat') || '';
      let matchCat = true;
      if (state.activeCategory === 'bookmarks') {
        matchCat = state.bookmarks.has(id);
      } else if (state.activeCategory.startsWith('std_')) {
        matchCat = subcat === state.activeCategory;
      } else if (state.activeCategory !== 'all') {
        matchCat = cat === state.activeCategory;
      }

      const matchZone = state.activeZone === 'ALL' || zone === state.activeZone;
      const matchQuery = !q || (item && item.searchBlob.includes(q));

      const matched = matchCat && matchZone && matchQuery;
      node.classList.toggle('dimmed', !matched);
      if (matched && item && item.type === 'booth') visibleCount++;
    });

    dom.visibleCount.textContent = `${visibleCount}개 표시 중`;

    dom.legendGrid.querySelectorAll('.legend-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.catId === state.activeCategory);
    });
    dom.zoneChips.querySelectorAll('.zone-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.zone === state.activeZone);
    });
  }

  // ==========================================
  // 5. 부스 셀 선택 & 부스 상세 정보 팝업 열기
  // ==========================================
  function selectItem(itemId, options = {}) {
    const { focusViewport = false, openPopup = true } = options;
    const item = itemMap.get(itemId);
    if (!item) return;

    state.selectedId = itemId;

    dom.svg.querySelectorAll('.selected').forEach((el) => el.classList.remove('selected'));
    const targetNode = dom.svg.querySelector(`[data-item-id="${itemId}"]`);
    if (targetNode) {
      targetNode.classList.add('selected');
    }

    dom.focusLayer.innerHTML = '';
    dom.focusLayer.appendChild(createSvgEl('rect', {
      x: item.x - 3,
      y: item.y - 3,
      width: item.w + 6,
      height: item.h + 6,
      rx: 4,
      class: 'focus-ring'
    }));

    if (focusViewport) {
      focusOnRect(item.x, item.y, item.w, item.h);
    }

    if (openPopup) {
      openBoothModal(item);
    }
  }

  // ==========================================
  // 6. 팝업 1: 부스 상세 정보 모달
  // ==========================================
  function openBoothModal(item) {
    if (dom.seminarModalBackdrop.classList.contains('open')) {
      closeSeminarModal(false);
    }
    lastBoothTrigger = document.activeElement;
    const catMeta = getCategoryMeta(item.category);
    const subMeta = getSubCategoryMeta(item.subCategory);
    const isBookmarked = state.bookmarks.has(item.id);

    dom.modalCategoryPill.style.background = subMeta ? subMeta.color : catMeta.color;
    dom.modalCategoryPill.style.borderColor = subMeta ? subMeta.border : 'rgba(0, 0, 0, 0.15)';
    dom.modalCategoryPill.textContent = subMeta
      ? `${catMeta.name} · ${subMeta.name}`
      : catMeta.name;

    const koName = item.nameKo || item.name || item.id;
    const enName = item.nameEn || '';
    dom.modalBoothName.innerHTML = `
      ${escapeHtml(koName)}
      ${enName ? `<span class="modal-booth-en">${escapeHtml(enName)}</span>` : ''}
    `;

    const badgeCode = item.type === 'facility' ? (item.id === 'FAC-CAFE' ? '카페테리아' : '세미나장') : item.id;
    const posDesc = item.locationText
      ? item.locationText.replace(new RegExp('^' + item.id + '\s*\((.*)\)$'), '$1')
      : `${item.zone}구역`;

    let relatedHtml = '';
    if (item.relatedBooths && item.relatedBooths.length > 0) {
      const btns = item.relatedBooths
        .map((code) => `<button type="button" class="related-booth-btn" data-jump-booth="${escapeHtml(code)}">${escapeHtml(code)}</button>`)
        .join('');
      relatedHtml = `<div class="modal-related-booths"><span>함께 운영하는 부스:</span>${btns}</div>`;
    }

    dom.modalBoothLocation.innerHTML = `
      <div class="modal-location-row">
        <span class="modal-code-chip">${escapeHtml(badgeCode)}</span>
        <span class="modal-location-text">${escapeHtml(posDesc)}</span>
      </div>
      ${relatedHtml}
    `;

    const currentIntro = getEffectiveIntro(item);
    dom.modalBoothIntro.textContent = currentIntro;
    dom.modalIntroTextarea.value = currentIntro;
    dom.modalEditBox.classList.remove('visible');

    syncModalBookmarkButton(item.id, isBookmarked);

    if (item.id === 'FAC-SEMINAR') {
      dom.modalLocateBtn.textContent = '세미나 시간표 팝업 보기';
    } else {
      dom.modalLocateBtn.textContent = '배치도에서 위치 확대';
    }

    dom.modalBackdrop.classList.add('open');
    dom.modalBackdrop.setAttribute('aria-hidden', 'false');
    syncBodyModalLock();
    dom.modalCloseBtn.focus();
  }

  function closeBoothModal(restoreFocus = true) {
    if (!dom.modalBackdrop.classList.contains('open')) return;
    dom.modalBackdrop.classList.remove('open');
    dom.modalBackdrop.setAttribute('aria-hidden', 'true');
    syncBodyModalLock();
    if (restoreFocus && lastBoothTrigger && typeof lastBoothTrigger.focus === 'function') {
      lastBoothTrigger.focus();
    }
  }

  // ==========================================
  // 7. 팝업 2: 세미나 시간표 모달
  // ==========================================
  function openSeminarModal() {
    if (dom.modalBackdrop.classList.contains('open')) {
      closeBoothModal(false);
    }
    lastSeminarTrigger = document.activeElement;
    dom.seminarModalBackdrop.classList.add('open');
    dom.seminarModalBackdrop.setAttribute('aria-hidden', 'false');
    syncBodyModalLock();
    dom.seminarModalCloseBtn.focus();
  }

  function closeSeminarModal(restoreFocus = true) {
    if (!dom.seminarModalBackdrop.classList.contains('open')) return;
    dom.seminarModalBackdrop.classList.remove('open');
    dom.seminarModalBackdrop.setAttribute('aria-hidden', 'true');
    syncBodyModalLock();
    if (restoreFocus && lastSeminarTrigger && typeof lastSeminarTrigger.focus === 'function') {
      lastSeminarTrigger.focus();
    }
  }

  function syncModalBookmarkButton(id, isBookmarked) {
    dom.modalBookmarkBtn.classList.toggle('bookmarked', isBookmarked);
    dom.modalBookmarkBtn.textContent = isBookmarked ? '★ 관심 부스 저장됨' : '☆ 관심 부스 저장';
    dom.modalBookmarkBtn.dataset.targetId = id;
  }

  function toggleBookmark(id) {
    if (state.bookmarks.has(id)) {
      state.bookmarks.delete(id);
    } else {
      state.bookmarks.add(id);
    }
    saveBookmarks();

    const isBookmarked = state.bookmarks.has(id);
    const node = dom.svg.querySelector(`[data-item-id="${id}"]`);
    if (node) {
      node.classList.toggle('bookmarked', isBookmarked);
      const starSpan = node.querySelector('.booth-fav-star');
      if (starSpan) {
        starSpan.setAttribute('display', isBookmarked ? 'inline' : 'none');
      }
    }
    const favCountEl = document.getElementById('fav-legend-count');
    if (favCountEl) favCountEl.textContent = String(state.bookmarks.size);

    renderBookmarkTags();
    if (state.selectedId === id) {
      syncModalBookmarkButton(id, isBookmarked);
    }
    if (state.activeCategory === 'bookmarks') {
      applyFilters();
    }
  }

  function renderBookmarkTags() {
    if (state.bookmarks.size === 0) {
      dom.bookmarkList.innerHTML = '<span style="font-size:0.8rem;color:var(--text-muted);">저장된 관심 부스가 없습니다. 부스를 클릭해 저장해 보세요.</span>';
      return;
    }
    const frag = document.createDocumentFragment();
    Array.from(state.bookmarks).sort().forEach((id) => {
      const item = itemMap.get(id);
      if (!item) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bookmark-tag';
      btn.dataset.bookmarkId = id;
      const label = item.type === 'facility' ? item.nameKo : `${id} ${item.nameKo}`;
      btn.textContent = `★ ${label}`;
      frag.appendChild(btn);
    });
    dom.bookmarkList.innerHTML = '';
    dom.bookmarkList.appendChild(frag);
  }

  // ==========================================
  // 8. GPU 가속 SVG 뷰포트 줌 & 팬
  // ==========================================
  let rafPending = false;
  let viewportAnimId = null;

  function cancelViewportAnim() {
    if (viewportAnimId !== null) {
      cancelAnimationFrame(viewportAnimId);
      viewportAnimId = null;
    }
  }

  function scheduleViewportUpdate() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      dom.viewportLayer.setAttribute(
        'transform',
        `translate(${state.tx.toFixed(2)}, ${state.ty.toFixed(2)}) scale(${state.scale.toFixed(4)})`
      );
      dom.zoomReadout.textContent = `${Math.round(state.scale * 100)}%`;
    });
  }

  function animateViewportTo(targetScale, targetTx, targetTy, duration = 340) {
    cancelViewportAnim();
    const startScale = state.scale;
    const startTx = state.tx;
    const startTy = state.ty;
    const startTime = performance.now();

    function step(now) {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // easeOutCubic
      const ease = 1 - Math.pow(1 - t, 3);

      state.scale = startScale + (targetScale - startScale) * ease;
      state.tx = startTx + (targetTx - startTx) * ease;
      state.ty = startTy + (targetTy - startTy) * ease;

      dom.viewportLayer.setAttribute(
        'transform',
        `translate(${state.tx.toFixed(2)}, ${state.ty.toFixed(2)}) scale(${state.scale.toFixed(4)})`
      );
      dom.zoomReadout.textContent = `${Math.round(state.scale * 100)}%`;

      if (t < 1) {
        viewportAnimId = requestAnimationFrame(step);
      } else {
        viewportAnimId = null;
      }
    }

    viewportAnimId = requestAnimationFrame(step);
  }

  function resetViewport(animate = false) {
    if (animate) {
      animateViewportTo(1, 0, 0);
    } else {
      cancelViewportAnim();
      state.scale = 1;
      state.tx = 0;
      state.ty = 0;
      scheduleViewportUpdate();
    }
  }

  function zoomAtPoint(factor, clientX, clientY) {
    const rect = dom.svg.getBoundingClientRect();
    const svgRatioX = DATA.svg.width / rect.width;
    const svgRatioY = DATA.svg.height / rect.height;
    const ratio = Math.max(svgRatioX, svgRatioY);

    const offsetX = (rect.width * ratio - DATA.svg.width) / 2;
    const offsetY = (rect.height * ratio - DATA.svg.height) / 2;

    const px = (clientX - rect.left) * ratio - offsetX;
    const py = (clientY - rect.top) * ratio - offsetY;

    const nextScale = Math.min(state.maxScale, Math.max(state.minScale, state.scale * factor));
    const actualFactor = nextScale / state.scale;

    state.tx = px - (px - state.tx) * actualFactor;
    state.ty = py - (py - state.ty) * actualFactor;
    state.scale = nextScale;
    scheduleViewportUpdate();
  }

  function focusOnRect(x, y, w, h) {
    const targetScale = Math.min(2.8, Math.max(1.8, 220 / Math.max(w, h)));
    const cx = x + w / 2;
    const cy = y + h / 2;
    const targetTx = DATA.svg.width / 2 - cx * targetScale;
    const targetTy = DATA.svg.height / 2 - cy * targetScale;
    animateViewportTo(targetScale, targetTx, targetTy);
  }

  function focusOnZone(zone) {
    if (!zone || zone === 'ALL') {
      resetViewport(true);
      return;
    }
    const bounds = zoneBoundsMap.get(zone);
    if (!bounds) return;

    const padX = 70;
    const padY = 48;
    const fitScaleX = DATA.svg.width / (bounds.w + padX * 2);
    const fitScaleY = DATA.svg.height / (bounds.h + padY * 2);
    const fitScale = Math.min(fitScaleX, fitScaleY);

    // 단일 세로열 구역(B~L)은 가독성을 위해 적정 확대 배율(최소 1.45x ~ 최대 2.4x) 적용,
    // 전시장 외곽 전체에 걸친 구역(A, P)은 구역 전체가 한눈에 들어오면서 중심으로 이동하도록 조정
    const isWideZone = bounds.w > 300;
    const targetScale = isWideZone
      ? Math.min(1.6, Math.max(1.12, fitScale))
      : Math.min(2.4, Math.max(1.48, fitScale));

    const cx = bounds.x + bounds.w / 2;
    const cy = bounds.y + bounds.h / 2;
    const targetTx = DATA.svg.width / 2 - cx * targetScale;
    const targetTy = DATA.svg.height / 2 - cy * targetScale;

    animateViewportTo(targetScale, targetTx, targetTy, 360);
  }

  function setupViewportInteractions() {
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let originTx = 0;
    let originTy = 0;
    let moved = false;

    // 멀티터치(투터치 핀치 줌 & 투터치 드래그 패닝) 상태
    const activePointers = new Map();
    let isPinching = false;
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let pinchStartMidX = 0;
    let pinchStartMidY = 0;
    let pinchOriginTx = 0;
    let pinchOriginTy = 0;

    function clientToSvgPoint(clientX, clientY) {
      const rect = dom.svg.getBoundingClientRect();
      const svgRatioX = DATA.svg.width / rect.width;
      const svgRatioY = DATA.svg.height / rect.height;
      const ratio = Math.max(svgRatioX, svgRatioY);
      const offsetX = (rect.width * ratio - DATA.svg.width) / 2;
      const offsetY = (rect.height * ratio - DATA.svg.height) / 2;
      return {
        x: (clientX - rect.left) * ratio - offsetX,
        y: (clientY - rect.top) * ratio - offsetY,
        ratio
      };
    }

    function getPinchMetrics(p1, p2) {
      const dx = p2.clientX - p1.clientX;
      const dy = p2.clientY - p1.clientY;
      const dist = Math.hypot(dx, dy);
      const mid = clientToSvgPoint((p1.clientX + p2.clientX) / 2, (p1.clientY + p2.clientY) / 2);
      return { dist, midX: mid.x, midY: mid.y };
    }

    function beginSinglePointerDrag(pt) {
      isPinching = false;
      isDragging = true;
      moved = false;
      startX = pt.clientX;
      startY = pt.clientY;
      originTx = state.tx;
      originTy = state.ty;
      dom.mapViewport.classList.add('dragging');
    }

    function beginTwoTouchGesture() {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return;
      const m = getPinchMetrics(pts[0], pts[1]);
      isDragging = false;
      isPinching = true;
      moved = true;
      pinchStartDist = Math.max(12, m.dist);
      pinchStartScale = state.scale;
      pinchStartMidX = m.midX;
      pinchStartMidY = m.midY;
      pinchOriginTx = state.tx;
      pinchOriginTy = state.ty;
      dom.mapViewport.classList.add('dragging');
    }

    dom.mapViewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      cancelViewportAnim();
      const factor = e.deltaY < 0 ? 1.16 : 0.86;
      zoomAtPoint(factor, e.clientX, e.clientY);
    }, { passive: false });

    dom.mapViewport.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelViewportAnim();
      activePointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

      if (activePointers.size >= 2) {
        beginTwoTouchGesture();
      } else if (activePointers.size === 1) {
        beginSinglePointerDrag(e);
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

      if (activePointers.size >= 2) {
        if (!isPinching) {
          beginTwoTouchGesture();
        }
        const pts = Array.from(activePointers.values());
        const m = getPinchMetrics(pts[0], pts[1]);
        const rawScale = pinchStartScale * (m.dist / pinchStartDist);
        const nextScale = Math.min(state.maxScale, Math.max(state.minScale, rawScale));

        // 두 손가락 중점 기준 핀치 줌 + 투터치 드래그 동시 반영
        const panDx = m.midX - pinchStartMidX;
        const panDy = m.midY - pinchStartMidY;
        const scaleRatio = nextScale / pinchStartScale;

        state.scale = nextScale;
        state.tx = m.midX - (pinchStartMidX - pinchOriginTx) * scaleRatio + panDx * (scaleRatio > 1 ? 0.35 : 1);
        state.ty = m.midY - (pinchStartMidY - pinchOriginTy) * scaleRatio + panDy * (scaleRatio > 1 ? 0.35 : 1);
        // 핀치 중심점 고정 + 투터치 드래그 이동을 직관적으로 결합
        state.tx = m.midX - (pinchStartMidX - pinchOriginTx) * scaleRatio;
        state.ty = m.midY - (pinchStartMidY - pinchOriginTy) * scaleRatio;
        scheduleViewportUpdate();
        return;
      }

      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;

      const rect = dom.svg.getBoundingClientRect();
      const ratio = Math.max(DATA.svg.width / rect.width, DATA.svg.height / rect.height);
      state.tx = originTx + dx * ratio;
      state.ty = originTy + dy * ratio;
      scheduleViewportUpdate();
    });

    function handlePointerRelease(e) {
      if (activePointers.has(e.pointerId)) {
        activePointers.delete(e.pointerId);
      }
      if (activePointers.size >= 2) {
        beginTwoTouchGesture();
      } else if (activePointers.size === 1) {
        const remaining = Array.from(activePointers.values())[0];
        beginSinglePointerDrag(remaining);
      } else {
        isPinching = false;
        isDragging = false;
        dom.mapViewport.classList.remove('dragging');
      }
    }

    window.addEventListener('pointerup', handlePointerRelease);
    window.addEventListener('pointercancel', handlePointerRelease);

    dom.svg.addEventListener('click', (e) => {
      if (moved) return;
      const target = e.target.closest('[data-item-id]');
      if (target) {
        selectItem(target.getAttribute('data-item-id'), { focusViewport: false, openPopup: true });
      }
    });

    dom.svg.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const target = e.target.closest('[data-item-id]');
        if (target) {
          e.preventDefault();
          selectItem(target.getAttribute('data-item-id'), { focusViewport: false, openPopup: true });
        }
      }
    });

    dom.svg.addEventListener('mousemove', (e) => {
      const target = e.target.closest('[data-item-id]');
      if (!target || isDragging) {
        dom.tooltip.classList.remove('visible');
        return;
      }
      const id = target.getAttribute('data-item-id');
      const item = itemMap.get(id);
      if (!item) return;

      const label = item.type === 'facility'
        ? item.nameKo
        : `${item.id} · ${item.nameKo}${item.subCategoryName ? ' [' + item.subCategoryName + ']' : ''}`;
      dom.tooltip.textContent = label;

      const vpRect = dom.mapViewport.getBoundingClientRect();
      dom.tooltip.style.left = `${e.clientX - vpRect.left}px`;
      dom.tooltip.style.top = `${e.clientY - vpRect.top}px`;
      dom.tooltip.classList.add('visible');
    });

    dom.svg.addEventListener('mouseleave', () => {
      dom.tooltip.classList.remove('visible');
    });
  }

  // ==========================================
  // 9. 출품업체명 & 부스번호 자동완성 검색
  // ==========================================
  function renderSearchDropdown(query) {
    const q = query.trim().toUpperCase();
    if (!q) {
      dom.searchResults.classList.remove('visible');
      dom.searchResults.innerHTML = '';
      return;
    }

    const matches = [];
    for (const item of itemMap.values()) {
      if (item.searchBlob.includes(q)) {
        matches.push(item);
      }
    }

    matches.sort((a, b) => {
      const aExact = a.id.toUpperCase() === q || (a.nameKo && a.nameKo.toUpperCase() === q) ? 0 : 1;
      const bExact = b.id.toUpperCase() === q || (b.nameKo && b.nameKo.toUpperCase() === q) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aStarts = a.id.toUpperCase().startsWith(q) || (a.nameKo && a.nameKo.toUpperCase().startsWith(q)) ? 0 : 1;
      const bStarts = b.id.toUpperCase().startsWith(q) || (b.nameKo && b.nameKo.toUpperCase().startsWith(q)) ? 0 : 1;
      return aStarts - bStarts;
    });

    const topMatches = matches.slice(0, 15);
    if (topMatches.length === 0) {
      dom.searchResults.innerHTML = '<li class="search-result-item" style="color:var(--text-muted);cursor:default;">일치하는 출품업체 또는 부스가 없습니다.</li>';
      dom.searchResults.classList.add('visible');
      return;
    }

    const frag = document.createDocumentFragment();
    topMatches.forEach((m) => {
      const cat = getCategoryMeta(m.category);
      const catDisplay = m.subCategoryName ? `${cat.name} (${m.subCategoryName})` : cat.name;
      const li = document.createElement('li');
      li.className = 'search-result-item';
      li.tabIndex = 0;
      li.dataset.resultId = m.id;
      const codeBadge = m.type === 'facility' ? '시설' : m.id;
      li.innerHTML = `
        <div class="result-main">
          <span class="result-name">${escapeHtml(m.nameKo || m.name)}</span>
          <span class="result-sub">${m.nameEn ? escapeHtml(m.nameEn) + ' · ' : ''}${escapeHtml(catDisplay)}</span>
        </div>
        <span class="result-code-badge">${escapeHtml(codeBadge)}</span>
      `;
      frag.appendChild(li);
    });
    dom.searchResults.innerHTML = '';
    dom.searchResults.appendChild(frag);
    dom.searchResults.classList.add('visible');
  }

  // ==========================================
  // 10. 세미나 시간표 팝업 내부 렌더링
  // ==========================================
  function renderSeminarTabs() {
    const frag = document.createDocumentFragment();
    const tabs = [{ key: 'ALL', label: '전체 일정 (11)' }, ...DATA.seminars.map((d) => ({ key: d.dayKey, label: d.dateLabel }))];

    tabs.forEach((t) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-tab' + (state.activeDay === t.key ? ' active' : '');
      btn.dataset.dayKey = t.key;
      btn.textContent = t.label;
      frag.appendChild(btn);
    });

    dom.dayTabs.innerHTML = '';
    dom.dayTabs.appendChild(frag);
  }

  function renderSeminarTable() {
    const q = state.seminarQuery.trim().toLowerCase();
    const rowsFrag = document.createDocumentFragment();
    let totalRendered = 0;

    DATA.seminars.forEach((day) => {
      if (state.activeDay !== 'ALL' && state.activeDay !== day.dayKey) return;

      const matchedSessions = day.sessions.filter((s) => {
        if (!q) return true;
        return s.speaker.toLowerCase().includes(q) || s.topic.toLowerCase().includes(q) || s.tag.toLowerCase().includes(q);
      });

      matchedSessions.forEach((session, idx) => {
        totalRendered++;
        const tr = document.createElement('tr');

        if (idx === 0) {
          const tdDate = document.createElement('td');
          tdDate.className = 'td-date';
          tdDate.rowSpan = matchedSessions.length;
          tdDate.innerHTML = day.dateLabel.replace(' ', '<br>');
          tr.appendChild(tdDate);
        }

        const tdTime = document.createElement('td');
        tdTime.className = 'td-time';
        tdTime.textContent = session.time;
        tr.appendChild(tdTime);

        const tdTopic = document.createElement('td');
        tdTopic.innerHTML = `
          <span class="speaker-bracket">[${escapeHtml(session.speaker)}]</span>
          <span class="topic-highlight">${escapeHtml(session.topic)}</span>
          <span class="topic-tag">${escapeHtml(session.tag)}</span>
        `;
        tr.appendChild(tdTopic);

        rowsFrag.appendChild(tr);
      });
    });

    dom.seminarTbody.innerHTML = '';
    if (totalRendered === 0) {
      dom.seminarTbody.innerHTML = '<tr><td colspan="3" style="text-align:center;padding:24px;color:var(--text-muted);">검색 조건에 맞는 강연 일정이 없습니다.</td></tr>';
    } else {
      dom.seminarTbody.appendChild(rowsFrag);
    }
  }

  // ==========================================
  // 11. UI 및 팝업 이벤트 바인딩
  // ==========================================
  function syncRightMenuUI() {
    const isOn = state.isRightMenuVisible;
    const labelText = isOn ? '메뉴 닫기' : '메뉴 열기';
    if (dom.rightDrawerPanel) {
      dom.rightDrawerPanel.classList.toggle('menu-hidden', !isOn);
      dom.rightDrawerPanel.setAttribute('aria-hidden', String(!isOn));
    }
    if (dom.mapWorkspace) {
      dom.mapWorkspace.classList.toggle('right-menu-off', !isOn);
    }
    if (dom.btnToggleRightMenu) {
      dom.btnToggleRightMenu.setAttribute('aria-expanded', String(isOn));
      dom.btnToggleRightMenu.classList.toggle('is-off', !isOn);
    }
    if (dom.rightMenuToggleLabel) {
      dom.rightMenuToggleLabel.textContent = labelText;
    }
    if (dom.btnFloatingLeftHandle) {
      dom.btnFloatingLeftHandle.setAttribute('aria-expanded', String(isOn));
      dom.btnFloatingLeftHandle.classList.toggle('is-off', !isOn);
    }
    if (dom.floatingLeftHandleLabel) {
      dom.floatingLeftHandleLabel.textContent = labelText;
    }
  }

  function toggleRightMenu() {
    state.isRightMenuVisible = !state.isRightMenuVisible;
    syncRightMenuUI();
  }

  function bindUIEvents() {
    // 헤더 '상세 정보 보기' 폴딩 버튼
    dom.btnFoldInfo.addEventListener('click', toggleHeaderDetail);

    // 좌측 상단 핸들 버튼(메뉴 열기/닫기)
    if (dom.btnToggleRightMenu) {
      dom.btnToggleRightMenu.addEventListener('click', toggleRightMenu);
    }
    if (dom.btnFloatingLeftHandle) {
      dom.btnFloatingLeftHandle.addEventListener('click', toggleRightMenu);
    }

    // 검색창 외부 클릭 시 자동완성 드롭다운 닫기
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.header-search-wrap')) {
        dom.searchResults.classList.remove('visible');
      }
    });

    // 폴딩 영역 내부 '세미나 시간표 보기' 팝업 버튼
    dom.btnOpenSeminarModal.addEventListener('click', openSeminarModal);

    // 검색창
    const onSearchDebounced = debounce((val) => {
      state.searchQuery = val;
      applyFilters();
      renderSearchDropdown(val);
    }, 100);

    dom.searchInput.addEventListener('input', (e) => {
      const val = e.target.value;
      dom.searchClear.classList.toggle('visible', val.length > 0);
      onSearchDebounced(val);
    });

    dom.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const firstResult = dom.searchResults.querySelector('[data-result-id]');
        if (firstResult) {
          selectItem(firstResult.dataset.resultId, { focusViewport: true, openPopup: true });
          dom.searchResults.classList.remove('visible');
        }
      }
    });

    dom.searchClear.addEventListener('click', () => {
      dom.searchInput.value = '';
      dom.searchClear.classList.remove('visible');
      state.searchQuery = '';
      dom.searchResults.classList.remove('visible');
      applyFilters();
      dom.searchInput.focus();
    });

    dom.searchResults.addEventListener('click', (e) => {
      const itemEl = e.target.closest('[data-result-id]');
      if (!itemEl) return;
      selectItem(itemEl.dataset.resultId, { focusViewport: true, openPopup: true });
      dom.searchResults.classList.remove('visible');
    });

    dom.legendGrid.addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('#btn-toggle-subcats');
      if (toggleBtn) {
        state.isSubcatExpanded = !state.isSubcatExpanded;
        const subGrid = document.getElementById('subcat-grid');
        if (subGrid) {
          if (state.isSubcatExpanded) subGrid.removeAttribute('hidden');
          else subGrid.setAttribute('hidden', '');
        }
        toggleBtn.setAttribute('aria-expanded', String(state.isSubcatExpanded));
        toggleBtn.textContent = state.isSubcatExpanded ? '접기 ▴' : '펼치기 ▾';
        return;
      }

      const btn = e.target.closest('[data-cat-id]');
      if (!btn) return;
      const catId = btn.dataset.catId;
      state.activeCategory = state.activeCategory === catId && catId !== 'all' ? 'all' : catId;
      applyFilters();
    });

    dom.zoneChips.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-zone]');
      if (!chip) return;
      const z = chip.dataset.zone;
      state.activeZone = state.activeZone === z && z !== 'ALL' ? 'ALL' : z;
      applyFilters();
      focusOnZone(state.activeZone);

      // 모바일·태블릿 등 단일 컬럼 레이아웃에서는 배치도 화면이 보이도록 부드럽게 스크롤
      const vpRect = dom.mapViewport.getBoundingClientRect();
      if (vpRect.top < 0 || vpRect.bottom > window.innerHeight) {
        dom.mapViewport.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });

    dom.bookmarkList.addEventListener('click', (e) => {
      const tag = e.target.closest('[data-bookmark-id]');
      if (!tag) return;
      selectItem(tag.dataset.bookmarkId, { focusViewport: true, openPopup: true });
    });

    // 부스 상세 모달 이벤트
    dom.modalCloseBtn.addEventListener('click', () => closeBoothModal(true));
    dom.modalConfirmCloseBtn.addEventListener('click', () => closeBoothModal(true));

    dom.modalBackdrop.addEventListener('click', (e) => {
      if (e.target === dom.modalBackdrop) {
        closeBoothModal(true);
      }
    });

    dom.modalBookmarkBtn.addEventListener('click', () => {
      const targetId = dom.modalBookmarkBtn.dataset.targetId;
      if (targetId) toggleBookmark(targetId);
    });

    dom.modalLocateBtn.addEventListener('click', () => {
      if (!state.selectedId) return;
      const item = itemMap.get(state.selectedId);
      if (!item) return;
      if (item.id === 'FAC-SEMINAR') {
        openSeminarModal();
      } else {
        closeBoothModal(true);
        focusOnRect(item.x, item.y, item.w, item.h);
      }
    });

    dom.modalBoothLocation.addEventListener('click', (e) => {
      const jumpBtn = e.target.closest('[data-jump-booth]');
      if (!jumpBtn) return;
      selectItem(jumpBtn.dataset.jumpBooth, { focusViewport: true, openPopup: true });
    });

    dom.modalMemoToggle.addEventListener('click', () => {
      dom.modalEditBox.classList.toggle('visible');
      if (dom.modalEditBox.classList.contains('visible')) {
        dom.modalIntroTextarea.focus();
      }
    });

    dom.btnSaveIntro.addEventListener('click', () => {
      if (!state.selectedId) return;
      const val = dom.modalIntroTextarea.value.trim();
      if (val) {
        state.customIntros[state.selectedId] = val;
      } else {
        delete state.customIntros[state.selectedId];
      }
      saveCustomIntros();
      const item = itemMap.get(state.selectedId);
      dom.modalBoothIntro.textContent = getEffectiveIntro(item);
      dom.modalEditBox.classList.remove('visible');
    });

    dom.btnResetIntro.addEventListener('click', () => {
      if (!state.selectedId) return;
      delete state.customIntros[state.selectedId];
      saveCustomIntros();
      const item = itemMap.get(state.selectedId);
      const orig = getEffectiveIntro(item);
      dom.modalIntroTextarea.value = orig;
      dom.modalBoothIntro.textContent = orig;
      dom.modalEditBox.classList.remove('visible');
    });

    // 세미나 시간표 모달 이벤트
    dom.seminarModalCloseBtn.addEventListener('click', () => closeSeminarModal(true));
    dom.seminarModalConfirmClose.addEventListener('click', () => closeSeminarModal(true));

    dom.seminarModalBackdrop.addEventListener('click', (e) => {
      if (e.target === dom.seminarModalBackdrop) {
        closeSeminarModal(true);
      }
    });

    dom.dayTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-day-key]');
      if (!tab) return;
      state.activeDay = tab.dataset.dayKey;
      dom.dayTabs.querySelectorAll('.day-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.dayKey === state.activeDay);
      });
      renderSeminarTable();
    });

    dom.seminarSearch.addEventListener('input', debounce((e) => {
      state.seminarQuery = e.target.value;
      renderSeminarTable();
    }, 120));

    document.getElementById('btn-locate-seminar').addEventListener('click', () => {
      closeSeminarModal(false);
      selectItem('FAC-SEMINAR', { focusViewport: true, openPopup: false });
      document.getElementById('map-section').scrollIntoView({ behavior: 'smooth' });
    });

    // 전역 ESC 키 닫기 지원
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (dom.seminarModalBackdrop.classList.contains('open')) {
          closeSeminarModal(true);
        } else if (dom.modalBackdrop.classList.contains('open')) {
          closeBoothModal(true);
        }
      }
    });

    // 뷰포트 툴바 버튼
    document.getElementById('btn-zoom-in').addEventListener('click', () => {
      const r = dom.svg.getBoundingClientRect();
      zoomAtPoint(1.25, r.left + r.width / 2, r.top + r.height / 2);
    });
    document.getElementById('btn-zoom-out').addEventListener('click', () => {
      const r = dom.svg.getBoundingClientRect();
      zoomAtPoint(0.8, r.left + r.width / 2, r.top + r.height / 2);
    });
    document.getElementById('btn-zoom-reset').addEventListener('click', () => {
      state.activeCategory = 'all';
      state.activeZone = 'ALL';
      state.searchQuery = '';
      dom.searchInput.value = '';
      dom.searchClear.classList.remove('visible');
      dom.focusLayer.innerHTML = '';
      applyFilters();
      resetViewport();
    });
  }

  function init() {
    // 헤더 폴딩 DOM
    dom.btnFoldInfo = document.getElementById('btn-fold-info');
    dom.foldBtnLabel = document.getElementById('fold-btn-label');
    dom.headerDetailPanel = document.getElementById('header-detail-panel');
    dom.btnOpenSeminarModal = document.getElementById('btn-open-seminar-modal');

    // 메뉴 열기/닫기 핸들 DOM
    dom.mapWorkspace = document.getElementById('map-section');
    dom.rightDrawerPanel = document.getElementById('right-drawer-panel');
    dom.btnToggleRightMenu = document.getElementById('btn-toggle-right-menu');
    dom.rightMenuToggleLabel = document.getElementById('right-menu-toggle-label');
    dom.btnFloatingLeftHandle = document.getElementById('btn-floating-left-handle');
    dom.floatingLeftHandleLabel = document.getElementById('floating-left-handle-label');

    // 배치도 및 사이드바 DOM
    dom.svg = document.getElementById('floorplan-svg');
    dom.mapViewport = document.getElementById('map-viewport');
    dom.tooltip = document.getElementById('map-tooltip');
    dom.zoomReadout = document.getElementById('zoom-readout');
    dom.visibleCount = document.getElementById('visible-count');
    dom.searchInput = document.getElementById('booth-search');
    dom.searchClear = document.getElementById('search-clear');
    dom.searchResults = document.getElementById('search-results');
    dom.legendGrid = document.getElementById('legend-grid');
    dom.zoneChips = document.getElementById('zone-chips');
    dom.bookmarkList = document.getElementById('bookmark-list');

    // 부스 상세 모달 DOM
    dom.modalBackdrop = document.getElementById('booth-modal-backdrop');
    dom.modalCategoryPill = document.getElementById('modal-category-pill');
    dom.modalCloseBtn = document.getElementById('modal-close-btn');
    dom.modalConfirmCloseBtn = document.getElementById('modal-confirm-close-btn');
    dom.modalBoothName = document.getElementById('modal-booth-name');
    dom.modalBoothLocation = document.getElementById('modal-booth-location');
    dom.modalBoothIntro = document.getElementById('modal-booth-intro');
    dom.modalBookmarkBtn = document.getElementById('modal-bookmark-btn');
    dom.modalLocateBtn = document.getElementById('modal-locate-btn');
    dom.modalMemoToggle = document.getElementById('modal-memo-toggle');
    dom.modalEditBox = document.getElementById('modal-edit-box');
    dom.modalIntroTextarea = document.getElementById('modal-intro-textarea');
    dom.btnSaveIntro = document.getElementById('btn-save-intro');
    dom.btnResetIntro = document.getElementById('btn-reset-intro');

    // 세미나 시간표 모달 DOM
    dom.seminarModalBackdrop = document.getElementById('seminar-modal-backdrop');
    dom.seminarModalCloseBtn = document.getElementById('seminar-modal-close-btn');
    dom.seminarModalConfirmClose = document.getElementById('seminar-modal-confirm-close');
    dom.dayTabs = document.getElementById('day-tabs');
    dom.seminarTbody = document.getElementById('seminar-tbody');
    dom.seminarSearch = document.getElementById('seminar-search');

    renderFloorPlan();
    renderControls();
    renderBookmarkTags();
    renderSeminarTabs();
    renderSeminarTable();
    setupViewportInteractions();
    bindUIEvents();
    syncRightMenuUI();
    applyFilters();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
