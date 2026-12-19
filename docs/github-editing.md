# GitHub 문서 편집용 Windows 빌드

## 사전 조사와 계획

이 브랜치는 [MarkText v0.24.0](https://github.com/marktext/marktext/releases/tag/v0.24.0) 정식 릴리스(2026-12-01, `d6c5db0`)를 기반으로 한다. 의존성은 해당 릴리스의 잠금 파일을 따르며 Muya는 marked 18.2.0을 사용한다. [이슈 4792](https://github.com/marktext/marktext/issues/4792)의 배지 예제에서 HTML 출력은 이미 올바르다. 기존 softNewlineAsSpace 옵션은 표시를 바꾸지만 원문과 모델에 개행이 남는다.

1. Muya의 marked 블록 파서와 MarkdownToState가 만드는 paragraph 및 리스트 안 text에 기존 인라인 토큰의 범위를 적용한다. def는 별도 분기다. 클립보드의 일반 텍스트와 Markdown은 같은 파서를 쓰고 HTML은 Turndown을 먼저 거친다. ParagraphContent의 Enter와 Shift+Enter 및 기존 컨테이너 처리를 활용한다. 공백 두 칸은 문단을 Markdown으로 내보낼 때 붙인다.
2. editor.vue는 JSONState의 변경 시 StateToMarkdown 결과를 탭에 보내며 CodeMirror 및 외부 변경은 replaceContent 또는 setContent를 사용한다. 원본 보존은 OT 문서 밖에 두고 변경된 블록만 다시 직렬화한다. 파일 인코딩, BOM 및 줄 끝 처리는 main/filesystem/markdown.ts와 탭의 기존 저장 정책을 활용한다.
3. 기존 imageAction은 전역 폴더나 업로드를 선택할 수 있고 moveImageToFolder는 해시 경로에 덮어쓴다. 클립보드 비트맵은 문서 저장 완료를 기다린 뒤 전용 IPC로 배타 생성한다. 비동기 처리 중에도 데이터 URI가 본문에 들어가지 않게 한다.
4. Electron의 파일 인자, 탭, electron-builder의 md 연결과 Windows x64 패키징을 재사용한다. Vitest로 파싱, 편집, 저장과 이미지 경로를 검증한다.

## 실행과 사용

Windows x64에서 ZIP 전체를 새 폴더에 압축 해제한다. 다른 MarkText가 실행 중이면 먼저 종료한다. 탐색기에서 Markdown 문서를 우클릭한 뒤 **연결 프로그램 → 다른 앱 선택**에서 압축을 푼 폴더의 `marktext.exe`를 지정한다. ZIP은 파일 연결을 자동 등록하지 않는다. PowerShell에서는 다음처럼 실행한다.

```powershell
.\marktext.exe 'D:\Project\Docs\Design.md'
.\marktext.exe 'D:\다른 저장소\문서\요약.md'
```

이 빌드에서는 GitHub와 강조 범위를 맞추기 위해 **환경설정 → 마크다운 → 호환성 → CJK 강조 구문 호환**을 기본으로 끈다. 기존에 저장된 설정은 유지한다. 예를 들어 `**[확인]**을`에서 괄호 안의 글자를 굵게 표시하려면 `[**확인**]을`로 작성한다. 이 설정을 바꿔도 원문은 그대로 유지된다.

### GitHub 호환 서식

**환경설정 → 모양 → 편집기 콘텐츠 최대 너비**의 기본값은 `1035px`이다. 기존에 저장한 너비는 빈 값도 그대로 유지한다. 화면에서 자동으로 줄이 접히는 위치만 달라지며 파일에 개행을 추가하지 않는다.

기존에 저장된 사용자 설정이 새 기본값보다 우선한다. 이전 버전에서 업그레이드할 때는 **환경설정 → 마크다운 → 확장**에서 **GitHub 알림 사용**, **각주**, **GitHub TeX 수식**, **$ 및 $$ TeX 수식**이 켜져 있는지 확인한다. 설정을 바꿔도 문서에 별도 설정 파일을 만들지 않는다.

| 기능 | 편집과 저장 |
| --- | --- |
| 밑줄 | Ctrl+U로 선택 영역에 `<ins>본문</ins>`을 적용하거나 해제한다. HTML에서 붙여넣은 `<u>`와 `<ins>`도 `<ins>`로 넣는다. 기존 Markdown의 `<u>`는 자동 변환하지 않는다. |
| 색상 | 글자색과 배경색 선택기를 숨긴다. 기존 색상 태그는 원문에 남아도 GitHub에서 색상이 사라질 수 있다. |
| 알림 | 인용문 첫 줄에 `> [!NOTE]`를 쓰고 다음 줄에 `> 내용`을 쓴다. TIP, IMPORTANT, WARNING, CAUTION도 지원한다. |
| 각주 | 본문에 `[^1]`, 별도 문단에 `[^1]: 설명`을 쓴다. |
| 수식 | 달러 기호로 감싼 수식과 GitHub의 인라인 수식, `math` 코드 블록을 읽는다. 편집기는 KaTeX, GitHub는 MathJax를 사용하므로 일부 명령은 차이가 날 수 있다. |
| 다이어그램 | 삽입 메뉴와 미리보기에는 Mermaid만 제공한다. 순서도와 시퀀스 다이어그램은 `mermaid` 코드 블록 안에서 각각 `flowchart`와 `sequenceDiagram`으로 시작한다. |

기존 `plantuml`, `vega-lite`, `flowchart`, `sequence` 코드 블록은 편집기와 HTML·PDF 내보내기에서 코드로 표시한다. 예전에 지정한 PlantUML 서버가 있어도 미리보기와 다이어그램 내보내기에서 소스를 전송하지 않는다. 문서에 직접 포함된 외부 이미지 링크 등 다른 네트워크 기능은 기존대로 동작한다.

Pandoc 위·아래 첨자, 백슬래시 수식, 알파벳·로마 숫자 목록, `==형광펜==`, GitLab 인라인 diff와 여러 줄 인용 확장은 기본으로 꺼져 있다. 필요하면 기존 설정에서 바꿀 수 있다.

### 문단과 줄바꿈

| 동작 | 편집 결과 | Markdown 저장 결과 |
| --- | --- | --- |
| A와 B 사이에서 Enter 1회 | 두 문단 | `A\n\nB` |
| 같은 위치에서 Enter 2회 | 빈 문단 1개 추가 | `A\n\n&nbsp;\n\nB` |
| 같은 위치에서 Enter 3회 | 빈 문단 2개 추가 | `A\n\n&nbsp;\n\n&nbsp;\n\nB` |
| A와 B 사이에서 Shift+Enter 1회 | 한 문단 안에서 한 줄 내림 | `A  \nB` |
| 같은 위치에서 Shift+Enter 2회 | 순정 MarkText와 같이 두 문단으로 분리 | `A\n\nB` |
| 한 문단의 세 줄 중 가운데 글자만 삭제 | 같은 문단 안의 빈 줄 | `A  \n&nbsp;  \nB` |
| 윗줄 끝에서 Backspace | 윗줄 마지막 글자 삭제 | 명시적 개행 유지 |
| 윗줄 끝에서 Delete 또는 아랫줄 처음에서 Backspace | 두 줄 연결 | 개행과 표시용 공백 제거 |

표에서 `\n`은 개행을 뜻한다. 실제 파일에는 원래 문서의 줄 끝 정책에 따라 LF나 CRLF를 쓴다. 일반 문단의 명시적 개행 앞에는 공백 두 칸을 쓴다. 문단 사이의 보통 빈 줄에는 공백도, 엔티티도 넣지 않는다. 문서 중간에 추가한 빈 문단마다 한 줄에 `&nbsp;`만 기록한다. 파일을 다시 열면 그 자리에 바로 글자를 입력할 수 있다. 텍스트를 입력하면 해당 표기는 사라진다.

문서 맨 끝에서 Enter나 Shift+Enter를 누른 직후의 마지막 입력 자리는 탭에 유지한다. 아직 입력할 내용이 없으면 그 자리 하나 때문에 파일에 공백이나 `&nbsp;`를 추가하지 않는다. 예를 들어 A 뒤에서 Enter 두 번을 누르고 저장하면 `A\n\n&nbsp;`가 된다. B를 이어 쓰면 `A\n\n&nbsp;\n\nB`가 된다. 닫았다 다시 열면 파일에 기록된 내용만 남는다. 탭을 바꾸거나 소스 모드에서 원문을 보기만 해도 편집 중인 마지막 위치를 유지한다. 소스에서 내용을 변경하거나 커서를 옮기면 소스 모드의 편집 결과와 위치를 사용한다.

기존 문단에서 단순 줄바꿈은 공백 하나로 표시한다. 공백 두 칸 이상 또는 역슬래시가 붙은 개행은 화면에서 줄을 바꾼다. 문단을 수정하기 전에는 원래 표기가 유지된다. 소스 모드에서는 Markdown 문법을 직접 편집한다. 여기서 공백 두 칸 중 하나를 지우면 WYSIWYG로 돌아올 때 단순 줄바꿈으로 해석되어 두 줄이 공백 하나로 이어진다. 기존 softNewlineAsSpace 설정은 일반 문단의 명시적 개행에 영향을 주지 않는다.

WYSIWYG에서 Win+Shift+S로 캡처한 뒤 Ctrl+V를 누른다. 처음 저장하는 문서는 문서 저장 위치를 선택한다. 예를 들어 `Design.md`에 붙여넣은 캡처는 문서 옆 `Design.assets`에 즉시 저장되며 본문에는 `![](Design.assets/<UUID>.png)`가 들어간다. 마지막 확장자만 제외하므로 `Design.v2.md`는 `Design.v2.assets`를 사용한다. 동료에게 공유할 때 문서와 새 PNG를 모두 커밋한다. 이미지 삽입을 취소하거나 되돌린 뒤 이미 저장된 PNG는 자동 삭제하지 않는다. 로컬 파일 삽입과 드래그에도 같은 폴더를 사용한다. 기존 전역 경로와 업로드 설정은 무시한다. 기존 문서의 링크나 이미지 파일은 자동으로 이동하지 않는다.

## 개발과 Windows 네이티브 빌드

Node.js 24, pnpm 10.33.4, Python 3 및 Visual Studio 2022 Build Tools의 C++ 데스크톱 개발 도구와 Windows SDK가 필요하다. 루트에서 다음 명령을 실행한다.

```powershell
pnpm install --frozen-lockfile
pnpm run dev
```

개발 창을 종료한 뒤 아래 명령으로 테스트 및 패키징한다. 마지막 단계는 기존 electron-builder 설정으로 루트 `dist`에 NSIS 설치 파일과 ZIP을 생성한다.

```powershell
pnpm typecheck
pnpm lint
pnpm --filter @muyajs/core test
pnpm --filter @muyajs/core test:spec
pnpm test
pnpm run build:unpack
pnpm --filter marktext exec playwright test github-editing
pnpm run build:win:x64
```

이번 휴대용 ZIP은 Linux에서 교차 패키징했다. 로캘과 main, preload, renderer를 `pnpm run build:unpack`으로 빌드했다. 앞서 Windows에서 빌드한 [이 포크의 v0.24.0-github.1 ZIP](https://github.com/lee-seungjae/marktext/releases/tag/v0.24.0-github.1)의 SHA-256을 검증한 뒤 같은 버전의 Electron 45 x64 런타임, 리소스, 라이선스와 Windows용 네이티브 모듈을 재사용했다. 새 앱 코드와 Muya 소스를 ASAR로 패키징하고 실행 파일의 ASAR 무결성 값을 갱신했다. 기존 공식 업데이트를 적용하면 이 포크의 변경이 사라질 수 있다.

## 포크 릴리스 버전과 업데이트 확인

배포 파일을 빌드하기 전에 `packages/desktop/package.json`의 `githubRevision`을 배포할 태그의 마지막 숫자와 맞춘다. 예를 들어 `version`이 `0.24.0`이고 `githubRevision`이 `7`이면 **정보** 창과 `--version`에 `v0.24.0-github.7`이 표시된다. 패키징에 쓰는 원본 버전과 파일명은 그대로 유지한다. 릴리스를 게시하기 전에 실제 앱에 표시되는 태그를 확인한다.

패키징한 앱은 첫 창에 포커스가 오면 `lee-seungjae/marktext`의 공개 릴리스를 조회한다. 시험판을 포함하며, 현재 플랫폼용 파일이 올라온 태그만 대상으로 원본 버전과 포크 번호를 숫자로 비교한다. 개발 모드에서는 시작 시 조회하지 않는다.

## 변경 범위와 한계

- Muya의 `state/paragraphBreaks.ts`는 인라인 토큰으로 문단의 단순 개행을 공백 하나로, 명시적 개행을 LF 하나로 변환한다. `inline/parser/lexer.ts`는 편집 중인 일반 문단에서만 이 LF를 명시적 개행으로 해석한다. `state/stateToMarkdown.ts`와 `clipboard/copyData.ts`는 저장, 내보내기, 선택 영역 복사 시 공백 두 칸을 붙인다. 인라인 코드와 여러 줄 링크 참조 정의는 변환에서 제외한다. 렌더러, CSS와 Undo 기록은 기존 구현을 사용한다.
- 일반 문단의 Enter와 Shift+Enter는 순정 v0.24.0의 동작을 유지한다. Enter 횟수를 따로 세거나 키 입력 시 엔티티를 삽입하지 않는다. 기존 엔진이 만든 문단과 줄을 Markdown으로 변환할 때 표기를 결정한다. 순정 동작에 따라 역슬래시 바로 뒤에서 Shift+Enter를 두 번 누르면 기존 개행 표기로 간주한 역슬래시가 제거될 수 있다.
- 파일에서 최상위 일반 문단 전체가 `&nbsp;`인 경우와 명시적 개행으로 구분된 한 줄 전체가 `&nbsp;`인 경우 빈칸으로 인식한다. 기존에 같은 표기를 직접 입력한 경우도 구별하지 않는다. 본문 속 `A&nbsp;B`, 코드, 표, HTML 블록 또는 빈 목록 항목을 일괄 치환하지 않는다. GitHub와 글꼴 및 문단 간격에 따른 높이 차이가 있을 수 있다.
- `editor.vue`와 `sourceCode.vue`는 문서 끝 입력 위치를 탭별로 유지한다. 편집기가 저장용 문자열을 만들 때 원본과 현재 모델을 비교하며 디스크에 쓰기 전에도 같은 문자열을 이용해 변경 표시를 갱신한다.
- `selection/offsetCursor.ts`는 모드 전환 시 선택 영역이 속한 블록만 기존 `fast-diff`로 비교해 편집 화면과 원문 사이의 위치를 맞춘다. 소스에서 개행 표시 공백 사이에 있던 커서는 편집 화면의 윗줄 끝에 놓인다.
- `muya.ts`와 `state/sourceBlocks.ts`가 로드 시점의 최상위 블록과 구분 공백을 메모리에 보관한다. 저장용 `getMarkdown(true)`는 같은 위치 또는 공통 접미부의 동일한 블록을 원문으로 복원한다. 목록과 인용문은 컨테이너 하나가 보존 단위다. 최상위 토큰과 상태를 대응시킬 수 없으면 변경 후 기존 직렬화기로 돌아간다. 복잡한 블록 이동, 컨테이너 내부 편집, 경계 변경에서는 추가 diff가 생길 수 있다. 큰 문서는 로드 시 추가 토큰화와 스냅샷 메모리가 필요하다.
- `packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue`는 저장용 문자열과 이미지 콜백을 연결한다. `muya/src/clipboard`는 실제 경로가 결정된 뒤 삽입한다. 데스크톱 preload, IPC 타입, main/ipc/fs 및 main/filesystem/clipboardAsset은 PNG 변환과 배타 생성을 담당한다. 심볼릭 링크로 연결한 assets 폴더는 거부한다.
- 기존 저장 옵션이 인코딩과 개행을 결정한다. 기본 설정에서 UTF-8 BOM과 LF 또는 CRLF를 유지한다. 혼합 줄 끝이나 사용자가 강제로 바꾼 저장 옵션은 바이트 동일성을 보장하지 않는다. GitHub 전용 HTML 정제 및 모든 확장 문법의 화면 일치까지 보장하지 않는다.

## 검증 결과

### GitHub 호환 서식

- 선택한 데스크톱 테스트 317개와 Muya 서식·파싱·클립보드·다이어그램 테스트 320개, CommonMark·GFM 등 문법 테스트 1,347개를 통과했다. 타입 검사와 순환 참조 검사는 통과했다. 린트 오류는 없고 프로젝트 경고 135개와 Muya 변경 파일의 기존 경고 4개가 남아 있다.
- Linux Electron 시나리오 90개를 통과했다. HTML 붙여넣기 변경까지 반영한 최종 패키지의 앱 코드로 Ctrl+U와 Ctrl+V, 알림과 각주, 수식, 다이어그램, HTML·PDF 내보내기 관련 8개를 추가 확인했다. 이 중 7개는 앞선 시나리오를 다시 실행한 것이다. 한글 예제 문서의 표시와 소스 모드 왕복도 별도로 확인했다.
- Windows용 휴대용 ZIP의 프로그램과 네이티브 모듈이 x64 형식인지 확인했다. 새 빌드의 911개 파일, 기본 설정과 ASAR 무결성 값을 검사하고 ZIP 검사와 SHA-256 대조를 마쳤다. 이 버전은 Linux에서 교차 패키징했으며 서명하지 않았다. 실제 Windows 실행, Microsoft 한글 IME와 Win+Shift+S, GitHub 웹 화면은 확인하지 않았다.
- Linux에서 Electron과 로컬 HTTP 서버로 확인했다. 기존에 서버를 지정한 프로필로 PlantUML 코드가 포함된 문서를 열고 HTML과 PDF로 내보냈다. 원격 이미지 테스트에 사용한 일반 이미지 요청을 제외하면 테스트 서버가 받은 요청은 0건이었다. 직접 요청한 PlantUML 이미지도 앱에서 거절했다.

### 이전 줄바꿈과 CJK 변경 검증

- CJK 강조 기본값 변경 후 설정·편집기 테스트 137개를 실행해 모두 통과했다. Linux Electron에서도 새 프로필과 기존에 호환 옵션을 켠 프로필로 한글 강조 예문을 각각 열어 굵게 표시되는 범위와 저장 후 원문을 확인했다. 아래 전체 테스트 결과는 앞서 줄바꿈 변경을 검증했을 때의 기록이다.
- 줄바꿈 변경 당시 순정 v0.24.0과 `packages/muya/src/block/` 전체가 일치했다. 이후 밑줄 처리와 다이어그램 인식을 변경했다. `githubEditing.spec.ts`에서 순정 및 GitHub 설정의 문단 상태와 실행 취소 기록을 비교했다. 혼합 개행, 한글 조합 시작과 종료 사이의 Enter 이벤트, 원문 보존, 코드와 컨테이너, 붙여넣기 및 다시 열기를 포함한다.
- Linux Xvfb에서 Playwright가 Electron 창에 실제 단축키를 보냈다. Ctrl+S 이후 디스크 바이트, CRLF와 단순 개행 원문 보존, Enter 1·2·3·10회, Shift+Enter, 저장 후 재실행 및 빈 문단 입력을 확인했다. 탭 전환, 소스 모드 복귀, Undo와 Redo, 가운데 줄 삭제 후 다시 쓰기, 한글 경로에서 PNG 붙여넣기와 다시 열기도 검증했다. 저장 대화상자 응답은 테스트가 지정했다.
- 추가 비교 실험에서 한글 두 글자 `가|나` 사이에 Enter와 Shift+Enter를 1~5회 조합한 62가지 경우를 확인했다. 모두 순정 v0.24.0과 편집 결과가 같았고 저장 후 재로드한 문서 상태도 일치했다. micromark의 GFM 확장으로 렌더링한 문단 수와 명시적 개행 수도 일치했다. GitHub 웹 화면의 픽셀 높이는 비교하지 않았다.
- GitHub 편집 회귀 테스트 76개, CommonMark·GFM 등 문법 테스트 1,347개, 선택한 Electron 시나리오 22개가 통과했다. 타입 검사와 린트에서 오류가 없었다. 프로젝트 린트에는 경고 135건이 남아 있다.
- 전체 단위 테스트에서 Muya 5,134개 중 5,132개, 데스크톱 1,766개 중 1,764개가 처음 실행에 통과했다. 시간 제한을 넘긴 대용량 검색 테스트는 별도 재실행에서 통과했다. 남은 Pandoc 관련 실패 3건은 같은 환경의 순정 v0.24.0에서도 재현했다. 이 환경에는 Pandoc 3.1.11.1이 설치돼 있어 미설치 상태를 가정하는 테스트 두 건과 중첩 목록 해석 테스트 한 건에서 예상 결과와 달랐다.
- Windows x64 실행 파일과 네이티브 모듈 형식, ASAR 무결성 값, 빌드 결과물 911개와 패키지 내용의 일치 여부, ZIP 무결성을 검사했다. 이번 빌드는 Windows에서 직접 실행하지 않았다. Microsoft 한글 IME, Win+Shift+S 캡처와 탐색기 연결은 실기 확인이 필요하다. 설치 프로그램과 서명은 포함하지 않았다.
