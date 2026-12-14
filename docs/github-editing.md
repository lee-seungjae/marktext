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

데스크톱의 일반 문단은 다음과 같이 동작한다.

| 동작 | 편집 결과 | Markdown 저장 결과 |
| --- | --- | --- |
| 문단 중간에서 Enter | 문단을 둘로 분리 | 빈 줄 하나 |
| 문단 끝에서 Enter | 다음 문단을 입력할 자리 생성 | 내용을 입력할 때까지 원문 유지 |
| 빈 문단에서 Enter | 현재 위치 유지 | 변경 없음 |
| 빈 문단에서 Backspace | 빈 문단 제거 | 다른 문단의 원문 유지 |
| Shift+Enter | 문단 안에서 한 줄 내림 | 공백 두 칸과 개행 |
| 윗줄 끝에서 Backspace | 윗줄 마지막 글자 삭제 | 명시적 개행 유지 |
| 윗줄 끝에서 Delete 또는 아랫줄 처음에서 Backspace | 두 줄 연결 | 개행과 표시용 공백 제거 |

문서 최상위의 일반 문단에서 A를 입력하고 Enter를 한 번, 두 번, 열 번 누른 뒤 B를 입력한 결과는 모두 `A\n\nB`이다. 비어 있는 문단에서는 Enter를 반복해도 실행 취소 기록이 추가되지 않는다. 두 문단 사이에 이미 빈 문단이 있으면 앞 문단 끝이나 뒤 문단 시작에서 Enter로 그 자리를 다시 선택할 수 있다. 원래 파일에 있던 여러 빈 줄은 수정하지 않은 부분에서 유지된다. 목록과 인용문의 Enter 동작은 기존과 같다.

예를 들어 Hello 뒤에 Shift+Enter를 누르고 World를 입력한다. 위쪽 화살표, End, Backspace를 차례로 누르면 첫 줄이 Hell로 바뀌고 둘째 줄은 World로 남는다. Ctrl+S로 저장하면 파일 내용은 `Hell  \nWorld`가 된다. 여기서 `\n`은 실제 개행을 뜻한다.

기존 문단에서 단순 줄바꿈은 공백 하나로 표시한다. 공백 두 칸 이상 또는 역슬래시가 붙은 개행은 화면에서 줄을 바꾼다. 문단을 수정하기 전에는 원래 표기가 유지된다. 소스 모드에서는 Markdown 문법을 직접 편집한다. 여기서 공백 두 칸 중 하나를 지우면 WYSIWYG로 돌아올 때 단순 줄바꿈으로 해석되어 두 줄이 공백 하나로 이어진다. 기존 softNewlineAsSpace 설정은 일반 문단의 명시적 개행에 영향을 주지 않는다.

WYSIWYG에서 Win+Shift+S로 캡처한 뒤 Ctrl+V를 누른다. 처음 저장하는 문서는 문서 저장 위치를 선택한다. 캡처는 문서 옆 `assets`에 즉시 저장되며 본문에는 `![](assets/<UUID>.png)`가 들어간다. 동료에게 공유할 때 문서와 새 PNG를 모두 커밋한다. 이미지 삽입을 취소하거나 되돌린 뒤 이미 저장된 PNG는 자동 삭제하지 않는다. 클립보드 비트맵은 업로드 설정과 관계없이 로컬에 저장한다. 드래그 및 기존 이미지 링크 복사는 기존 경로를 사용한다.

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

이번 휴대용 ZIP은 Linux에서 교차 패키징했다. 로캘을 압축하고 electron-vite로 main, preload, renderer를 빌드했다. 공식 [MarkText 0.24.0 Windows x64 ZIP](https://github.com/marktext/marktext/releases/tag/v0.24.0)의 app.asar에서 런타임 의존성을 추출해 사용했다. 이 버전의 desktop dependencies 명세는 기준 커밋과 같으며, ced 2.0.0, keytar 7.9.0, native-keymap 3.3.9 및 Windows ripgrep이 포함된다. 현재 빌드 출력과 정적 파일, 버전 및 라이선스를 넣고 네이티브 모듈은 ASAR 밖에 풀어 패키징했다. [Electron 45.0.0 Windows x64](https://github.com/electron/electron/releases/tag/v45.0.0) 런타임을 사용했고 기존 설정대로 Node 검사 인자 퓨즈를 껐다. ZIP은 미서명이며 Windows용 아이콘과 버전 리소스를 별도 편집하지 않았다. 공식 자동 업데이트를 사용하면 이 포크의 변경이 사라질 수 있다.

## 변경 범위와 한계

- Muya의 `state/paragraphBreaks.ts`는 인라인 토큰으로 문단의 단순 개행을 공백 하나로, 명시적 개행을 LF 하나로 변환한다. `inline/parser/lexer.ts`는 편집 중인 일반 문단에서만 이 LF를 명시적 개행으로 해석한다. `state/stateToMarkdown.ts`와 `clipboard/copyData.ts`는 저장, 내보내기, 선택 영역 복사 시 공백 두 칸을 붙인다. 인라인 코드와 여러 줄 링크 참조 정의는 변환에서 제외한다. 렌더러, CSS, 목록의 Enter 처리와 Undo 기록은 기존 구현을 사용한다. 한글 조합 중인 Enter는 IME에 맡긴다.
- `block/content/paragraphContent/index.ts`는 최상위의 빈 문단에서 일반 Enter를 무시한다. 문자 수가 0인 최상위 문단만 저장과 원문 비교에서 제외한다. 공백이나 탭을 직접 입력한 경우는 별도로 지우지 않는다. 탭을 바꾸는 동안에는 빈 문단의 위치를 탭별 Undo 기록과 함께 메모리에 유지한다. 파일을 다시 열거나 소스 모드에서 돌아오면 Markdown에 기록된 문단만 남는다.
- `selection/offsetCursor.ts`는 모드 전환 시 선택 영역이 속한 블록만 기존 `fast-diff`로 비교해 편집 화면과 원문 사이의 위치를 맞춘다. 소스에서 개행 표시 공백 사이에 있던 커서는 편집 화면의 윗줄 끝에 놓인다.
- `muya.ts`와 `state/sourceBlocks.ts`가 로드 시점의 최상위 블록과 구분 공백을 메모리에 보관한다. 저장용 `getMarkdown(true)`는 같은 위치 또는 공통 접미부의 동일한 블록을 원문으로 복원한다. 목록과 인용문은 컨테이너 하나가 보존 단위다. 최상위 토큰과 상태를 대응시킬 수 없으면 변경 후 기존 직렬화기로 돌아간다. 복잡한 블록 이동, 컨테이너 내부 편집, 경계 변경에서는 추가 diff가 생길 수 있다. 큰 문서는 로드 시 추가 토큰화와 스냅샷 메모리가 필요하다.
- `packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue`는 저장용 문자열과 이미지 콜백을 연결한다. `muya/src/clipboard`는 실제 경로가 결정된 뒤 삽입한다. 데스크톱 preload, IPC 타입, main/ipc/fs 및 main/filesystem/clipboardAsset은 PNG 변환과 배타 생성을 담당한다. 심볼릭 링크로 연결한 assets 폴더는 거부한다.
- 기존 저장 옵션이 인코딩과 개행을 결정한다. 기본 설정에서 UTF-8 BOM과 LF 또는 CRLF를 유지한다. 혼합 줄 끝이나 사용자가 강제로 바꾼 저장 옵션은 바이트 동일성을 보장하지 않는다. GitHub 전용 HTML 정제 및 모든 확장 문법의 화면 일치까지 보장하지 않는다.

## 검증 결과

- Node.js 24.22.3과 pnpm 10.33.4에서 타입 검사, 프로덕션 빌드, Muya 순환 참조 검사에 통과했다. 루트 및 수정한 Muya 파일의 lint에 오류가 없고 기존 경고가 남아 있다.
- CommonMark 및 GFM 명세 테스트 1,347개와 `githubEditing.spec.ts`의 55개가 통과했다. 배지 링크의 GFM HTML, 개행 양옆의 커서 위치, 한글 조합 이벤트, 붙여넣기, 선택 영역 복사, Undo와 Redo, 원문 보존 및 저장 후 재로드를 포함한다.
- 아래 표는 전체 단위 테스트에 파일별 재실행 결과를 반영한 집계다. Muya 전체 실행 중 실패한 파일 3개를 최종 코드에서 하나씩 재실행했다. 문서 맨 앞의 빈 문단 삭제를 수정한 뒤 편집 테스트 55개가 통과했고, 병렬 실행에서 시간 제한을 넘겼던 대용량 문서 검색 테스트를 포함해 검색 테스트 16개가 통과했다. 실패한 세 테스트는 수정 전 정식 릴리스 d6c5db0에서도 동일한 조건으로 재현했다. 데스크톱의 `pandoc-discovery` 두 건은 `/usr/bin`에 Pandoc이 없는 상황을 가정한다. Muya의 `fancyLists` 한 건은 설치된 Pandoc 3.1.11.1이 중첩 로마 숫자 목록을 다르게 해석해서 실패했다.

| 단위 테스트 | 통과 | 실패 |
| --- | ---: | ---: |
| 데스크톱 | 1,764 | 2 |
| Muya | 5,112 | 1 |

Linux Xvfb에서 Electron 45와 Playwright로 `packages/desktop/test/e2e/github-editing.spec.ts` 다섯 건을 통과했다. Enter를 1회, 2회, 10회 누른 뒤 다음 문단을 입력해 저장한 파일을 다시 열었다. 탭 전환 후 빈 문단 복원, 실행 취소와 다시 실행, 변경 표시, 맨 앞 빈 문단 삭제를 검증했다. Electron 창에 Ctrl+S 키 입력을 전달하고 디스크의 실제 파일을 비교했다. Shift+Enter 이후 윗줄 끝의 Backspace와 Delete, 다음 줄 시작의 Backspace, 소스 모드에서 표시 공백을 지운 경우, CRLF와 변경하지 않은 문단의 원문 보존을 검증했다. 클립보드에 PNG를 넣고 Ctrl+V를 눌러 상대경로, 즉시 표시, 문서 저장 취소 및 재시도, 한글 경로에서 파일을 다시 열었을 때의 이미지 표시도 확인했다. 저장 대화상자 응답은 테스트가 지정했다.

Windows x64 패키지의 실행 파일 형식, 앱 코드와 빌드 산출물의 동일성, 네이티브 모듈과 ZIP 무결성을 검사했다. 실제 Windows GUI에서의 Ctrl+S, Microsoft 한글 IME, Win+Shift+S 캡처, 탐색기 연결, 서로 다른 저장소 동시 편집은 검증하지 못했다. 설치 프로그램과 서명은 이번 배포에 포함되지 않는다.
