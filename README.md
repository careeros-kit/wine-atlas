# 🍷 와인 산지 아틀라스 (Wine Region Atlas)

전 세계 와인 산지의 **등급 체계 · 밭(클리마) · 라벨 법규**를 준전문가(WSET Level 3 / GuildSomm / 각국 공식 규정) 수준으로 정리한 무료 스터디 웹앱입니다.

**바로가기 → https://careeros-kit.github.io/wine-atlas/**

설치 없이 브라우저에서 바로 열리고, 모든 데이터가 파일 안에 들어 있어 서버 통신 없이 동작합니다. 학습 기록은 브라우저 localStorage에만 남습니다.

## 수록 내용 (2026-12-25 기준)

| 구분 | 수량 |
|---|---|
| 산지(권역) | 45개 (프랑스 6 · 이탈리아 3 · 스페인·포르투갈 8 · 독일·오스트리아 2 · 미국 5 · 오세아니아 10 · 남미·남아공 11) |
| 라벨 법규 조항 | 314개 |
| 세부 산지 | 209개 |
| 인터랙티브 SVG 지도 | 45개 산지, 클릭 요소 584개, 확대도 5종 (부르고뉴 코트 도르 · 샴페인 남부 · 바롤로·바르바레스코 · 바하우 · 남호주) |
| 등급별 와이너리 명단 | 9개 산지 · 39개 등급 · 1,082개 항목 |
| 라벨 해독 플래시카드 | 174장 |
| 실전 퀴즈 | 202문항 |
| 실제 라벨 사진 퀴즈 | 49문항 (라벨 사진 49장) · 스캐너 평가셋은 샴페인·보르도 대표 라벨 13장 추가로 62장 |
| 빈티지 차트 | 37개 차트 · 578개 빈티지 셀 (2010–2026, Wine Spectator · Wine Advocate(RP) 1970–2025 · Wine Enthusiast 2026) |

## 8개 학습 모드

1. **산지 탐험** — 45개 산지의 개요, 기후·토양, 주요 품종, 등급 피라미드, 법규 조항, 세부 산지, 라벨 읽기 팁, 출처. SVG 지도에서 산지를 클릭해 바로 들어갑니다.
2. **라벨 해독** — 라벨을 먼저 읽고 탭해서 해독과 대조하는 174장 플래시카드.
3. **사진 퀴즈** — Wikimedia Commons의 실제 와인 라벨 사진으로 푸는 49문항.
4. **실전 퀴즈** — 산지별 202문항 객관식.
5. **등급 명단** — 보르도 1855 · 크뤼 부르주아 2025 · 부르고뉴 그랑 크뤼 33 AOC · 샴페인 · 알자스 · 론 · 독일 VDP · 바롤로 MGA · 까바 등급별 전체 명단 검색. 탭 상단 **📷 라벨 스캔**을 누르면 와인 라벨을 카메라로 찍거나 사진을 올려 브라우저 안에서만 글씨를 읽고(OCR, Tesseract.js — 처음 실행할 때만 내려받음) 등급 명단 1,082개·도감 253곳/927개 와인·산지 아펠라시옹과 대조해 등급·와이너리·라인업을 찾아 줍니다. (v6: 최대 5패스 OCR — 원본 → 부분 판독 → 대비 보정 → 대비 보정 부분 판독 → 이진화 — 로 다시 읽고 가장 좋은 판정을 채택, 빌라주·지역 아펠라시옹 색인 추가, OCR 오차를 허용하는 문구 일치 보너스.) 명단에 없으면 “현재 명단에 없음”과 함께 인식된 글씨를 고쳐 다시 찾을 수 있고, 오프라인(피클 미니앱)에서도 입력칸에 직접 써서 검색됩니다. 외부 서버·유료 API 없음.
6. **비교표** — 시험 직전에 훑는 핵심 비교표.
7. **빈티지 차트** — 37개 산지의 2010–2026 빈티지 점수·시음 적기·작황 요약. Wine Spectator 최신 차트를 중심으로 Wine Advocate(RP) 1970–2025 · Wine Enthusiast 2026 차트를 겹쳐 보여 주고, 연도 칸을 누르면 그 해 작황(날씨·스타일)이 펼쳐집니다.
8. **와이너리** — 세계 지리 베이스맵(Natural Earth 국가 윤곽·강·호수·도시, 오프라인 번들) 위에 검증 좌표 839곳의 와이너리를 그린 캔버스 지도와 253개 와이너리 라인업 도감·검색. 두 손가락 핀치 확대·축소·회전(12° 이상 기울이면 회전), 한 손가락 드래그, 우상단 나침반으로 북쪽 고정. 줌 단계에 따라 산지별 수 버블 → 등급별 클러스터 → 개별 핀+이름 라벨로 나뉩니다. (v6: 부르고뉴·샤블리 밭 경계와 바롤로 DOCG·코무네 경계를 확대 시 표시. v7: 보르도 주요 AOC 20종 필지 경계, 샴페인 AOC 전체 윤곽·5대 서브지역·그랑 크뤼 17마을 경계 추가 — 프리셋에 '샴페인 그랑 크뤼 17마을', '샴페인 5대 서브지역', '보르도 주요 AOC 경계', '메독 AOC', '생테밀리옹·포므롤 AOC' 추가.)

## 출처와 라이선스

- 등급·법규 수치는 INAO, BIVB, VDP, 각국 규제기관의 공식 문서와 2차 검증 자료를 2026-12-25에 확인해 정리했습니다. 규정은 개정되므로 시험 직전 최신 공고를 다시 확인하세요.
- 라벨 사진 49장은 Wikimedia Commons의 자유 라이선스(CC BY / CC BY-SA / Public domain) 파일이며, 사진별 원본·저자·라이선스는 [`labels/README.md`](labels/README.md)와 [`labels/_sources.json`](labels/_sources.json)에 적어 두었습니다.

## 파일 구성

```
index.html                 앱 본체 (HTML/CSS/JS 인라인, 외부 요청 없음)
wine-data.js               산지 45개 데이터 (법규·등급·품종·출처·퀴즈)
wine-maps.js               SVG 지도 데이터
wine-classifications.js    등급별 와이너리 명단
wine-photo-quizzes.js      실제 라벨 사진 퀴즈
wine-vintages.js           빈티지 차트 데이터 37개 (WS · RP 1970–2025 · WE 2026)
wine-wineries.js           와이너리 904곳(검증 좌표 839 · 도감 253곳·927 와인) 데이터
wine-vineyard-geo.js       밭(클리마)·AOC 경계 오프라인 번들 — 부르고뉴 그랑 크뤼 39·프리미어 크뤼 665·빌라주 41(INAO parcellaire, Licence Ouverte 2.0), 바롤로 DOCG + 코무네 11(Regione Piemonte·ISTAT, CC BY 4.0), 보르도 주요 AOC 20종(INAO parcellaire), 샴페인 AOC 윤곽(INAO aires géographiques)·5대 서브지역·그랑 크뤼 17마을(IGN ADMIN EXPRESS 코뮌 경계)
wine-winmap-geo.js         세계 지리 베이스맵 (Natural Earth 1:10m/1:50m 국가·강·호수·도시·산지 구역, public domain)
wine-locator-geo.js        산지 지도 옆 국가 모형 미니맵
wine-label-scanner.js      📷 라벨 등급 스캐너 (OCR lazy-load · 퍼지 매칭 · 수동 입력) — 외부 요청은 OCR 첫 실행 때 Tesseract.js CDN만
labels/                    라벨 사진 62장 + 출처
assets/og-cover.png        카톡·SNS 링크 공유 미리보기 이미지
```

## v6 업데이트 (2027-01-02)

- **와이너리 좌표 보강**: 검증 좌표 649곳 → **821곳**(+172), 미확인 후보 245곳 → **67곳**. 출처: 프랑스 Annuaire des Entreprises 공식 주소·기업 데이터 65곳(Licence Ouverte), Overture Maps places(Wineries) 81곳(CDLA-Permissive-2.0), OpenStreetMap 이름 정확 일치 26곳. 같은 이름의 다른 생산자·사무실 주소는 제외하고 확실한 근거가 있는 것만 채웠습니다. 등급 클리마 이름과 겹치는 일반 지명 4건과 중복 2건은 정리했습니다.
- **밭(클리마) 경계**: 부르고뉴는 INAO 공식 «Délimitation parcellaire des AOC viticoles»(2026-11-30판, Licence Ouverte 2.0)에서 그랑 크뤼 39개·프리미어 크뤼 665개·빌라주 41개 경계를, 바롤로는 Regione Piemonte DOCG 생산구역 + ISTAT 11개 코무네 경계(CC BY 4.0)를 오프라인 번들로 내장했습니다. 확대하면 경계와 이름이 이름 충돌을 피하며 단계적으로 나타납니다(그랑 크뤼 → 빌라주 → 프리미어 크뤼). 바롤로 MGA 170개 정밀 경계는 공개 라이선스 자료가 확인되지 않아 그리지 않았습니다. 초기 로드 외부 요청은 여전히 0건입니다.
- **라벨 스캐너 v6**: 실제 라벨 사진 49장 자동 판독 테스트에서 고신뢰(high) 14장 → **26장**, 후보(medium) 5장, 없음(none) 18장(변경 전 34장). 04(Savigny-lès-Beaune)·18(Châteauneuf-du-Pape) 모두 고신뢰로 판정됩니다. 미등재 와인(합성 Yellow Tail·Two Buck Chuck, Barefoot 텍스트)은 여전히 '현재 명단에 없음'으로 거부됩니다. 밭 경계·좌표·스캐너 결과는 모두 브라우저 안에서만 처리됩니다.

## v7 업데이트 (2027-01-03)

- **와이너리 좌표 821 → 839곳**: 미확인 67곳 중 8곳을 공개 데이터로 더 확인했습니다 — Wikidata 좌표 3곳(Château Romer du Hayot, d'Arenberg, Ridge Vineyards), BAN(Base Adresse Nationale) 리외디 5곳(Château Guitignan·Panigon·la Chandellière·Saint-Bonnet·Gémeillan — 리외디 중심점, 근사). 남은 59곳은 이름·위치가 일치하는 근거가 없어 사유와 함께 `winery-v7-unresolved.json`에 남겼습니다.
- **샴페인 대표 하우스 10곳 추가**: 도츠(Deutz)·루이나르(Ruinart)·G.H. 뭄·듀발 르로이·바롱 드 로칠드·랑송·앙리오·조제프 페리에·니콜라 푀이야트·피퍼 하이직 — Annuaire des Entreprises(프랑스 공식 기업·주소)와 BAN 주소 지오코딩(공식 사이트 주소 확인) 좌표.
- **샴페인 경계**: INAO «Délimitation des aires géographiques des SIQO»(2026-11-30)의 Champagne AOC 전체 윤곽(635개 코뮌, 점선), UMC(Union des Maisons de Champagne) 구역표의 코뮌 묶음으로 만든 5대 서브지역(몽타뉴 드 랭스·발레 드 라 마른·코트 데 블랑·코트 드 세잔·코트 데 바), 그랑 크뤼 17마을 경계(IGN ADMIN EXPRESS 코뮌 경계, 2016·2018 통합 마을은 통합 전 코뮌 경계 Aÿ·Oger·Louvois). 샴페인은 INAO가 필지(parcellaire) 경계를 아직 공개하지 않아 코뮌 경계만 실었습니다.
- **보르도 경계**: INAO «Délimitation parcellaire des AOC viticoles»(2026-11-30)의 Gironde 레코드에서 주요 AOC 20종(포이약·생줄리앙·생테스테프·마고·리스트락·물리스·오트메독·메독·페삭레오냥·그라브·소테른·바르삭·세롱·루피아크·생트크루아뒤몽·생테밀리옹 그랑 크뤼·포므롤·랄랑드드포므롤·프롱삭·카농프롱삭) 필지 경계를 40m 안팎으로 단순화해 내장.
- **라벨 스캐너 v7**: 도감 프로필이 없는 와이너리까지 전부(904곳) 색인, 같은 하우스 라인업 동점은 불확실로 보지 않는 판정, 금박·어두운 병용 최대 채널 패스와 문단 이진화 패스 추가(7패스), 'Brut Impérial'·'Prestige' 같은 수식어를 일반어로 처리, 흔한 한 단어(예: tour)만 겹치는 이름의 오탐 억제. Wikimedia Commons 자유 라이선스 샴페인·보르도 대표 라벨 13장을 평가셋에 추가(49 → 62장). 62장 평가에서 high 정확 27/49 → 34/62(오탐 high 0), 네거티브(Yellow Tail·Two Buck Chuck·Barefoot·Robert Fleury)는 모두 '명단에 없음'.
