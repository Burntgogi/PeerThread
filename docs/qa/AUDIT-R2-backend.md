# 2차 백엔드 감사 — 추출 조각 정리와 에이전트 프롬프트 보정

MemOnce 28쪽 PDF(`test/2611.27973v1.pdf`)와 회귀 픽스처 2편(`1706.03762`, `1512.03385`)을 대상으로 1차 감사 이후 남은 짧은 조각·제어문자·알고리즘·템플릿·에이전트 프롬프트 문제를 수정했다.

## 전후 수치 비교

### MemOnce (`test/2611.27973v1.pdf`, 28쪽)

| 지표 | 수정 전 | 수정 후 | 변화 |
|---|---:|---:|---:|
| 전체 게시물 | 689 | 654 | -35 |
| 종류별 게시물 (heading / text / list / code / media) | 45 / 570 / 35 / 0 / 39 | 45 / 533 / 35 / 2 / 39 | code +2, text -37 |
| 숫자·기호만 있는 게시물 | 0 | 0 | 유지 |
| 본문·목록 중 40~200자 비율 | 94.7% (분모 605) | 98.9% (분모 568) | +4.2%p |
| 빈 게시물 (`text.trim() === ""`) | 0 (28쪽 ``/`` 2건 빈 글리프 노출) | 0 (`shred()` 빈 piece 차단 + 괄호 조각 제거) | 해소 |
| 제어문자 포함 게시물 | 2 (`#101 \u0000`, `#419 \u0002`) | 0 | -2 |
| 본문·목록 중 25자 미만 게시물 | 22 | 3 | -19 |

#### 25자 미만 게시물 목록 비교

- **수정 전 (22개)**:
  `#2p1:"Large Language Models"`, `#75p3:"Problem Setup."`, `#92p3:"oL"`, `#93p3:"=1 ∈ RL×N×2D, l"`, `#152p5:"= {ms+1, . . . , mk}."`, `#174p6:"Advantage Analysis."`, `#208p7:"Baselines."`, `#220p8:"Implementation Details."`, `#281p10:"Ablation Summary."`, `#331p16:"sequence compression."`, `#411p18:"ni"`, `#412p18:"Update Gshortt"`, `#418p18:"i longt"`, `#419p18:"\u0002 ∈G"`, `#458p19:"turns."`, `#472p20:"Pre-training Details."`, `#524p21:"Question: {question}"`, `#525p21:"Correct Answer: {answer}"`, `#643p27:"≥ H(yt|xt,Mt)"`, `#664p28:""`, `#665p28:""`, `#669p28:"+1 αjl on early states."`
- **수정 후 (3개)**:
  `#2p1:"Large Language Models"`, `#323p16:"sequence compression."`, `#395p18:"m+ ∈ Glongt :"`

### 회귀 픽스처 (`tools/qa/measure.mts`)

| 논문 | 수정 전 40~200자 | 수정 후 40~200자 | 수정 전 / 후 게시물 | dangling |
|---|---:|---:|---:|---:|
| `1706.03762` (Attention) | 97.3% | 98.2% | 263 / 260 | 0 / 0 |
| `1512.03385` (ResNet) | 98.2% | 99.5% | 420 / 417 | 0 / 0 |

## 발견 사항과 수정 내역

| 항목 | 원인 | 조치 | 커밋 |
|---|---|---|---|
| 1. 빈 게시물 방지 | `shred()`에서 공백 전용 텍스트나 측정값 필터 이후 빈 piece가 남아도 스킵 가드가 불완전했고, 28쪽 `#664`/`#665`는 대형 괄호 조각(``, ``)이 단독 게시물로 방출됨 | `sourceBlocks`에서 `trim()` 필터를 적용하고 `pieces` 방출 직전 공백 piece를 제거해 빈 게시물을 차단, `seq` 연속성 및 `thread` 증가 정합성 유지 | `31a4593` |
| 2. 제어문자 제거 | PDF 수식 폰트 추출 시 `\u0000`, `\u0002` 등 C0 제어문자와 `\uFFFD`가 본문에 잔존(`#101`, `#419`) | `normalize()` 및 `blockText()`의 span 정규화 단계에서 `\n`을 제외한 `U+0000–U+001F`, `U+007F`, `U+FFFD`를 제거 | `6ec676b` |
| 3. Run-in 소제목 병합 | `"Problem Setup."`, `"Baselines."` 등 마침표로 끝나는 짧은 굵은 소제목이 별도 블록으로 분리되거나, 같은 블록 안에서 뒤 문장이 `keep_max`를 초과할 때 `pack()`이 짧은 `buffer`를 단독 방출 | 별도 블록의 굵은 run-in 소제목을 다음 문단 앞에 접두 병합하고, `pack()`에서 `min` 미만 `buffer` 뒤에 긴 문장이 올 때 합쳐서 분할하도록 보정 | `78d1220` |
| 4. 수식 조각 및 Algorithm 영역 | 수식 주변의 25자 미만 수식 조각(`"oL"`, `"=1 ∈ RL×N×2D, l"`, `"≥ H(yt\|xt,Mt)"`, `"+1 αjl on early states."`, `""`/`""`)이 단독 게시물로 분리됐고, 18쪽 `"Algorithm 1 Continual Inference..."`는 구두점 없는 헤더와 본문 줄이 19개 text 게시물로 쪼개짐 | `U+239B–U+23B3` 단독 괄호 조각을 제외하고, 본문 사이의 짧은 수식 조각을 패킹 전 앞 문단에 흡수. `Algorithm N` 영역의 `Require:`/`Ensure:`/`Input:`/`Output:`/`for`/`Update`/`end` 등 본문을 하나의 `code` 게시물로 통합 | `2573271` |
| 5. 템플릿 줄 통합 | 21쪽 평가 프롬프트의 `"Question: {question}"`, `"Correct Answer: {answer}"`, `"Model Response: {response}"`가 짧은 개별 text 게시물로 방출 | 연속된 짧은 `Label: {placeholder}` 블록을 하나의 `code` 게시물로 묶음 | `ee3b61f` |
| 6. 에이전트 프롬프트 보정 | 로컬 Qwen이 스레드 게시물을 약 50자로 짧게 생성했고, 멘션 프롬프트의 `"600자 이내"`가 `max_output_tokens`(기본 1024)와 불일치 | `threadSystemPrompt()`에 `"각 게시물은 100~140자"` 명시 및 약 120자 한국어 JSON 예시 1줄 추가. `mentionSystemPrompt()`에서 `max_output_tokens >= 1024`이면 글자 수 제한 문구를 생략하고 미만이면 토큰 수에 비례해 산출 | `8dd7aef` |

## 검증

Node 22.23.5 기준 전체 테스트(`npm test`, 9개 파일 61개 테스트)와 전체 빌드(`npm run build`) 통과를 확인했다.

```powershell
npx tsx tools/qa/diag.mts test/2611.27973v1.pdf
npx tsx tools/qa/measure.mts
npm test
npm run build
```

## 남은 항목

1. **`#2p1` `"Large Language Models"`**: 1쪽 논문 제목이 두 줄 블록으로 분리되면서 첫 줄만 `titleBlock`(heading)으로 인식되고 둘째 줄이 별도 text 게시물로 남는다.
2. **`#323p16` `"sequence compression."`**: `kind === 'list'` 블록의 마지막 줄이 다음 `text` 블록으로 넘어간 케이스로, 현재 `continuesParagraph`는 `kind === 'text'`에만 적용된다.
3. **`#395p18` `"m+ ∈ Glongt :"`**: 17쪽 본문 말미에서 넘어온 수식 꼬리지만 18쪽 상단에 플로팅된 `Algorithm 1` 박스가 사이에 끼어 있어 17쪽 문단과 인접하지 않아 남는다.
4. **로컬 모델 실측**: 에이전트 스레드 프롬프트 개선 효과(실제 평균 글자 수 변화)는 로컬 Qwen 추론 환경에서 추가 A/B 측정이 필요하다.
