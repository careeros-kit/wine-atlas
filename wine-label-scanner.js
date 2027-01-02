/* ==========================================================================
   와인 라벨 등급 스캐너 — wine-label-scanner.js  (v7, 2027-01-03)
   --------------------------------------------------------------------------
   「등급 명단」 탭의 「📷 라벨 스캔」 버튼과 바텀시트 「와인 라벨 등급 스캐너」.
   - OCR: Tesseract.js v5 — **처음 OCR을 실행할 때만** CDN에서 동적으로 내려받는다.
          (초기 페이지 로딩 시 외부 요청 0건. 피클 미니앱처럼 네트워크가 막힌 곳에서는
           불러오기에 실패하면 조용히 안내하고, 수동 텍스트 검색은 100% 오프라인으로 동작.)
   - 매칭: WINE_CLASSIFICATIONS(1,082 항목) + WINE_WINERIES(도감 253곳 / 와인 927개)를
           정규화(악센트 제거·약어 확장·노이즈 제거) + IDF 가중 토큰 퍼지 매칭.
   - 외부 서버/유료 API 없음. 사진은 브라우저 밖으로 나가지 않는다.
   ========================================================================== */
(function () {
  'use strict';

  var W = window;
  var UI = null;      /* DOM refs (built on init) */
  var CAM = { stream: null, facing: 'environment', live: false };
  var OCR = { worker: null, workerPromise: null, onLog: null, engineLoaded: false, lastRun: null };
  var TESS_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  var HIGH_CONF = 0.80;
  var MED_CONF = 0.45;
  var SINGLE_CAP = 0.40;

  /* ══════════════════════════════════════════════════════════════════
     1. 정규화 · 토큰화
     ══════════════════════════════════════════════════════════════════ */
  var ABBR = { ch: 'chateau', chx: 'chateaux', st: 'saint', ste: 'sainte', dom: 'domaine' };

  /* 라벨마다 반복되는 OCR 잡음(도수·용량·법규 문구 등) — 검색에서 제거 */
  var NOISE = {};
  ('vol alc alcohol alcohols ml cl l litre liters mis en bouteille bouteilles au aux product produce produit of appellation appellations ' +
   'controlee controle controler controlee controlees protegee protege aoc aop igp doc docg denominazione origine controllata garantita ' +
   'indicazione geografica tipica vin wine wines contains sulphites sulfite sulfites sulphite bottled bottling embouteille embouteillee ' +
   'embotellado embotellada embotellat producido producto elaborado elaborada seit est since founded annees annee eleve elevee barriques ' +
   'futs foudres vendange vendanges recolte harvested harvest manual hand vegan organic biodynamic demeter gluten free pct ' +
   'appellation d origine d origine controlee vin de france mis en bouteille a la propriete mis en bouteille au domaine ' +
   'produce of france product of france produit de france vin de table grand vin de grand vin du').split(/\s+/).forEach(function (t) { if (t) NOISE[t] = 1; });

  /* 이름에 너무 흔히 붙는 일반어 — 가중치를 크게 낮춘다(단독 오매칭 방지) */
  var GENERIC = {};
  ('chateau chateaux domaine domaines maison maisons cru crus grand grande grands grandes premier premiere premiers premieres ' +
   'classe classes classique exceptionnel vin vins wine wines blanc blancs blanche rouge rouges rose reserve reserves reserva reservas ' +
   'riserva riserve estate estates winery vineyards vineyard cellars cellar bodega bodegas tenuta tenute castello castelli fattoria cantina ' +
   'weingut weinguter de du des la le les et of the and saint sainte san santa sant di del della dele da dos das do e y i in au aux en a ' +
   'von der die das zum zur am im an brut nature extra dry sec doux demi cuvee cuvees vieilles vieille vieux vignes vigne seleccion selection ' +
   'special private family familia heritage signature classic original authentic genuine limited edition valley cuvee ' +
   /* 품종·산지·법인 일반명 — 라벨에 흔히 보이지만 특정 와인을 가리키지 않는다 */
   'cabernet sauvignon franc merlot pinot noir grigio chardonnay syrah shiraz malbec carmenere carmenère tempranillo garnacha ' +
   'grenache riesling moscato muscat prosecco chenin viognier nebbiolo sangiovese barbera primitivo negroamaro monastrell ' +
   'mourvedre cinsault gamay zinfandel pinotage gruner veltliner torrontes bonarda tannat touriga alvarinho albariño verdejo gran ' +
   'godello muscadet melon ' +
   'champagne bordeaux burgundy bourgogne france italy italia spain espana germany portugal austria australia california ' +
   'el los las lo ' +
   'vinicola vinicole viticola caves cave cooperative coop ' +
   /* v7: 샴페인·보르도 라벨 단골 수식어 — 단독으로는 특정 와인을 가리키지 않는다 (예: Brut Impérial, Grande Cuvée) */
   'imperial imperiale impérial prestige excellence carted or mille millesime millésimé vintage ' +
   'blancs noirs ponsardin association familles producteur producteurs proprietaire propriétaire viticulteur ' +
   'grande grandes premier premiers cru crus classe classé classes clos closde chateaux chateau').split(/\s+/).forEach(function (t) { if (t) GENERIC[t] = 1; });

  function stripAccents(s) {
    return String(s == null ? '' : s)
      .replace(/ß/g, 'ss').replace(/Æ/g, 'AE').replace(/æ/g, 'ae').replace(/Œ/g, 'OE').replace(/œ/g, 'oe')
      .replace(/Ø/g, 'O').replace(/ø/g, 'o').replace(/Ł/g, 'L').replace(/ł/g, 'l').replace(/Đ/g, 'D').replace(/đ/g, 'd')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  function normLower(s) {
    return stripAccents(s).toLowerCase().replace(/[’'`´]/g, ' ').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function tokenize(s) {
    var parts = normLower(s).split(' ');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var t = parts[i];
      if (!t) continue;
      if (/^[0-9]+$/.test(t)) {                                      /* 연도(18xx~20xx)·한두 자리 숫자(도수 등)는 버리고, Bin 389·904 같은 이름 숫자는 남긴다 */
        if (t.length <= 2) continue;
        if (/^(1[89][0-9]{2}|20[0-2][0-9])$/.test(t)) continue;
        if (t.length > 4) continue;
      }
      if (/^[0-9]+(st|nd|rd|th|ml|cl|l|g|gr|kg|mg|pct)$/.test(t)) continue;
      if (t.length < 2) continue;
      if (NOISE[t]) continue;
      if (ABBR[t]) t = ABBR[t];
      out.push(t);
    }
    return out;
  }
  function isGeneric(t) { return !!GENERIC[t] || t.length <= 2; }

  /* OCR 혼동 문자 접기: 1↔l, 0↔o, rn↔m, cl↔d, i↔l, 5↔s, 8↔b, 6↔g, 2↔z, 7↔t, 4↔a, 3↔e, 9↔g */
  var FOLD_CACHE = Object.create(null);
  function foldOcr(s) {
    var v = FOLD_CACHE[s];
    if (v !== undefined) return v;
    v = s.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd')
      .replace(/1/g, 'l').replace(/0/g, 'o').replace(/5/g, 's').replace(/8/g, 'b')
      .replace(/6/g, 'g').replace(/2/g, 'z').replace(/7/g, 't').replace(/4/g, 'a').replace(/3/g, 'e').replace(/9/g, 'g')
      .replace(/i/g, 'l');
    FOLD_CACHE[s] = v;
    return v;
  }

  function lev(a, b) {
    var la = a.length, lb = b.length;
    if (!la) return lb;
    if (!lb) return la;
    var prev = new Array(lb + 1), cur = new Array(lb + 1), i, j, tmp;
    for (j = 0; j <= lb; j++) prev[j] = j;
    for (i = 1; i <= la; i++) {
      cur[0] = i;
      var ca = a.charCodeAt(i - 1);
      for (j = 1; j <= lb; j++) {
        var cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        var x = prev[j] + 1, y = cur[j - 1] + 1, z = prev[j - 1] + cost;
        cur[j] = x < y ? (x < z ? x : z) : (y < z ? y : z);
      }
      tmp = prev; prev = cur; cur = tmp;
    }
    return prev[lb];
  }

  /* 단어 유사도 0~1: 정확/폴딩 일치 1 · 접두 포함 0.78~0.95 · 편집거리 ≥0.72 */
  function tokenSim(a, b) {
    if (a === b) return 1;
    if (/^[0-9]+$/.test(a) || /^[0-9]+$/.test(b)) return 0;   /* 숫자 토큰(Bin 389·904)은 글자로 접지 않고 정확히 같을 때만 */
    var fa = foldOcr(a), fb = foldOcr(b);
    if (fa === fb) return 1;
    var la = fa.length, lb = fb.length;
    var mn = la < lb ? la : lb, mx = la < lb ? lb : la;
    if (mn < 3) return 0;
    if (mn >= 5) {   /* 접두·부분 포함 — 길이 차가 커도 먼저 본다 (예: longuevil → longueville). 4글자 이하 조각은 제외(오매칭 방지) */
      var shortS = la <= lb ? fa : fb, longS = la <= lb ? fb : fa;
      var idx = longS.indexOf(shortS);
      if (idx === 0) return 0.78 + 0.17 * (shortS.length / longS.length);
      if (idx > 0 && shortS.length >= 6 && shortS.length / longS.length >= 0.5) return 0.70 + 0.15 * (shortS.length / longS.length);
    }
    if (mx - mn > Math.max(2, Math.floor(mx * 0.42))) return 0;
    var d = lev(fa, fb);
    var sim = 1 - d / mx;
    return sim >= 0.72 ? sim : 0;
  }

  /* ══════════════════════════════════════════════════════════════════
     2. 색인 — 등급 명단 1,082 + 도감 253곳 + 와인 927개
     ══════════════════════════════════════════════════════════════════ */
  var IDX = null;

  function clsIsReference(cl) {
    if (cl.official_year === null || cl.official_year === undefined) return true;
    return /참고|공식 등급 아님|공식 등급 없음/.test((cl.tier_name || '') + ' ' + (cl.classification || ''));
  }
  function toksKey(arr) { return arr.join(' '); }

  function buildIndex() {
    if (IDX) return IDX;
    var C = W.WINE_CLASSIFICATIONS || {};
    var regions = C.regions || {};
    var order = (C.meta && Array.isArray(C.meta.region_order)) ? C.meta.region_order : Object.keys(regions);
    var WD = W.WINE_WINERIES || {};
    var wins = Array.isArray(WD.wineries) ? WD.wineries : [];
    var wmeta = WD.meta || {};
    var tierLabels = wmeta.tier_labels || {};
    var buckets = wmeta.buckets || {};

    var winByKey = {}, winByKeyNoParen = {};
    wins.forEach(function (w) {
      var k = toksKey(tokenize(w.name));
      if (k && !winByKey[k]) winByKey[k] = w;
      var k2 = toksKey(tokenize(String(w.name).replace(/\([^)]*\)/g, ' ')));
      if (k2 && !winByKeyNoParen[k2]) winByKeyNoParen[k2] = w;
    });

    var entities = [];
    var clsKeys = {}, wineKeys = {}, winKeys = {};

    /* 2-A. 등급 명단 1,082 항목 */
    order.forEach(function (rid) {
      var raw = regions[rid];
      if (!raw) return;
      (raw.classifications || []).forEach(function (cl) {
        (cl.items || []).forEach(function (it) {
          var name = String(it.name || '').trim();
          if (!name) return;
          var key = toksKey(tokenize(name));
          if (!key) return;
          var cinfo = {
            rid: rid, regionKo: raw.name_ko || rid, country: raw.country || '',
            tier: cl.tier_name || '', classification: cl.classification || '',
            year: cl.official_year, village: it.village_or_subregion || '', appellation: it.appellation || '',
            note: it.note || '', isRef: clsIsReference(cl), itemName: name
          };
          if (clsKeys[key]) {   /* 같은 이름이 여러 등급 명단에 있는 경우(예: Château Haut-Brion) 한 카드로 묶는다 */
            var prev = clsKeys[key];
            prev.moreCls.push(cinfo);
            return;
          }
          var e = {
            idx: entities.length, kind: 'cls', key: key, name: name,
            cls: cinfo, moreCls: [], win: null, wine: null, altNames: [],
            scoreHints: null
          };
          var w = winByKey[key] || winByKeyNoParen[key];
          if (w) e.win = w;
          if (/\([^)]*\)/.test(name)) {
            var alt = name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
            if (alt && alt !== name) e.altNames.push(alt);
            var mm = name.match(/\(([^)]+)\)/);
            if (mm && mm[1].replace(/[^a-zA-Z]/g, '').length >= 4) e.altNames.push(mm[1].trim());
          }
          entities.push(e);
          clsKeys[key] = e;
        });
      });
    });

    /* 2-B. 와이너리 전체(도감 프로필 253곳 + 프로필 없는 메종·샤또·생산자까지, v7은 전량) — 등급 항목과 같은 이름이면 그 카드에 합친다 */
    var profWins = wins.filter(function (w) { return !!w.profile; });
    wins.forEach(function (w) {
      var key = toksKey(tokenize(w.name));
      if (!key) return;
      if (clsKeys[key]) { if (!clsKeys[key].win || !clsKeys[key].win.profile) clsKeys[key].win = w; return; }
      if (winKeys[key]) return;
      var e = {
        idx: entities.length, kind: 'winery', key: key, name: String(w.name), cls: null, moreCls: [],
        win: w, wine: null, altNames: [], scoreHints: null
      };
      entities.push(e);
      winKeys[key] = e;
    });

    /* 2-C. 도감 와인 라인업 927개 (세컨드·엔트리 포함) */
    profWins.forEach(function (w) {
      var p = w.profile || {};
      (p.wines || []).forEach(function (wn) {
        var nm = String(wn.name || '').trim();
        if (!nm) return;
        var key = toksKey(tokenize(nm));
        if (!key) return;
        if (clsKeys[key] || winKeys[key]) { wineKeys[key] = 1; return; }   /* 이름이 같은 등급 항목·와이너리에 흡수 */
        if (wineKeys[key]) return;
        wineKeys[key] = 1;
        var e = {
          idx: entities.length, kind: 'wine', key: key, name: nm, cls: null, moreCls: [],
          win: w, wine: { name: nm, ko: wn.ko || '', tier: wn.tier || '', note: wn.note || '' }, altNames: [], scoreHints: null
        };
        entities.push(e);
      });
    });

    /* 2-C2. 산지 아틀라스의 아펠라시옹(빌라주·지역 AOC)과 산지 영문 이름 — 마을급 라벨 대응 */
    var appKeys = {};
    function addApp(nm, rid, regionKo, sub, country) {
      nm = String(nm == null ? '' : nm).replace(/\([^)]*\)/g, ' ').replace(/\/.*$/, '').replace(/\s+/g, ' ').trim();
      if (!nm || !/[a-zA-Z]{3,}/.test(nm) || /[가-힣]/.test(nm)) return;
      var key = toksKey(tokenize(nm));
      if (!key || clsKeys[key] || winKeys[key] || wineKeys[key] || appKeys[key]) return;
      var e = { idx: entities.length, kind: 'app', key: key, name: nm, cls: null, moreCls: [], win: null, wine: null, altNames: [], scoreHints: null,
                app: { rid: rid, regionKo: regionKo, subregion: sub || '', country: country || '' } };
      entities.push(e); appKeys[key] = e;
    }
    var AD = W.WINE_ATLAS_DATA || {};
    (AD.regions || []).forEach(function (reg) {
      (reg.subregions_and_vineyards || []).forEach(function (sr) {
        (sr.key_appellations || []).forEach(function (ap) { addApp(ap, reg.id, reg.name_ko || reg.id, sr.name_en || sr.name_ko || '', reg.country || ''); });
      });
    });
    var WG = W.WINE_WINMAP_GEO || {};
    (WG.zones || []).forEach(function (z) {
      if (z.sub) return;
      var rid = String(z.id || '').replace(/^de-.*$/, 'germany').replace(/^bd-.*$/, 'bordeaux');
      String(z.en || '').split(/\s*\/\s*/).forEach(function (nm) { addApp(nm, rid, z.label || rid, '', ''); });
    });

    /* 2-D. 와이너리 별칭(영문) — 다른 엔티티의 이름과 겹치지 않는 것만 이름에 더한다 */
    var allKeys = {};
    Object.keys(clsKeys).forEach(function (k) { allKeys[k] = 1; });
    Object.keys(winKeys).forEach(function (k) { allKeys[k] = 1; });
    entities.forEach(function (e) {
      if (e.kind === 'cls' || e.kind === 'winery') {
        var w = e.win;
        if (!w) return;
        (w.aliases || []).forEach(function (a) {
          if (!/[a-zA-Z]/.test(a)) return;               /* 한글 별칭은 OCR 대상 아님 */
          var k = toksKey(tokenize(a));
          if (!k || k === e.key) return;
          if (allKeys[k]) return;                        /* 다른 카드의 정식 이름이면 그 카드에 맡긴다 */
          if (wineKeys[k]) return;                       /* 와인 이름은 2-C의 와인 카드가 맡는다 */
          if (e.altNames.indexOf(a) < 0) e.altNames.push(a);
        });
      }
    });

    /* 2-E. 이름별 토큰 집합 + df + idf */
    var df = Object.create(null);
    entities.forEach(function (e) {
      var names = [e.name].concat(e.altNames);
      var seenAll = Object.create(null), sets = [];
      names.forEach(function (nm) {
        var tk = tokenize(nm);
        if (!tk.length) return;
        var seen = Object.create(null), uniq = [];
        tk.forEach(function (t) { if (!seen[t]) { seen[t] = 1; uniq.push(t); } if (!seenAll[t]) seenAll[t] = 1; });
        sets.push({ name: nm, tokens: tk, uniq: uniq });
      });
      e.names = sets;
      Object.keys(seenAll).forEach(function (t) { if (!isGeneric(t)) df[t] = (df[t] || 0) + 1; });
    });
    var N = entities.length;
    function idfOf(t) { var d = df[t] || 0; return Math.log(1 + N / (1 + d)); }
    var vocab = Object.create(null);      /* token -> {idf, df} */
    entities.forEach(function (e) {
      e.nameSets = e.names.map(function (s) {
        var toks = s.uniq.map(function (t) {
          var g = isGeneric(t);
          return { t: t, g: g, w: g ? 0.05 : idfOf(t) };
        });
        var sumW = 0, distTokens = [];
        toks.forEach(function (x) { sumW += x.w; if (!x.g) distTokens.push(x.t); });
        return {
          name: s.name, toks: toks, sumW: sumW, nDist: distTokens.length,
          fullStr: s.tokens.length >= 2 ? ' ' + s.tokens.join(' ') + ' ' : '',
          distStr: distTokens.length >= 2 ? ' ' + distTokens.join(' ') + ' ' : ''
        };
      });
      e.allToks = [];
      var ts = Object.create(null);
      e.nameSets.forEach(function (ns) { ns.toks.forEach(function (x) { if (!ts[x.t]) { ts[x.t] = 1; e.allToks.push(x); } }); });
    });
    entities.forEach(function (e) {
      e.allToks.forEach(function (x) { if (!vocab[x.t]) vocab[x.t] = { idf: idfOf(x.t), df: df[x.t] || 0 }; });
    });

    /* 2-F. 역색인 — 접힌 토큰 → 엔티티 번호 목록 */
    var inv = Object.create(null);
    entities.forEach(function (e) {
      var seen = Object.create(null);
      e.allToks.forEach(function (x) {
        if (x.g) return;
        var f = foldOcr(x.t);
        if (seen[f]) return;
        seen[f] = 1;
        (inv[f] || (inv[f] = [])).push(e.idx);
      });
    });
    /* 어휘 토큰 목록 (길이별 · 접두 4글자별) */
    var vocabList = Object.keys(vocab).map(function (t) { var f = foldOcr(t); return { t: t, f: f, len: f.length, idf: vocab[t].idf, df: vocab[t].df }; });
    var vocabByLen = Object.create(null), vocabByPfx = Object.create(null), vocabByFold = Object.create(null);
    vocabList.forEach(function (v) {
      (vocabByLen[v.len] || (vocabByLen[v.len] = [])).push(v);
      if (v.len >= 4) (vocabByPfx[v.f.slice(0, 4)] || (vocabByPfx[v.f.slice(0, 4)] = [])).push(v);
      if (!vocabByFold[v.f]) vocabByFold[v.f] = v;
    });

    IDX = {
      entities: entities, df: df, N: N, inv: inv, vocab: vocab, vocabList: vocabList,
      vocabByLen: vocabByLen, vocabByPfx: vocabByPfx, vocabByFold: vocabByFold,
      counts: { entities: entities.length, clsItems: entities.filter(function (e) { return e.kind === 'cls'; }).length, clsRows: order.reduce(function (a, rid) { return a + (regions[rid] ? (regions[rid].classifications || []).reduce(function (b, cl) { return b + (cl.items || []).length; }, 0) : 0); }, 0), winsProfile: profWins.length, wines: profWins.reduce(function (a, w) { return a + ((w.profile && w.profile.wines) || []).length; }, 0), winTotal: wins.length }
    };
    return IDX;
  }

  /* 어휘에서 이 질의 토큰과 가장 비슷한 단어 찾기 (질의당 한 번, 캐시) */
  function bestVocabMatch(q, idx, cache) {
    if (cache[q] !== undefined) return cache[q];
    var f = foldOcr(q);
    var hit = idx.vocabByFold[f];
    var best = null;
    if (hit) best = { t: hit.t, sim: 1, idf: hit.idf, df: hit.df };
    if (!best) {
      var bucket = idx.vocabByLen[f.length] || [];
      for (var i = 0; i < bucket.length; i++) {
        var v = bucket[i];
        var s = tokenSim(q, v.t);
        if (s > 0 && (!best || s > best.sim)) best = { t: v.t, sim: s, idf: v.idf, df: v.df };
      }
      if (f.length >= 4) {
        var pb = idx.vocabByPfx[f.slice(0, 4)] || [];
        for (var j = 0; j < pb.length; j++) {
          var v2 = pb[j];
          if (Math.abs(v2.len - f.length) <= 2) continue;
          var s2 = tokenSim(q, v2.t);
          if (s2 > 0 && (!best || s2 > best.sim)) best = { t: v2.t, sim: s2, idf: v2.idf, df: v2.df };
        }
      }
      /* 한 글자만 빠진 경우(접두 2~3글자) — 4글자 미만 접두도 확인 */
      if (f.length >= 5) {
        var p3 = idx.vocabByPfx[f.slice(0, 4)];
        if (!p3) {
          /* 접두사가 다른(첫 글자 오인식) 경우는 편집거리(길이 ±2)가 잡는다 */
        }
      }
    }
    cache[q] = best;
    return best;
  }

  /* ══════════════════════════════════════════════════════════════════
     3. 퍼지 매칭 엔진
     ══════════════════════════════════════════════════════════════════ */
  function matchText(text) {
    var idx = buildIndex();
    var qTokens = tokenize(text || '');
    var out = { text: String(text || ''), tokens: qTokens, verdict: 'none', results: [], top: null, ms: 0 };
    if (!qTokens.length) return out;
    var t0 = (W.performance && performance.now) ? performance.now() : Date.now();

    var qUniq = [], qSeen = Object.create(null);
    qTokens.forEach(function (t) { if (!qSeen[t]) { qSeen[t] = 1; qUniq.push(t); } });
    var qFull = ' ' + qTokens.join(' ') + ' ';
    var qDistStr = ' ' + qTokens.filter(function (t) { return !isGeneric(t); }).join(' ') + ' ';

    var simCache = Object.create(null);
    function simQ(a, b) {
      var key = a + '\u0001' + b;
      var v = simCache[key];
      if (v !== undefined) return v;
      v = tokenSim(a, b);
      simCache[key] = v;
      return v;
    }

    /* 3-A. 질의 토큰 → 어휘 대응 + 후보 엔티티 수집 */
    var vcache = Object.create(null);
    var qInfo = [];
    var cand = Object.create(null);
    var maxIdf = Math.log(1 + idx.N / 2);
    qUniq.forEach(function (q) {
      var g = isGeneric(q);
      var vm = g ? null : bestVocabMatch(q, idx, vcache);
      qInfo.push({ t: q, g: g, vm: vm, w: vm ? vm.idf : maxIdf });
      if (vm && vm.sim >= 0.8) {
        var lst = idx.inv[foldOcr(vm.t)];
        if (lst) for (var i = 0; i < lst.length; i++) cand[lst[i]] = 1;
      }
    });

    /* 3-B. 후보 채점 */
    var scored = [];
    Object.keys(cand).forEach(function (ei) {
      var e = idx.entities[ei | 0];
      if (!e) return;
      var bestName = null;
      for (var ni = 0; ni < e.nameSets.length; ni++) {
        var ns = e.nameSets[ni];
        var sumM = 0, strong = [], matchedInfo = [];
        for (var ti = 0; ti < ns.toks.length; ti++) {
          var tk = ns.toks[ti];
          var b = 0, bq = null;
          for (var qi = 0; qi < qUniq.length; qi++) {
            var q = qUniq[qi];
            var s = simQ(q, tk.t);
            if (s > b) { b = s; bq = q; }
          }
          sumM += tk.w * b;
          if (b > 0) matchedInfo.push({ t: tk.t, q: bq, sim: b, w: tk.w, g: tk.g });
          if (b >= 0.8 && !tk.g) strong.push({ t: tk.t, q: bq, sim: b, w: tk.w, df: (idx.df[tk.t] || 0) });
        }
        var ccov = ns.sumW ? sumM / ns.sumW : 0;
        /* 질의 쪽 커버리지: 어휘로 인정된(OCR상 실제 단어인) 질의 토큰 중 이 이름에 붙은 비율 */
        var den = 0, num = 0;
        for (var qj = 0; qj < qInfo.length; qj++) {
          var qi2 = qInfo[qj];
          if (qi2.g || !qi2.vm || qi2.vm.sim < 0.8) continue;
          den += qi2.w;
          var b2 = 0;
          for (var tj = 0; tj < ns.toks.length; tj++) {
            var tk2 = ns.toks[tj];
            var s2 = simQ(qi2.t, tk2.t);
            if (s2 > b2) b2 = s2;
          }
          num += qi2.w * b2;
        }
        var qcov = den ? num / den : 0;
        var fullPhrase = ns.fullStr.length >= 4 && qFull.indexOf(ns.fullStr) >= 0;
        var distPhrase = !!(ns.distStr && qDistStr.indexOf(ns.distStr) >= 0);
        /* OCR 오차 허용 문구 일치: 이름 토큰이 질의 토큰에 연달아 sim≥0.8로 나타나면(예: ORTON-CHARLEMAGNE→Corton-Charlemagne) 문구 일치로 본다 */
        var fuzzyPhrase = false;
        if (!fullPhrase && !distPhrase && ns.toks.length >= 2 && ns.toks.length <= 5) {
          var anyDistinct = false;
          for (var fk = 0; fk < ns.toks.length; fk++) if (!ns.toks[fk].g) { anyDistinct = true; break; }
          if (anyDistinct) {
            for (var fs = 0; fs + ns.toks.length <= qUniq.length && !fuzzyPhrase; fs++) {
              var okAll = true;
              for (var fk2 = 0; fk2 < ns.toks.length; fk2++) {
                if (simQ(qUniq[fs + fk2], ns.toks[fk2].t) < 0.8) { okAll = false; break; }
              }
              if (okAll) fuzzyPhrase = true;
            }
          }
        }
        var phrase = fullPhrase || distPhrase || fuzzyPhrase;
        var score = 0.72 * ccov + 0.28 * qcov + (fullPhrase ? 0.12 : (distPhrase ? 0.06 : (fuzzyPhrase ? 0.12 : 0)));   /* 문구 일치 보너스 — 1.0 초과 가능, 순위용 */
        var candRes = { ns: ns, ccov: ccov, qcov: qcov, phrase: phrase, score: score, strong: strong, matched: matchedInfo };
        if (!bestName || candRes.score > bestName.score) bestName = candRes;
      }
      if (!bestName || !bestName.strong.length) return;

      /* 한 단어만 근거일 때는 '드문 단어 + 충분히 비슷함'이 아니면 확신을 제한한다 */
      var strongN = bestName.strong.length;
      var capNote = false;
      if (strongN === 1) {
        var s0 = bestName.strong[0];
        /* 이름의 고유 단어가 이 하나뿐이고 그것이 그대로(또는 거의) 일치하면 오매칭이 아니다 */
        /* v7: 이름의 고유 단어가 하나뿐이고 그 단어가 흔한 짧은 단어(예: tour, df 12)면 단독 일치를 확신하지 않는다
           — 'CHATEAU TOUR DE MARBUZET'이 'Château La Tour Blanche'(고유어 tour)에 오탐하지 않게.
           단, 전체 이름 문구가 질의에 나타나면(phrase) 이름 그대로 일치한 것이므로 확신을 유지한다. */
        var soleExact = (bestName.ns.nDist === 1 && s0.sim >= 0.999 && (s0.df <= 6 || s0.t.length >= 6));
        var rareStrong = s0.sim >= 0.85 && s0.df <= 3 && s0.t.length >= 6;
        /* 참고 목록(등급 아님) 항목은 한 단어 퍼지 매칭만으로 확신하지 않는다 — 예: BEAURENARD→Beauregard */
        var isRefCls = e.kind === 'cls' && e.cls && e.cls.isRef;
        var phraseOk = !!bestName.phrase;
        if (!soleExact && !phraseOk && !(rareStrong && !isRefCls)) { capNote = true; if (bestName.score > SINGLE_CAP) bestName.score = SINGLE_CAP; }
      }
      /* 후보 최소 근거: 이름의 절반 이상 또는 정확한 문구 */
      if (bestName.ccov < 0.45 && !bestName.phrase) return;
      if (bestName.score < MED_CONF) return;

      /* 아펠라시옹·산지 이름은 등급·와이너리보다 한 단계 낮춰, 같은 글씨에 등급/와이너리가 함께 걸리면 그쪽이 앞선다 */
      var finalScore = e.kind === 'app' ? bestName.score * 0.95 : bestName.score;
      scored.push({
        entity: e, score: finalScore, ccov: bestName.ccov, qcov: bestName.qcov, phrase: bestName.phrase,
        strong: bestName.strong, matched: bestName.matched, singleCap: capNote
      });
    });

    scored.sort(function (a, b) { return b.score - a.score || b.ccov - a.ccov || (a.entity.name < b.entity.name ? -1 : 1); });

    /* 3-C. 판정 — 높음/중간/없음 */
    var top = scored[0] || null;
    var verdict = 'none';
    if (top) {
      if (top.score >= HIGH_CONF) {
        /* v7: 같은 하우스(와이너리)의 와인 라인업끼리 붙은 동점은 불확실로 보지 않는다
           (예: Bollinger ↔ Bollinger La Grande Année, Moët & Chandon ↔ Moët & Chandon Impérial Brut) */
        var wt = top.entity.win || null;
        var second = null;
        for (var si = 1; si < scored.length; si++) {
          var sc2 = scored[si];
          if (wt && sc2.entity.win && sc2.entity.win === wt) continue;
          second = sc2; break;
        }
        if (second && second.score >= top.score - 0.03 && second.score >= 0.80 && second.qcov >= top.qcov - 0.08) verdict = 'medium';
        else verdict = 'high';
      } else if (top.score >= MED_CONF) verdict = 'medium';
    }
    var lim = verdict === 'high' ? 6 : 5;
    out.results = scored.slice(0, lim);
    out.top = top;
    out.verdict = verdict;
    out.ms = ((W.performance && performance.now) ? performance.now() : Date.now()) - t0;
    out.counts = idx.counts;
    return out;
  }

  /* ══════════════════════════════════════════════════════════════════
     4. UI — 스타일 · 버튼 · 바텀시트
     ══════════════════════════════════════════════════════════════════ */
  var CSS = [
    '.ls-open{display:flex;align-items:center;gap:12px;width:100%;min-height:58px;margin:0 0 12px;padding:10px 14px;border:1px solid var(--leather-deep);border-radius:14px;background:linear-gradient(135deg,var(--leather-top),var(--leather) 55%,var(--leather-deep));color:var(--leather-ink);text-align:left;box-shadow:var(--shadow-soft);cursor:pointer;}',
    '.ls-open:active{transform:translateY(1px);}',
    '.ls-open:focus-visible{outline:3px solid var(--focus);outline-offset:2px;}',
    '.ls-open-ico{flex:none;width:38px;height:38px;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(217,178,95,.55);border-radius:10px;color:var(--gold-light);}',
    '.ls-open-ico svg{width:22px;height:22px;}',
    '.ls-open-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;}',
    '.ls-open-title{font-family:var(--serif);font-size:17px;font-weight:700;letter-spacing:.01em;line-height:1.3;}',
    '.ls-open-sub{font-size:11.5px;line-height:1.45;color:#ead7bd;}',
    '.ls-open-go{flex:none;font-size:22px;color:var(--gold-light);line-height:1;}',
    'html[data-theme="dark"] .ls-open{background:linear-gradient(135deg,#5a1625,#3a0d19);}',

    '.ls-modal{position:fixed;inset:0;z-index:120;display:flex;align-items:flex-end;justify-content:center;}',
    '.ls-modal[hidden]{display:none!important;}',
    '.ls-modal *{box-sizing:border-box;}',
    '.ls-backdrop{position:absolute;inset:0;background:rgba(16,9,8,.62);}',
    '.ls-sheet{position:relative;display:flex;flex-direction:column;width:100%;max-width:740px;max-height:93vh;max-height:93dvh;background:var(--paper);color:var(--ink);border:1px solid var(--rule-strong);border-bottom:0;border-radius:18px 18px 0 0;box-shadow:0 -14px 44px rgba(0,0,0,.4);overflow:hidden;}',
    '@media (min-width:900px){.ls-modal{align-items:center;padding:20px;}.ls-sheet{border-bottom:1px solid var(--rule-strong);border-radius:18px;max-height:min(88vh,900px);}}',
    '.ls-head{flex:none;display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:14px 14px 10px 16px;border-bottom:1px solid var(--rule);}',
    '.ls-kicker{margin:0 0 2px;font-family:var(--mono);font-size:10.5px;letter-spacing:.14em;color:var(--gold-ink);}',
    '.ls-title{margin:0;font-family:var(--serif);font-size:21px;font-weight:700;line-height:1.25;}',
    '.ls-body{overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:14px 16px calc(20px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:14px;}',
    '.ls-sec[hidden]{display:none!important;}',
    '.ls-again-row{display:flex;justify-content:flex-end;}',
    '.ls-again-row[hidden]{display:none!important;}',

    '.ls-cam-wrap{position:relative;width:100%;aspect-ratio:4/3;border-radius:14px;overflow:hidden;background:#150d0e;border:1px solid var(--leather-deep);}',
    '.ls-cam-wrap.is-live{background:#000;}',
    '@media (min-width:900px){.ls-cam-wrap.is-live{max-height:42vh;}}',
    '.ls-cam-wrap:not(.is-live){aspect-ratio:auto;background:transparent;border:0;overflow:visible;}',
    '.ls-cam-wrap:not(.is-live) .ls-cam-msg{min-height:150px;}',
    '.ls-cam-wrap video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;}',
    '.ls-cam-wrap video[hidden]{display:none!important;}',
    '.ls-guide{position:absolute;left:6%;right:6%;top:11%;bottom:11%;border:2px solid var(--gold-light);border-radius:10px;box-shadow:0 0 0 9999px rgba(10,6,6,.46);display:flex;align-items:flex-end;justify-content:center;pointer-events:none;}',
    '.ls-guide[hidden]{display:none!important;}',
    '.ls-guide span{margin-bottom:8px;padding:4px 10px;border-radius:999px;background:rgba(16,9,8,.72);color:#f6eedd;font-size:11.5px;line-height:1.4;white-space:nowrap;}',
    '.ls-cam-msg{margin:0;padding:26px 14px;min-height:160px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:13.5px;line-height:1.65;color:var(--ink);background:var(--folio-2);border:1px dashed var(--rule-strong);border-radius:14px;}',
    '.ls-cam-msg[hidden]{display:none!important;}',
    '.ls-cam-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;}',
    '.ls-shoot{flex:1 1 190px;}',
    '.ls-file-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;}',
    '.ls-file-row .btn{flex:1 1 150px;min-height:48px;}',
    '.ls-examples{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin-top:10px;}',
    '.ls-ex-label{font-size:11.5px;color:var(--ink-2);}',
    '.ls-ex-chip{display:inline-flex;align-items:center;min-height:44px;padding:0 13px;border:1px solid var(--rule-strong);border-radius:999px;background:var(--folio);color:var(--ink);font-size:12.5px;font-weight:600;white-space:nowrap;}',
    '.ls-ex-chip:active{transform:translateY(1px);}',

    '.ls-status{display:flex;gap:12px;align-items:center;padding:10px;border:1px solid var(--rule);border-radius:14px;background:var(--folio);}',
    '.ls-thumb{flex:none;width:72px;height:72px;object-fit:cover;border-radius:10px;border:1px solid var(--rule-strong);background:var(--folio-2);}',
    '.ls-thumb[hidden]{display:none!important;}',
    '.ls-progress-box{flex:1;min-width:0;}',
    '.ls-status-text{margin:0 0 8px;font-size:13px;font-weight:600;color:var(--ink);}',
    '.ls-bar{height:10px;border-radius:999px;background:var(--folio-2);border:1px solid var(--rule);overflow:hidden;}',
    '.ls-bar span{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--leather),var(--wine));transition:width .18s ease;}',
    'html[data-theme="dark"] .ls-bar span{background:linear-gradient(90deg,#a6485c,#e491a3);}',

    '.ls-edit{display:flex;flex-direction:column;gap:8px;}',
    '.ls-label{font-size:12.5px;font-weight:700;color:var(--ink);}',
    '.ls-label span{font-weight:500;color:var(--ink-2);}',
    '.ls-textarea{width:100%;min-height:76px;padding:10px 12px;border:1px solid var(--rule-strong);border-radius:12px;background:var(--folio);color:var(--ink);font:inherit;font-size:14.5px;line-height:1.5;resize:vertical;}',
    '.ls-textarea:focus{outline:3px solid var(--focus);outline-offset:1px;}',
    '.ls-edit-row{display:flex;gap:8px;flex-wrap:wrap;}',

    '.ls-verdict{display:flex;flex-direction:column;gap:10px;}',
    '.ls-vhead{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;border:1px solid var(--rule-strong);background:var(--folio);}',
    '.ls-vhead .ls-vico{flex:none;font-size:22px;line-height:1;}',
    '.ls-vhead strong{display:block;font-size:15.5px;line-height:1.3;}',
    '.ls-vhead small{display:block;font-size:11.5px;line-height:1.45;color:var(--ink-2);margin-top:1px;}',
    '.ls-verdict[data-verdict="high"] .ls-vhead{background:var(--ok-bg);border-color:var(--ok);color:var(--ok-ink);}',
    '.ls-verdict[data-verdict="high"] .ls-vhead small{color:var(--ok-ink);opacity:.9;}',
    '.ls-verdict[data-verdict="medium"] .ls-vhead{background:#f5ecd2;border-color:#c9a24a;color:#5d4410;}',
    'html[data-theme="dark"] .ls-verdict[data-verdict="medium"] .ls-vhead{background:#332a16;border-color:#8a6f2c;color:#f0d99a;}',
    '.ls-verdict[data-verdict="none"] .ls-vhead{background:var(--folio-2);border-color:var(--rule-strong);}',
    '.ls-none-help{margin:0;font-size:13px;line-height:1.6;color:var(--ink-2);}',
    '.ls-none-help b{color:var(--ink);}',
    '.ls-none-list{margin:0;padding-left:18px;font-size:13px;line-height:1.7;color:var(--ink);}',

    '.ls-card{display:flex;flex-direction:column;gap:6px;padding:14px;border:1px solid var(--leather);border-radius:16px;background:var(--folio);box-shadow:var(--shadow-soft);position:relative;overflow:hidden;}',
    '.ls-card::before{content:"";position:absolute;left:0;top:0;bottom:0;width:5px;background:var(--leather);}',
    '.ls-badges{display:flex;flex-wrap:wrap;gap:5px;}',
    '.ls-badge{display:inline-flex;align-items:center;padding:2px 8px;border-radius:6px;font-size:10.5px;font-weight:700;line-height:1.6;border:1px solid var(--rule-strong);background:var(--paper);color:var(--ink);}',
    '.ls-badge.kind{background:var(--leather);border-color:var(--leather-deep);color:var(--leather-ink);}',
    '.ls-badge.tier{background:var(--wine-soft);border-color:#d9b4a6;color:var(--wine);}',
    'html[data-theme="dark"] .ls-badge.tier{background:#3a1d24;border-color:#6d3a46;color:#f0b7c3;}',
    '.ls-badge.flag{border-color:var(--ok);background:var(--ok-bg);color:var(--ok-ink);}',
    '.ls-card-name{margin:2px 0 0;font-family:var(--serif);font-size:19px;font-weight:700;line-height:1.3;word-break:break-word;}',
    '.ls-card-meta{margin:0;font-size:12.5px;line-height:1.55;color:var(--ink-2);}',
    '.ls-card-why{margin:2px 0 0;font-size:11.5px;line-height:1.55;color:var(--ink-2);}',
    '.ls-card-why b{font-family:var(--mono);font-size:10.5px;color:var(--wine);}',
    'html[data-theme="dark"] .ls-card-why b{color:var(--wine);}',
    '.ls-card-wine{margin:0;padding:6px 8px;border-radius:8px;background:var(--paper);border:1px dashed var(--rule-strong);font-size:12px;line-height:1.5;}',
    '.ls-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;}',
    '.ls-actions .btn{flex:1 1 auto;}',
    '.ls-more-list{display:flex;flex-direction:column;gap:8px;}',
    '.ls-cand{display:flex;flex-direction:column;gap:5px;padding:11px 12px;border:1px solid var(--rule-strong);border-radius:14px;background:var(--folio);}',
    '.ls-cand-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px;}',
    '.ls-cand-name{font-weight:700;font-size:14.5px;line-height:1.35;}',
    '.ls-cand-score{flex:none;font-family:var(--mono);font-size:11.5px;color:var(--gold-ink);}',
    '.ls-cand-bar{height:5px;border-radius:999px;background:var(--folio-2);overflow:hidden;}',
    '.ls-cand-bar span{display:block;height:100%;background:var(--gold-light);}',
    '.ls-cand-meta{font-size:11.5px;line-height:1.5;color:var(--ink-2);}',
    '.ls-cand-why{font-size:11px;line-height:1.5;color:var(--ink-2);}',
    '.ls-cand-why b{font-family:var(--mono);font-size:10.5px;color:var(--wine);}',
    '.ls-secttl{margin:4px 0 -2px;font-size:12px;font-weight:700;color:var(--ink-2);}',
    '.ls-foot{margin:0;font-size:11px;line-height:1.6;color:var(--ink-2);}',
    '.ls-note{margin:0;padding:10px 12px;border-radius:12px;font-size:12.5px;line-height:1.6;border:1px solid var(--rule-strong);background:var(--folio-2);}',
    '.ls-note b{color:var(--ink);}',
    '.ls-dim{opacity:.92;}',
    'body.ls-lock{overflow:hidden;}',
    '.ls-ico{flex:none;width:18px;height:18px;}'
  ].join('\n');

  function injectCss() {
    if (document.getElementById('ls-style')) return;
    var st = document.createElement('style');
    st.id = 'ls-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] === false || attrs[k] == null) { /* skip */ }
      else n.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    });
    if (kids != null) {
      (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
        if (c == null || c === false) return;
        n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
      });
    }
    return n;
  }

  var CAM_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.2h3l1.6-2.4h6.8L17 8.2h3a1.6 1.6 0 0 1 1.6 1.6v8a1.6 1.6 0 0 1-1.6 1.6H4a1.6 1.6 0 0 1-1.6-1.6v-8A1.6 1.6 0 0 1 4 8.2z"/><circle cx="12" cy="13.4" r="3.3"/></svg>';

  function buildModal() {
    if (UI && UI.modal) return;
    var modal = el('div', { class: 'ls-modal', id: 'ls-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ls-title', hidden: true });

    var video = el('video', { id: 'ls-video', playsinline: true, muted: true, autoplay: true, 'aria-label': '와인 라벨 카메라 미리보기', hidden: true });
    video.muted = true; video.playsInline = true;
    var guide = el('div', { class: 'ls-guide', id: 'ls-guide', hidden: true }, el('span', null, '라벨을 프레임 안에 맞춰 주세요'));
    var camMsg = el('p', { class: 'ls-cam-msg', id: 'ls-cam-msg', hidden: true });
    var camWrap = el('div', { class: 'ls-cam-wrap', id: 'ls-cam-wrap' }, [video, guide, camMsg]);

    var shootBtn = el('button', { class: 'btn primary ls-shoot', id: 'ls-shoot', type: 'button', disabled: true, hidden: true }, '찰칵 · 등급 찾기');
    var flipBtn = el('button', { class: 'btn ghost small', id: 'ls-flip', type: 'button', hidden: true }, '전/후면 전환');
    var retryBtn = el('button', { class: 'btn ghost small', id: 'ls-cam-retry', type: 'button', hidden: true }, '카메라 다시 시도');
    var camActions = el('div', { class: 'ls-cam-actions' }, [shootBtn, flipBtn, retryBtn]);

    var albumBtn = el('button', { class: 'btn ghost', id: 'ls-album-btn', type: 'button' }, '📁 앨범에서 사진 선택');
    var captureBtn = el('button', { class: 'btn ghost', id: 'ls-capture-btn', type: 'button' }, '📷 사진 촬영');
    var fileInput = el('input', { type: 'file', id: 'ls-file-input', accept: 'image/*', hidden: true });
    var camInput = el('input', { type: 'file', id: 'ls-cam-input', accept: 'image/*', capture: 'environment', hidden: true });
    var fileRow = el('div', { class: 'ls-file-row' }, [albumBtn, captureBtn, fileInput, camInput]);

    var exWrap = el('div', { class: 'ls-examples', id: 'ls-examples' }, [el('span', { class: 'ls-ex-label' }, '예시로 체험:')]);
    ['Château Pichon Longueville', 'Clos de Vougeot', 'Yellow Tail'].forEach(function (txt) {
      var b = el('button', { class: 'ls-ex-chip', type: 'button', 'data-text': txt }, txt);
      b.addEventListener('click', function () { runExample(txt); });
      exWrap.appendChild(b);
    });

    var secCam = el('section', { class: 'ls-sec ls-cam-sec', id: 'ls-cam-sec', 'aria-label': '라벨 사진 찍기 또는 올리기' }, [camWrap, camActions, fileRow, exWrap]);

    var thumb = el('img', { class: 'ls-thumb', id: 'ls-thumb', alt: '인식할 라벨 미리보기', hidden: true });
    var statusText = el('p', { class: 'ls-status-text', id: 'ls-status-text', role: 'status', 'aria-live': 'polite' }, '');
    var barFill = el('span', { id: 'ls-bar-fill' });
    var secStatus = el('section', { class: 'ls-sec ls-status', id: 'ls-status', hidden: true }, [thumb, el('div', { class: 'ls-progress-box' }, [statusText, el('div', { class: 'ls-bar', role: 'progressbar', 'aria-label': '인식 진행률', 'aria-valuemin': '0', 'aria-valuemax': '100' }, [barFill])])]);

    var textarea = el('textarea', { class: 'ls-textarea', id: 'ls-text', rows: '3', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', placeholder: '라벨에 적힌 와인 이름을 입력해 보세요 (예: Château Pichon Longueville)', 'aria-label': '인식된 라벨 글씨 — 고쳐서 다시 찾기' });
    var researchBtn = el('button', { class: 'btn primary small', id: 'ls-research', type: 'button' }, '다시 찾기');
    var clearBtn = el('button', { class: 'btn ghost small', id: 'ls-clear', type: 'button' }, '지우기');
    var editLabel = el('label', { class: 'ls-label', id: 'ls-edit-label', for: 'ls-text' }, ['라벨 글씨 ', el('span', null, '(직접 입력하거나, 인식된 글씨를 고쳐서 다시 찾기)')]);
    var secEdit = el('section', { class: 'ls-sec ls-edit', id: 'ls-edit' }, [
      editLabel, textarea, el('div', { class: 'ls-edit-row' }, [researchBtn, clearBtn])
    ]);

    var secResult = el('section', { class: 'ls-sec ls-result', id: 'ls-result', 'aria-live': 'polite' });

    var againBtn = el('button', { class: 'btn ghost small ls-again', id: 'ls-again-btn', type: 'button' }, '↺ 다른 사진 · 다시 찍기');
    var secAgain = el('div', { class: 'ls-again-row', id: 'ls-again-row', hidden: true }, [againBtn]);

    var foot = el('p', { class: 'ls-foot' }, '인식과 검색은 모두 이 브라우저 안에서만 처리됩니다 — 사진을 외부 서버로 보내지 않아요. 자동 글씨 인식(OCR)은 처음 실행할 때만 내려받습니다.');

    var body = el('div', { class: 'ls-body' }, [secAgain, secCam, secStatus, secEdit, secResult, foot]);
    var closeBtn = el('button', { class: 'iconbtn ls-close', id: 'ls-close', type: 'button', 'aria-label': '스캐너 닫기' }, '×');
    var head = el('header', { class: 'ls-head' }, [el('div', null, [el('p', { class: 'ls-kicker' }, 'LABEL SCANNER · 등급·도감 대조'), el('h2', { class: 'ls-title', id: 'ls-title' }, '와인 라벨 등급 스캐너')]), closeBtn]);
    var sheet = el('div', { class: 'ls-sheet', role: 'document' }, [head, body]);
    var backdrop = el('div', { class: 'ls-backdrop', id: 'ls-backdrop' });
    modal.appendChild(backdrop);
    modal.appendChild(sheet);
    document.body.appendChild(modal);

    UI = {
      modal: modal, backdrop: backdrop, video: video, guide: guide, camMsg: camMsg, camWrap: camWrap,
      shoot: shootBtn, flip: flipBtn, retry: retryBtn, album: albumBtn, capture: captureBtn, fileInput: fileInput, camInput: camInput,
      thumb: thumb, statusText: statusText, barFill: barFill, secStatus: secStatus, secEdit: secEdit, secCam: secCam,
      textarea: textarea, research: researchBtn, clear: clearBtn, result: secResult, close: closeBtn, exWrap: exWrap,
      againRow: secAgain, againBtn: againBtn, editLabel: editLabel,
      openBtn: document.getElementById('ls-open-btn')
    };

    againBtn.addEventListener('click', function () {
      UI.secCam.hidden = false;
      UI.againRow.hidden = true;
      UI.secEdit.hidden = true;
      UI.secStatus.hidden = true;
      UI.result.textContent = '';
      UI.textarea.value = '';
      UI.thumb.hidden = true;
      if (UI.editLabel) UI.editLabel.lastChild.textContent = '(직접 입력하거나, 인식된 글씨를 고쳐서 다시 찾기)';
      startCamera();
    });

    closeBtn.addEventListener('click', closeModal);
    backdrop.addEventListener('click', closeModal);
    shootBtn.addEventListener('click', shootCamera);
    flipBtn.addEventListener('click', function () { CAM.facing = CAM.facing === 'environment' ? 'user' : 'environment'; startCamera(); });
    retryBtn.addEventListener('click', startCamera);
    albumBtn.addEventListener('click', function () { UI.fileInput.click(); });
    captureBtn.addEventListener('click', function () { UI.camInput.click(); });
    fileInput.addEventListener('change', function () { if (fileInput.files && fileInput.files[0]) handleFile(fileInput.files[0]); fileInput.value = ''; });
    camInput.addEventListener('change', function () { if (camInput.files && camInput.files[0]) handleFile(camInput.files[0]); camInput.value = ''; });
    researchBtn.addEventListener('click', function () { runManualMatch(UI.textarea.value); });
    clearBtn.addEventListener('click', function () { UI.textarea.value = ''; UI.textarea.focus(); UI.result.textContent = ''; });

    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && UI && UI.modal && !UI.modal.hidden) { e.preventDefault(); closeModal(); } });
  }

  function setBar(pct, label) {
    if (!UI) return;
    pct = Math.max(0, Math.min(100, Math.round(pct)));
    UI.barFill.style.width = pct + '%';
    var pb = UI.barFill.parentNode;
    if (pb && pb.setAttribute) pb.setAttribute('aria-valuenow', String(pct));
    if (label != null) UI.statusText.textContent = label;
  }
  function showStatus(label, pct) {
    UI.secStatus.hidden = false;
    setBar(pct, label);
  }
  function hideStatus() { if (UI) UI.secStatus.hidden = true; }

  /* ── 모달 열기/닫기 ─────────────────────────────────────────── */
  function resetScannerState() {
    if (!UI) return;
    UI.secStatus.hidden = true;
    UI.secEdit.hidden = false;
    UI.secCam.hidden = false;
    UI.againRow.hidden = true;
    UI.result.textContent = '';
    if (UI.editLabel) UI.editLabel.lastChild.textContent = '(직접 입력하거나, 인식된 글씨를 고쳐서 다시 찾기)';
    UI.textarea.value = '';
    UI.thumb.hidden = true;
    UI.thumb.removeAttribute('src');
    setBar(0, '');
    showCamMessage('', false);
    UI.guide.hidden = true;
    UI.video.hidden = true;
    UI.camWrap.classList.remove('is-live');
    UI.shoot.disabled = true;
    UI.shoot.hidden = true;
    UI.flip.hidden = true;
  }

  function openModal() {
    buildModal();
    injectCss();
    resetScannerState();
    UI.modal.hidden = false;
    document.body.classList.add('ls-lock');
    try { UI.close.focus({ preventScroll: true }); } catch (e) {}
    /* 색인은 여기서 미리 만들어 둔다(첫 매칭이 즉시 끝나도록) */
    if (!IDX) setTimeout(function () { try { buildIndex(); } catch (e) {} }, 30);
    startCamera();
  }

  function closeModal() {
    if (!UI) return;
    stopCamera();
    UI.modal.hidden = true;
    document.body.classList.remove('ls-lock');
    var ob = document.getElementById('ls-open-btn');
    if (ob) { try { ob.focus({ preventScroll: true }); } catch (e) {} }
  }

  /* ── 카메라 ─────────────────────────────────────────────────── */
  function showCamMessage(msg, retry) {
    if (!UI) return;
    UI.camMsg.hidden = !msg;
    UI.camMsg.textContent = msg || '';
    UI.retry.hidden = !retry;
  }

  function stopCamera() {
    if (CAM.stream) {
      try { CAM.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    }
    CAM.stream = null; CAM.live = false;
    if (UI && UI.video) {
      try { UI.video.pause(); } catch (e) {}
      try { UI.video.srcObject = null; } catch (e) {}
      UI.video.hidden = true;
    }
    if (UI) {
      UI.guide.hidden = true;
      UI.shoot.disabled = true;
      UI.shoot.hidden = true;
      UI.flip.hidden = true;
      UI.camWrap.classList.remove('is-live');
    }
  }

  function startCamera() {
    if (!UI) return;
    stopCamera();
    showCamMessage('', false);
    UI.camWrap.classList.remove('is-live');
    /* 카메라 미리보기 자리는 항상 보이되, 실패하면 안내 문구를 띄운다 */
    var md = navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') {
      UI.camWrap.style.minHeight = '170px';
      showCamMessage('이 환경에서는 카메라를 열 수 없어요. 아래 「앨범에서 사진 선택」으로 라벨 사진을 올려 주세요.', false);
      return;
    }
    var constraints = { video: { facingMode: { ideal: CAM.facing }, width: { ideal: 1280 } }, audio: false };
    var p;
    try { p = md.getUserMedia(constraints); } catch (e) { p = Promise.reject(e); }
    p.then(function (stream) {
      if (UI.modal.hidden) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      CAM.stream = stream; CAM.live = true;
      UI.video.srcObject = stream;
      UI.video.hidden = false;
      UI.guide.hidden = false;
      UI.camWrap.classList.add('is-live');
      UI.camWrap.style.minHeight = '';
      UI.shoot.disabled = false;
      UI.shoot.hidden = false;
      UI.flip.hidden = false;
      UI.camMsg.hidden = true;
      var pl = UI.video.play();
      if (pl && pl.catch) pl.catch(function () {});
      /* 영상 비율에 맞춰 프레임 상자 비율 맞추기 (가이드 프레임 ↔ 실제 크롭 비율 일치) */
      var onMeta = function () {
        if (UI.video.videoWidth && UI.video.videoHeight) {
          UI.camWrap.style.aspectRatio = UI.video.videoWidth + ' / ' + UI.video.videoHeight;
        }
      };
      if (UI.video.readyState >= 1) onMeta(); else UI.video.addEventListener('loadedmetadata', onMeta, { once: true });
    }).catch(function (err) {
      var name = (err && err.name) || '';
      var msg;
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        msg = '카메라 권한이 허용되지 않았어요. 사진으로도 바로 찾을 수 있어요 — 아래 「앨범에서 사진 선택」을 눌러 라벨 사진을 올려 주세요. (브라우저 주소창의 카메라 권한을 허용으로 바꾸면 「카메라 다시 시도」로 카메라를 쓸 수 있어요.)';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
        msg = '카메라를 찾지 못했어요. 아래 「앨범에서 사진 선택」 또는 「사진 촬영」으로 라벨 사진을 올려 주세요.';
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        msg = '카메라가 다른 앱에서 쓰고 있어요. 그 앱을 닫고 「카메라 다시 시도」를 누르거나, 아래에서 사진을 올려 주세요.';
      } else {
        msg = '카메라를 열 수 없어요(이 환경에서는 카메라가 막혀 있을 수 있어요). 아래 「앨범에서 사진 선택」으로 사진을 올려 주세요.';
      }
      showCamMessage(msg, true);
    });
  }

  function shootCamera() {
    if (!CAM.live || !UI || !UI.video.videoWidth) return;
    var v = UI.video;
    var vw = v.videoWidth, vh = v.videoHeight;
    /* 가이드 프레임(좌우 6%, 위아래 11% 안쪽)만 크롭 */
    var gx = 0.06, gy = 0.11, gw = 0.88, gh = 0.78;
    var sx = Math.round(vw * gx), sy = Math.round(vh * gy), sw = Math.round(vw * gw), sh = Math.round(vh * gh);
    var c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    c.getContext('2d').drawImage(v, sx, sy, sw, sh, 0, 0, sw, sh);
    stopCamera();
    runPipeline(c);
  }

  /* ── 사진 파일 → 캔버스 → 전처리 ────────────────────────────── */
  function handleFile(file) {
    if (!file) return;
    if (file.type && file.type.indexOf('image') !== 0) { showOcrNotice('이미지 파일이 아니에요. 라벨 사진(JPG·PNG)을 올려 주세요.'); return; }
    stopCamera();
    showStatus('사진 준비하는 중…', 2);
    UI.textarea.value = '';
    UI.result.textContent = '';
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      try { runPipeline(img); } catch (e) { showPipelineError(e); }
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 1000);
    };
    img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) {} showPipelineError({ message: '이미지를 읽지 못했어요.' }); };
    img.src = url;
  }

  /* 오프스크린 캔버스 전처리 — mode: 'raw' | 'gray' | 'bin'
     raw: 색 그대로(긴 변 1500px 제한) · gray: 그레이스케일 + 1~99% 대비 신장 · bin: Otsu 이진화(어두운 배경이면 자동 반전).
     작은 사진(긴 변<700px)은 gray/bin에서 2배 확대해 Tesseract가 글자 높이를 잡기 쉽게 한다. */
  function preprocessToCanvas(src, mode) {
    mode = mode || 'raw';
    var w = src.videoWidth || src.naturalWidth || src.width;
    var h = src.videoHeight || src.naturalHeight || src.height;
    var long = Math.max(w, h);
    var scale = long > 1500 ? 1500 / long : 1;
    var up = (mode !== 'raw' && long * scale < 700) ? 2 : 1;
    var cw = Math.max(1, Math.round(w * scale * up)), ch = Math.max(1, Math.round(h * scale * up));
    var c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, cw, ch);
    if (mode === 'raw') return c;
    try {
      var id = ctx.getImageData(0, 0, cw, ch), d = id.data, n = cw * ch;
      var g = new Uint8ClampedArray(n), hist = new Uint32Array(256), i, j, v;
      for (i = 0, j = 0; i < d.length; i += 4, j++) {
        if (mode === 'val') {
          /* 최대 채널 — 금박·금색 글씨(밝은 성분)를 어두운 병·배경에서 살린다 */
          v = Math.max(d[i], d[i + 1], d[i + 2]);
        } else {
          v = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
        }
        g[j] = v; hist[v]++;
      }
      if (mode === 'gray' || mode === 'val') {
        var lo = 0, hi = 255, acc = 0, cut = n * 0.01;
        for (v = 0; v < 256; v++) { acc += hist[v]; if (acc > cut) { lo = v; break; } }
        acc = 0;
        for (v = 255; v >= 0; v--) { acc += hist[v]; if (acc > cut) { hi = v; break; } }
        var rng = Math.max(1, hi - lo);
        for (i = 0, j = 0; i < d.length; i += 4, j++) {
          var q = Math.round((g[j] - lo) / rng * 255);
          q = q < 0 ? 0 : (q > 255 ? 255 : q);
          d[i] = q; d[i + 1] = q; d[i + 2] = q; d[i + 3] = 255;
        }
      } else {
        var sum = 0; for (v = 0; v < 256; v++) sum += v * hist[v];
        var sumB = 0, wB = 0, best = 0, thr = 128;
        for (v = 0; v < 256; v++) {
          wB += hist[v]; if (!wB) continue;
          var wF = n - wB; if (!wF) break;
          sumB += v * hist[v];
          var mB = sumB / wB, mF = (sum - sumB) / wF;
          var bt = wB * wF * (mB - mF) * (mB - mF);
          if (bt > best) { best = bt; thr = v; }
        }
        var dark = 0; for (v = 0; v <= thr; v++) dark += hist[v];
        var lightText = dark > n * 0.5;   /* 어두운 픽셀이 다수 → 밝은 글씨(어두운 병·배경) → 반전 */
        for (i = 0, j = 0; i < d.length; i += 4, j++) {
          var qb = lightText ? (g[j] > thr ? 0 : 255) : (g[j] > thr ? 255 : 0);
          d[i] = qb; d[i + 1] = qb; d[i + 2] = qb; d[i + 3] = 255;
        }
      }
      ctx.putImageData(id, 0, 0);
    } catch (e) { /* 캔버스 읽기 실패 시 원본 그대로 OCR */ }
    return c;
  }

  function makeThumb(canvas) {
    try {
      var t = document.createElement('canvas');
      var s = Math.min(1, 240 / Math.max(canvas.width, canvas.height));
      t.width = Math.max(1, Math.round(canvas.width * s)); t.height = Math.max(1, Math.round(canvas.height * s));
      t.getContext('2d').drawImage(canvas, 0, 0, t.width, t.height);
      return t.toDataURL('image/jpeg', 0.72);
    } catch (e) { return ''; }
  }

  /* ── OCR (Tesseract.js v5 — CDN lazy) ───────────────────────── */
  function withTimeout(p, ms, tag) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; var e = new Error('timeout'); e.code = 'timeout'; e.tag = tag; reject(e); } }, ms);
      Promise.resolve(p).then(function (v) { if (done) return; done = true; clearTimeout(timer); resolve(v); }, function (e) { if (done) return; done = true; clearTimeout(timer); reject(e); });
    });
  }

  function loadTesseract() {
    if (W.Tesseract) return Promise.resolve(W.Tesseract);
    if (OCR.scriptPromise) return OCR.scriptPromise;
    OCR.scriptPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      var done = false;
      var timer = setTimeout(function () { if (done) return; done = true; OCR.scriptPromise = null; reject({ code: 'network', message: 'script timeout' }); }, 30000);
      s.src = TESS_URL; s.async = true;
      s.onload = function () {
        if (done) return; done = true; clearTimeout(timer);
        if (W.Tesseract) resolve(W.Tesseract);
        else { OCR.scriptPromise = null; reject({ code: 'load', message: 'Tesseract missing' }); }
      };
      s.onerror = function () {
        if (done) return; done = true; clearTimeout(timer);
        OCR.scriptPromise = null;
        if (s.parentNode) s.parentNode.removeChild(s);
        reject({ code: 'network', message: 'script failed to load' });
      };
      document.head.appendChild(s);
    });
    return OCR.scriptPromise;
  }

  function ensureWorker() {
    if (OCR.worker) return Promise.resolve(OCR.worker);
    if (OCR.workerPromise) return OCR.workerPromise;
    OCR.workerPromise = loadTesseract().then(function (T) {
      return T.createWorker('eng', 1, { logger: function (m) { if (OCR.onLog) { try { OCR.onLog(m); } catch (e) {} } } });
    }).then(function (w) {
      OCR.worker = w; OCR.workerPromise = null; OCR.engineLoaded = true;
      return w;
    }, function (e) {
      OCR.workerPromise = null;
      throw e;
    });
    return OCR.workerPromise;
  }

  function isOfflineError(e) {
    if (!e) return true;
    if (e.code === 'network' || e.code === 'load' || e.code === 'timeout') return true;
    var msg = String(e.message || e.name || '');
    return /network|failed to fetch|load|timeout|worker|import|script/i.test(msg) || e.name === 'TypeError';
  }

  var OFFLINE_MSG = '오프라인(미니앱) 환경에서는 자동 글씨 인식을 불러올 수 없어요. 아래 입력칸에 라벨 글씨를 직접 입력하시거나, 웹 브라우저에서 열어 카메라를 써 주세요.';

  /* 외부 네트워크가 막힌 환경(피클 미니앱·오프라인)이면 CDN을 부르지 않고 바로 수동 입력 안내로 간다 */
  function looksOfflineEnv() {
    try { if (navigator.onLine === false) return true; } catch (e) {}
    try { if (location.protocol !== 'http:' && location.protocol !== 'https:') return true; } catch (e) {}
    try { if (/Pickle/i.test(navigator.userAgent || '')) return true; } catch (e) {}
    return false;
  }

  /* OCR을 시작할 수 없을 때: 안내 + 수동 입력칸 활성화 */
  function enterManualFallback(msg, opts) {
    hideStatus();
    UI.secEdit.hidden = false;
    if (!UI.textarea.value) UI.textarea.value = '';
    UI.result.textContent = '';
    var note = el('p', { class: 'ls-note', id: 'ls-offline-note' }, msg);
    UI.result.appendChild(note);
    if (opts && opts.hint) UI.result.appendChild(el('p', { class: 'ls-none-help', style: 'margin-top:8px' }, opts.hint));
    if (opts && opts.focus !== false) { try { UI.textarea.focus({ preventScroll: true }); } catch (e) {} }
  }

  function showOcrNotice(msg) {
    if (!UI) return;
    hideStatus();
    UI.secEdit.hidden = false;
    UI.result.textContent = '';
    UI.result.appendChild(el('p', { class: 'ls-note' }, msg));
  }

  function showPipelineError(e) {
    hideStatus();
    UI.result.textContent = '';
    UI.result.appendChild(el('p', { class: 'ls-note' }, '사진을 처리하지 못했어요(' + ((e && e.message) || '알 수 없는 오류') + '). 다른 사진으로 다시 시도해 주세요.'));
  }

  /* 파이프라인: 캔버스/이미지 → 최대 4개 패스(원본 → 대비 보정 → 이진화 → 흑백 부분 판독)로 OCR·매칭.
     패스마다 판정(높음/후보/없음)과 점수를 비교해 가장 좋은 결과를 쓰고, 높음(≥0.86)이면 조기 종료. */
  var OCR_PASSES = [
    { mode: 'raw', psm: '6', tag: '' },
    { mode: 'raw', psm: '11', tag: '부분 판독 2차' },
    { mode: 'gray', psm: '3', tag: '대비 보정 3차' },
    { mode: 'gray', psm: '11', tag: '대비 보정 부분 판독 4차' },
    { mode: 'bin', psm: '11', tag: '이진화 5차' },
    /* v7: 금박·어두운 병처럼 색이 있는 글씨는 최대 채널(밝은 성분)로 뽑고, 이진화는 문단 모드로도 한 번 더 */
    { mode: 'val', psm: '11', tag: '금박 채널 6차' },
    { mode: 'bin', psm: '6', tag: '이진화 문단 7차' }
  ];
  var OCR_PASS_FRAC = 55 / OCR_PASSES.length;
  function verdictRank(r) {
    if (!r) return -1;
    return (r.verdict === 'high' ? 2 : (r.verdict === 'medium' ? 1 : 0)) * 10 + (r.top ? r.top.score : 0);
  }

  function runPipeline(source) {
    var canvas;
    try { canvas = preprocessToCanvas(source, 'raw'); } catch (e) { showPipelineError(e); return; }
    var thumbUrl = makeThumb(canvas);
    if (thumbUrl) { UI.thumb.src = thumbUrl; UI.thumb.hidden = false; } else UI.thumb.hidden = true;
    UI.secCam.hidden = true;
    UI.againRow.hidden = false;
    showStatus('OCR 엔진 불러오는 중…', 3);
    UI.secEdit.hidden = false;
    UI.textarea.value = '';
    if (UI.editLabel) UI.editLabel.lastChild.textContent = '(라벨에서 읽은 글씨 — 잘못 읽혔으면 고쳐서 「다시 찾기」)';
    UI.result.textContent = '';

    var t0 = nowMs();
    OCR.pass = 1;
    OCR.passLog = [];
    OCR.onLog = function (m) {
      if (!m) return;
      var st = m.status || '';
      var pr = Math.max(0, Math.min(1, Number(m.progress) || 0));
      if (st === 'recognizing text') {
        var k = Math.max(0, Math.min(OCR_PASSES.length - 1, (OCR.pass || 1) - 1));
        var def = OCR_PASSES[k];
        setBar(30 + k * OCR_PASS_FRAC + pr * OCR_PASS_FRAC * 0.9, '글씨 읽는 중…' + (def.tag ? ' ' + def.tag : '') + ' ' + Math.round(pr * 100) + '%');
      } else if (!OCR.engineLoaded) {
        setBar(4 + pr * 24, 'OCR 엔진 불러오는 중… ' + Math.round(pr * 100) + '%');
      }
    };

    if (looksOfflineEnv()) {
      OCR.lastRun = { error: 'offline-env', ocrMs: 0 };
      enterManualFallback(OFFLINE_MSG, { hint: '라벨에 적힌 이름을 직접 입력하고 「다시 찾기」를 누르면 등급 명단·도감과 100% 오프라인으로 대조합니다.' });
      return;
    }

    withTimeout(ensureWorker(), 60000, 'engine').then(function (worker) {
      OCR.engineLoaded = true;
      var state = { best: null, curPsm: null };
      function runPass(k) {
        var def = OCR_PASSES[k];
        OCR.pass = k + 1;
        var cv = null;
        try { cv = k === 0 ? canvas : preprocessToCanvas(source, def.mode); } catch (e) { cv = null; }
        if (!cv) return k >= OCR_PASSES.length - 1 ? Promise.resolve(state.best) : runPass(k + 1);
        setBar(30 + k * OCR_PASS_FRAC, '글씨 읽는 중…' + (def.tag ? ' ' + def.tag : '') + ' 0%');
        var chain = Promise.resolve();
        if (state.curPsm !== def.psm) {
          state.curPsm = def.psm;
          chain = Promise.resolve().then(function () { return worker.setParameters({ tessedit_pageseg_mode: def.psm }); }).catch(function () {});
        }
        var t1 = nowMs();
        return chain.then(function () {
          return withTimeout(worker.recognize(cv), 25000, 'recognize');
        }).then(function (res) {
          var data = (res && res.data) || {};
          var text = cleanOcrText(data.text || '');
          var match = text ? matchText(text) : null;
          var cand = { data: data, text: text, match: match, recMs: Math.round(nowMs() - t1), pass: k + 1 };
          OCR.passLog.push({ pass: k + 1, conf: data.confidence, verdict: match ? match.verdict : 'none', top: match && match.top ? match.top.entity.name : null, score: match && match.top ? Math.round(match.top.score * 100) / 100 : null, text: String(text || '').slice(0, 260) });
          if (!state.best || verdictRank(match) > verdictRank(state.best.match) + 0.001 ||
              (Math.abs(verdictRank(match) - verdictRank(state.best.match)) <= 0.001 && (data.confidence || 0) > (state.best.data.confidence || 0) && verdictRank(match) >= verdictRank(state.best.match))) {
            if (!state.best || verdictRank(match) >= verdictRank(state.best.match)) state.best = cand;
          }
          var v = match ? match.verdict : 'none';
          if (v === 'high' && match.top && match.top.score >= 0.86) return state.best;
          if (k >= OCR_PASSES.length - 1 || (nowMs() - t0) > 24000) return state.best;
          return runPass(k + 1);
        }, function () {   /* 이 패스 실패·타임아웃 → 다음 패스로 */
          if (k >= OCR_PASSES.length - 1 || (nowMs() - t0) > 24000) return state.best;
          return runPass(k + 1);
        });
      }
      return runPass(0);
    }).then(function (win) {
      if (!win) {
        OCR.lastRun = { error: 'no-pass', ocrMs: Math.round(nowMs() - t0) };
        enterManualFallback('라벨 글씨를 자동으로 읽지 못했어요. 아래 입력칸에 라벨의 와인 이름을 직접 입력하고 「다시 찾기」를 눌러 주세요.', { hint: '라벨의 큰 글씨(와이너리 이름·아펠라시옹)를 그대로 적으면 됩니다.' });
        return;
      }
      var tEnd = nowMs();
      OCR.lastRun = { ocrMs: Math.round(tEnd - t0), recMs: win.recMs, conf: win.data.confidence, raw: win.text, source: 'ocr', pass: win.pass || 1, passes: OCR.pass, passLog: OCR.passLog };
      UI.textarea.value = win.text;
      UI.secEdit.hidden = false;
      setBar(95, '등급 명단 대조 중…');
      setTimeout(function () {
        var tM = nowMs();
        var r = win.text ? matchText(win.text) : matchText('');
        OCR.lastRun.matchMs = Math.round(nowMs() - tM);
        OCR.lastRun.totalMs = Math.round(nowMs() - t0);
        OCR.lastRun.verdict = r.verdict;
        setBar(100, '완료');
        hideStatus();
        renderResult(r, { ocr: true, conf: win.data.confidence, emptyOcr: !String(UI.textarea.value).trim(), twoPass: (win.pass || 1) > 1 });
      }, 40);
    }).catch(function (err) {
      OCR.lastRun = { error: String((err && err.code) || (err && err.name) || err), ocrMs: Math.round(nowMs() - t0) };
      if (isOfflineError(err)) {
        enterManualFallback(OFFLINE_MSG, { hint: '라벨에 적힌 이름을 직접 입력하고 「다시 찾기」를 누르면 등급 명단·도감과 100% 오프라인으로 대조합니다.' });
      } else {
        enterManualFallback('자동 글씨 인식 중 문제가 생겼어요. 아래 입력칸에 라벨 글씨를 직접 입력하고 「다시 찾기」를 눌러 주세요.', { hint: '같은 문제가 반복되면 페이지를 새로고침해 보세요.' });
      }
    });
  }

  function nowMs() { return (W.performance && performance.now) ? performance.now() : Date.now(); }

  /* OCR 원문 정리: 합자·따옴표 정리, 줄 끝 하이픈으로 끊긴 단어 잇기(Château- / Villefranche → Château-Villefranche) */
  function cleanOcrText(t) {
    var raw = String(t || '').replace(/\r/g, '')
      .replace(/[\uFB01]/g, 'fi').replace(/[\uFB02]/g, 'fl')
      .replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'");
    var lines = raw.split('\n').map(function (l) { return l.replace(/\s+/g, ' ').trim(); });
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (!l) continue;
      if (/[-\u2013\u2014]$/.test(l) && i + 1 < lines.length && lines[i + 1]) {
        lines[i + 1] = l + lines[i + 1];
        continue;
      }
      out.push(l);
    }
    return out.join('\n');
  }

  function runManualMatch(text) {
    var v = String(text || '').trim();
    if (!v) { UI.result.textContent = ''; UI.result.appendChild(el('p', { class: 'ls-note' }, '찾을 와인 이름을 입력해 주세요. 예: Château Pichon Longueville')); return; }
    var t0 = (W.performance && performance.now) ? performance.now() : Date.now();
    var r = matchText(v);
    r.manualMs = ((W.performance && performance.now) ? performance.now() : Date.now()) - t0;
    if (OCR.lastRun) OCR.lastRun.manualMs = r.manualMs;
    renderResult(r, { manual: true });
  }

  function runExample(txt) {
    UI.textarea.value = txt;
    UI.secEdit.hidden = false;
    UI.secStatus.hidden = true;
    UI.thumb.hidden = true;
    UI.secCam.hidden = true;
    UI.againRow.hidden = false;
    if (UI.editLabel) UI.editLabel.lastChild.textContent = '(예시 문구 — 고쳐서 다른 이름으로도 찾아보세요)';
    runManualMatch(txt);
    try { UI.result.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
  }

  /* ══════════════════════════════════════════════════════════════════
     5. 결과 렌더링 — 3단계 판정
     ══════════════════════════════════════════════════════════════════ */
  var CLS_FLAGS = { France: '🇫🇷', Italy: '🇮🇹', Spain: '🇪🇸', Germany: '🇩🇪', 'United States': '🇺🇸' };
  var TIER_LABELS_DEFAULT = { main: '그랑 뱅 · 플래그십', second: '세컨드 와인', third: '서드 · 엔트리', white: '화이트', base: '입문 · 베이직', special: '스페셜 · 단일밭', sparkling: '스파클링 · 로제', sweet: '스위트' };

  function tierLabelOf(t) {
    var wd = W.WINE_WINERIES && W.WINE_WINERIES.meta && W.WINE_WINERIES.meta.tier_labels;
    return (wd && wd[t]) || TIER_LABELS_DEFAULT[t] || t || '';
  }
  function bucketLabelOf(b) {
    var bk = W.WINE_WINERIES && W.WINE_WINERIES.meta && W.WINE_WINERIES.meta.buckets;
    return (bk && bk[b]) || b || '';
  }

  function fmtScore(s) { s = Math.min(1, s); return (Math.round(s * 100) / 100).toFixed(2); }

  function whyText(res) {
    var parts = [];
    var strong = res.strong.slice().sort(function (a, b) { return b.w - a.w; }).slice(0, 5);
    strong.forEach(function (s) {
      if (s.sim >= 0.999) parts.push(s.t + '=' + s.q);
      else parts.push(s.t + '≈' + s.q + '(' + Math.round(s.sim * 100) + '%)');
    });
    return parts.join(' · ');
  }

  function entityKindLabel(e) {
    if (e.kind === 'cls') return '등급 명단';
    if (e.kind === 'winery') return '와이너리 도감';
    if (e.kind === 'app') return '산지 · 아펠라시옹';
    return '도감 · 와인 라인업';
  }

  function entityMetaText(e) {
    if (e.kind === 'app' && e.app) {
      var abits = [e.app.regionKo].concat(e.app.subregion ? [e.app.subregion] : []);
      return (CLS_FLAGS[e.app.country] || '🍷') + ' ' + abits.join(' · ');
    }
    if (e.kind === 'cls') {
      var bits = [e.cls.regionKo].concat(e.cls.village ? [e.cls.village] : []);
      return (CLS_FLAGS[e.cls.country] || '🍷') + ' ' + bits.join(' · ') + ' · ' + (e.cls.year != null ? e.cls.year + '년 기준' : '');
    }
    var w = e.win || {};
    var wbits = [w.area, w.subregion].filter(Boolean).join(' · ');
    return (w.country ? '🌍 ' : '') + (wbits || w.country || '');
  }

  function actionButtons(e, wineName) {
    var wrap = el('div', { class: 'ls-actions' });
    function add(label, act, primary) {
      var b = el('button', { class: 'btn ' + (primary ? 'primary' : 'ghost') + ' small', type: 'button', 'data-act': act }, label);
      b.addEventListener('click', function () { doAction(act, e, wineName); });
      wrap.appendChild(b);
    }
    if (e.cls) add('등급 명단에서 보기 →', 'cls', true);
    if (e.app) add('산지 탐험에서 보기 →', 'region', !e.cls);
    if (e.win && e.win.profile) add('도감·라인업 →', 'profile', !e.cls);
    if (e.win && e.win.lat != null) add('위치 지도에서 보기 →', 'map', false);
    return wrap.children.length ? wrap : null;
  }

  function doAction(act, e, wineName) {
    var B = W.WINE_ATLAS_BRIDGE;
    closeModal();
    if (!B) return;
    try {
      if (act === 'cls' && e.cls) B.wikiGoCls(e.cls.rid, e.cls.itemName);
      else if (act === 'region' && e.app && B.openRegion) B.openRegion(e.app.rid);
      else if (act === 'profile' && e.win) B.openWineryProfile(e.win.id, { resetScroll: true, wine: wineName || null });
      else if (act === 'map' && e.win) B.showOnWineryMap(e.win.id);
    } catch (err) { /* ignore */ }
  }

  function buildCard(e, res, opts) {
    opts = opts || {};
    var isWine = e.kind === 'wine' && e.wine;
    var card = el('article', { class: 'ls-card' + (opts.compact ? ' ls-dim' : ''), 'data-kind': e.kind, 'data-entity': e.key });
    var badges = el('div', { class: 'ls-badges' });
    badges.appendChild(el('span', { class: 'ls-badge kind' }, entityKindLabel(e)));
    if (e.kind === 'cls') {
      badges.appendChild(el('span', { class: 'ls-badge tier' }, e.cls.tier + (e.cls.year != null ? ' · ' + e.cls.year : '')));
      if (e.cls.isRef) badges.appendChild(el('span', { class: 'ls-badge' }, '참고 목록 · 공식 등급 아님'));
      if (e.moreCls && e.moreCls.length) badges.appendChild(el('span', { class: 'ls-badge' }, '외 등급 ' + e.moreCls.length + '개'));
    } else if (e.kind === 'winery') {
      var b0 = bucketLabelOf(e.win && e.win.bucket); if (b0) badges.appendChild(el('span', { class: 'ls-badge tier' }, b0));
    } else if (isWine) {
      badges.appendChild(el('span', { class: 'ls-badge tier' }, tierLabelOf(e.wine.tier) || '와인 라인업'));
    }
    if (e.win && e.win.lat != null) badges.appendChild(el('span', { class: 'ls-badge flag' }, '위치 좌표 있음'));
    card.appendChild(badges);

    var displayName = e.name;
    if (isWine) displayName = e.wine.name;
    card.appendChild(el('h3', { class: 'ls-card-name display' }, displayName));

    var metaBits = [];
    if (e.kind === 'cls' || e.kind === 'app') metaBits.push(entityMetaText(e));
    else if (e.win) metaBits.push(entityMetaText(e));
    if (isWine && e.win) metaBits.push('와이너리: ' + (e.win.name_ko ? e.win.name + ' (' + e.win.name_ko + ')' : e.win.name));
    if (e.kind === 'cls' && e.win && e.win.name_ko) metaBits.push(e.win.name_ko);
    card.appendChild(el('p', { class: 'ls-card-meta' }, metaBits.filter(Boolean).join(' · ')));

    if (e.kind === 'cls') {
      var clsLine = e.cls.classification + (e.cls.village ? ' — ' + e.cls.village : '');
      card.appendChild(el('p', { class: 'ls-card-meta' }, clsLine));
    }
    if (e.kind === 'winery' && e.win && e.win.cls) card.appendChild(el('p', { class: 'ls-card-meta' }, e.win.cls));
    if (isWine && e.wine.note) card.appendChild(el('p', { class: 'ls-card-wine' }, e.wine.note));

    if (res && res.strong && res.strong.length) {
      var why = el('p', { class: 'ls-card-why' }, ['라벨에서 읽은 글씨 ↔ 이름 일치: ', el('b', null, whyText(res)), res.phrase ? ' · 이름 문구 그대로 일치' : '']);
      card.appendChild(why);
    }
    var acts = actionButtons(e, isWine ? e.wine.name : null);
    if (acts) card.appendChild(acts);
    return card;
  }

  function buildCand(e, res) {
    var li = el('li', { class: 'ls-cand', 'data-kind': e.kind, 'data-entity': e.key });
    li.appendChild(el('div', { class: 'ls-cand-top' }, [el('span', { class: 'ls-cand-name' }, e.name), el('span', { class: 'ls-cand-score mono' }, fmtScore(res.score))]));
    var bar = el('div', { class: 'ls-cand-bar' }, [el('span', { style: 'width:' + Math.round(Math.min(1, res.score) * 100) + '%' })]);
    li.appendChild(bar);
    var bits = [entityKindLabel(e)];
    if (e.kind === 'cls') bits.push(e.cls.tier);
    else if (e.kind === 'app' && e.app) bits.push([e.app.regionKo, e.app.subregion].filter(Boolean).join(' · '));
    else if (e.kind === 'wine' && e.wine) bits.push(tierLabelOf(e.wine.tier));
    else if (e.kind === 'winery' && e.win) bits.push(bucketLabelOf(e.win.bucket));
    if (e.kind === 'cls') { if (e.cls.village) bits.push(e.cls.village); bits.push(e.cls.regionKo); }
    else if (e.win) bits.push([e.win.area, e.win.subregion].filter(Boolean).join(' · '));
    li.appendChild(el('div', { class: 'ls-cand-meta' }, bits.filter(Boolean).join(' · ')));
    li.appendChild(el('div', { class: 'ls-cand-why' }, ['일치 근거: ', el('b', null, whyText(res)), ' · 점수 ' + fmtScore(res.score)]));
    var acts = actionButtons(e, e.kind === 'wine' && e.wine ? e.wine.name : null);
    if (acts) li.appendChild(acts);
    return li;
  }

  function renderResult(r, opts) {
    opts = opts || {};
    var box = UI.result;
    box.textContent = '';
    var wrap = el('div', { class: 'ls-verdict', 'data-verdict': r.verdict });
    var cts = r.counts || (IDX && IDX.counts) || { clsRows: 1082, winsProfile: 253 };

    if (r.verdict === 'high') {
      var top = r.results[0];
      wrap.appendChild(el('div', { class: 'ls-vhead' }, [
        el('span', { class: 'ls-vico', 'aria-hidden': 'true' }, '✅'),
        el('div', null, [
          el('strong', null, top.entity.kind === 'app' ? '산지 아펠라시옹 확인됨' : '등급 확인됨'),
          el('small', null, '라벨에서 읽은 글씨가 명단과 높은 신뢰도로 일치했어요 · 점수 ' + fmtScore(top.score) + ' · ' + Math.round(r.ms || 0) + 'ms')
        ])
      ]));
      wrap.appendChild(buildCard(top.entity, top, {}));
      var others = r.results.slice(1).filter(function (x) { return x.score >= Math.max(MED_CONF, top.score * 0.75); });
      if (others.length) {
        wrap.appendChild(el('h4', { class: 'ls-secttl' }, '함께 일치한 다른 항목'));
        var list = el('div', { class: 'ls-more-list' });
        others.slice(0, 4).forEach(function (x) { list.appendChild(buildCand(x.entity, x)); });
        wrap.appendChild(list);
      }
      box.appendChild(wrap);
    } else if (r.verdict === 'medium') {
      wrap.appendChild(el('div', { class: 'ls-vhead' }, [
        el('span', { class: 'ls-vico', 'aria-hidden': 'true' }, '🟡'),
        el('div', null, [
          el('strong', null, '비슷한 후보 ' + r.results.length + '개'),
          el('small', null, '하나로 딱 떨어지지 않았어요 — 후보를 골라 확인하거나, 위 글씨를 고쳐 「다시 찾기」를 눌러 보세요.')
        ])
      ]));
      var ol = el('ol', { class: 'ls-more-list', style: 'margin:0;padding:0;list-style:none' });
      r.results.forEach(function (x) { ol.appendChild(buildCand(x.entity, x)); });
      wrap.appendChild(ol);
      box.appendChild(wrap);
    } else {
      wrap.appendChild(el('div', { class: 'ls-vhead' }, [
        el('span', { class: 'ls-vico', 'aria-hidden': 'true' }, '⚪'),
        el('div', null, [
          el('strong', null, '현재 명단에 없음'),
          el('small', null, opts.emptyOcr ? '라벨 글씨를 거의 읽지 못했어요.' : '아래 안내를 확인해 보세요.')
        ])
      ]));
      var p = el('p', { class: 'ls-none-help' }, ['현재 아틀라스 등급 명단(', String(cts.clsRows).replace(/\B(?=(\d{3})+(?!\d))/g, ','), '개) 및 도감(', String(cts.winsProfile), '곳)에서 찾지 못했습니다.']);
      wrap.appendChild(p);
      var ul = el('ul', { class: 'ls-none-list' }, [
        el('li', null, '① 등급 미등재 와인이거나'),
        el('li', null, '② 신대륙/비분류 와인이거나'),
        el('li', null, '③ 라벨 글씨가 잘못 읽혔을 수 있어요.')
      ]);
      wrap.appendChild(ul);
      wrap.appendChild(el('p', { class: 'ls-none-help' }, [el('b', null, '위 입력칸의 글씨를 고쳐 「다시 찾기」'), '를 눌러 보세요 — 고치면 0.01초 만에 다시 대조합니다. 예: Château Pichon Longueville, Clos de Vougeot']));
      box.appendChild(wrap);
    }
  }

  /* ══════════════════════════════════════════════════════════════════
     6. 초기화 — 「등급 명단」 탭의 📷 라벨 스캔 버튼 연결
     ══════════════════════════════════════════════════════════════════ */
  function init() {
    injectCss();
    var btn = document.getElementById('ls-open-btn');
    if (btn && !btn._lsBound) {
      btn._lsBound = true;
      btn.addEventListener('click', openModal);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* 테스트·디버그용 공개 API (UI와 무관하게 매칭 엔진만 호출 가능) */
  W.WineLabelScanner = {
    matchText: matchText,
    buildIndex: buildIndex,
    open: openModal,
    close: closeModal,
    tokenize: tokenize,
    tokenSim: tokenSim,
    stats: function () { var i = buildIndex(); return i.counts; },
    get lastRun() { return OCR.lastRun; },
    _version: '6.0.0'
  };
})();
