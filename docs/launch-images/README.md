# PeerThread 사용 사례와 실제 화면

*Attention Is All You Need*를 서재에 넣고 읽기, 원문 확인, 발췌 보관, 디펜스 연습을 차례로 진행했습니다. 이미지를 누르면 원본 크기로 볼 수 있습니다. [시연에 사용한 PDF](../../apps/server/test/fixtures/1706.03762.pdf)

## 1. 논문을 타임라인으로

| 사용 사례 삽화 | 실제 타임라인 |
| --- | --- |
| [![PDF가 짧은 카드로 나뉘는 모습](01-reading-timeline.png)](01-reading-timeline.png) | [![60개가 열린 타임라인과 게시물 30개 더 보기 버튼](screens/01-timeline.png)](screens/01-timeline.png) |

홈에서 PDF를 올리고 논문을 엽니다. `+30 · 게시물 30개 더 보기`를 누른 뒤 전체 258개 중 60개 카드가 열린 상태입니다. 위쪽에는 읽은 위치와 열린 위치가 각각 표시됩니다.

## 2. 그림·표를 원문에서 확인

| 사용 사례 삽화 | 실제 표 미리보기 |
| --- | --- |
| [![그림과 표를 원본 PDF에서 찾는 모습](02-verify-source.png)](02-verify-source.png) | [![Table 1 원문 영역과 PDF 6쪽 표시](screens/02-table-preview.png)](screens/02-table-preview.png) |

서재의 `논문 둘러보기`에서 `Table 1`을 열고 `확대`를 누릅니다. 확대 화면의 `페이지 전체 보기`로 표가 놓인 원본 쪽을 확인할 수 있습니다. [Figure 1 확대](screens/02-figure-zoom.png) · [Table 1이 있는 PDF 6쪽 전체](screens/02-pdf-page.png)

## 3. 논문 정리와 발췌 보관

| 사용 사례 삽화 | 실제 서재 폴더 |
| --- | --- |
| [![논문을 폴더로 정리하고 발췌를 Markdown으로 저장하는 모습](03-research-archive.png)](03-research-archive.png) | [![연구 프로젝트 아래 선행연구 폴더에 보관한 논문과 게시물 수](screens/03-archive-folder.png)](screens/03-archive-folder.png) |

`연구 프로젝트` 아래 `선행연구` 폴더를 만들고 논문과 게시물 `#35`를 각각 담았습니다. `#35`에 붙인 좋아요와 메모는 `좋아요` 화면에서 골랐습니다. `같은 문단 포함`을 켜고 내려받은 Markdown에 메모, 이어지는 문장, 논문 정보가 모두 들어 있었습니다. [발췌 바구니와 Markdown 다운로드](screens/03-excerpts-markdown.png)

## 4. AI 지도교수와 디펜스 연습

| 사용 사례 삽화 | 실제 디펜스 스레드 |
| --- | --- |
| [![지도교수 에이전트가 결론의 근거를 묻는 모습](04-advisor-practice.png)](04-advisor-practice.png) | [![시연용 지도교수 질문과 사용자 답변, 후속 질문이 표시된 스레드](screens/04-advisor-followup.png)](screens/04-advisor-followup.png) |

게시물 `#35`의 스레드에서 `@advisor`를 불러 질문을 받고, 그 답글에 응답해 후속 질문을 받았습니다. 답글의 `#35` 인용을 눌러 타임라인의 원문 카드로 이동했습니다. 시연 답글은 로컬 테스트 서버의 고정 응답입니다. 실사용에는 모델 연결이 필요합니다. [원문 카드와 첫 질문](screens/04-advisor-question.png)
