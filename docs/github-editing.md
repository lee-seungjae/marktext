# GitHub 문서 편집용 Windows 빌드

## 사전 조사와 계획

이 브랜치는 [MarkText v0.24.0](https://github.com/marktext/marktext/releases/tag/v0.24.0) 정식 릴리스(2026-12-01, `d6c5db0`)를 기반으로 한다. 의존성은 해당 릴리스의 잠금 파일을 따르며 Muya는 marked 18.2.0을 사용한다. [이슈 4792](https://github.com/marktext/marktext/issues/4792)의 배지 예제에서 HTML 출력은 이미 올바르다. 기존 softNewlineAsSpace 옵션은 표시를 바꾸지만 원문과 모델에 개행이 남는다.

1. Muya의 marked 블록 파서와 MarkdownToState가 만드는 paragraph 및 리스트 안 text에 기존 인라인 토큰의 범위를 적용한다. def는 별도 분기다. 클립보드의 일반 텍스트와 Markdown은 같은 파서를 쓰고 HTML은 Turndown을 먼저 거친다. ParagraphContent의 일반 Enter와 컨테이너 처리를 유지하고 Shift+Enter만 조정한다.
2. editor.vue는 JSONState의 변경 시 StateToMarkdown 결과를 탭에 보내며 CodeMirror 및 외부 변경은 replaceContent 또는 setContent를 사용한다. 원본 보존은 OT 문서 밖에 두고 변경된 블록만 다시 직렬화한다. 파일 인코딩, BOM 및 줄 끝 처리는 main/filesystem/markdown.ts와 탭의 기존 저장 정책을 활용한다.
3. 기존 imageAction은 전역 폴더나 업로드를 선택할 수 있고 moveImageToFolder는 해시 경로에 덮어쓴다. 클립보드 비트맵은 문서 저장 완료를 기다린 뒤 전용 IPC로 배타 생성한다. 비동기 처리 중에도 데이터 URI가 본문에 들어가지 않게 한다.
4. Electron의 파일 인자, 탭, electron-builder의 md 연결과 Windows x64 패키징을 재사용한다. Vitest로 파싱, 편집, 저장과 이미지 경로를 검증한다.

## 실행과 사용

Windows x64에서 ZIP 전체를 새 폴더에 압축 해제한다. 다른 MarkText가 실행 중이면 먼저 종료한다. 탐색기에서 Markdown 문서를 우클릭한 뒤 **연결 프로그램 → 다른 앱 선택**에서 압축을 푼 폴더의 `marktext.exe`를 지정한다. ZIP은 파일 연결을 자동 등록하지 않는다. PowerShell에서는 다음처럼 실행한다.

```powershell
.\marktext.exe 'D:\Project\Docs\Design.md'
.\marktext.exe 'D:\다른 저장소\문서\요약.md'
```

일반 문단은 Enter로 나누고 Shift+Enter로 줄만 바꾼다. 한 줄 개행으로 감싼 기존 문단은 화면에서 한 줄로 이어진다. 소스 모드에서는 원문을 확인할 수 있다. 이 동작은 데스크톱에서 기본으로 켜져 있다. 기존 softNewlineAsSpace 표시 설정을 꺼도 이미 정규화한 문단은 바뀌지 않는다.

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

- `packages/muya/src/state`의 paragraphBreaks가 인라인 토큰 범위로 개행을 구분한다. MarkdownToState의 paragraph와 text에서만 사용한다. 일반 Enter, 중첩 블록 처리, 렌더러, CSS, Undo 기록은 기존 코드를 이용한다. `block/base`와 `block/content/paragraphContent`에서 조합 중 Enter를 건너뛰고 Shift+Enter의 삽입 문자열과 커서 위치를 조정한다.
- `muya.ts`와 `state/sourceBlocks.ts`가 로드 시점의 최상위 블록과 구분 공백을 메모리에 보관한다. 저장용 `getMarkdown(true)`는 같은 위치 또는 공통 접미부의 동일한 블록을 원문으로 복원한다. 목록과 인용문은 컨테이너 하나가 보존 단위다. 최상위 토큰과 상태를 대응시킬 수 없으면 변경 후 기존 직렬화기로 돌아간다. 복잡한 블록 이동, 컨테이너 내부 편집, 경계 변경에서는 추가 diff가 생길 수 있다. 큰 문서는 로드 시 추가 토큰화와 스냅샷 메모리가 필요하다.
- `packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue`는 저장용 문자열과 이미지 콜백을 연결한다. `muya/src/clipboard`는 실제 경로가 결정된 뒤 삽입한다. 데스크톱 preload, IPC 타입, main/ipc/fs 및 main/filesystem/clipboardAsset은 PNG 변환과 배타 생성을 담당한다. 심볼릭 링크로 연결한 assets 폴더는 거부한다.
- 기존 저장 옵션이 인코딩과 개행을 결정한다. 기본 설정에서 UTF-8 BOM과 LF 또는 CRLF를 유지한다. 혼합 줄 끝이나 사용자가 강제로 바꾼 저장 옵션은 바이트 동일성을 보장하지 않는다. GitHub 전용 HTML 정제 및 모든 확장 문법의 화면 일치까지 보장하지 않는다.

## 검증 결과

- Node 24.22.3과 pnpm 10.33.4로 타입 검사와 프로덕션 빌드를 통과했다. 루트와 수정한 Muya 파일의 lint에 오류가 없고 경고는 남아 있다.
- CommonMark 및 GFM 명세 테스트 1,347개가 통과했다. 안정판 리베이스 후 관련 Muya 단위 테스트 220개와 데스크톱 저장·이미지 테스트 25개가 통과했다. 배지 사례는 marked의 GFM HTML 출력에서 링크 사이 공백을 비교했다.
- 안정판에서는 관련 테스트를 선별해 실행했다. 리베이스 전 개발 브랜치에서 실행한 전체 단위 테스트 중 샌드박스에서 프로세스 실행이나 Electron 설치 문제를 겪은 파일은 준비 후 별도로 재실행했다. 남은 실패는 데스크톱 pandoc-discovery 두 건과 Muya fancyLists 한 건이다. 앞의 두 건은 테스트 경로에 시스템 Pandoc이 설치돼 있고, 뒤의 한 건은 Pandoc 3.1.11.1의 중첩 로마 숫자 목록 해석이 다르다. 수정 전 285d14d에서도 세 건 모두 동일하게 실패했다.
- Linux Xvfb에서 Electron 45 및 Playwright로 `packages/desktop/test/e2e/github-editing.spec.ts` 두 건을 통과했다. 실제 파일 인자, 화면의 문단 텍스트, Shift+Enter, 저장 메뉴 IPC, CRLF, 소스 모드 전환, 클립보드 PNG 붙여넣기, 저장 취소와 재시도, 한글 경로에서 재실행 후 이미지 로딩을 확인했다. 저장 대화상자 응답은 테스트에서 지정했다. Playwright의 Ctrl+S 입력으로는 저장이 확인되지 않아 기존 E2E 방식인 저장 IPC를 사용했다.
- Windows에서는 ZIP을 풀어 탐색기 연결과 Ctrl+S, Win+Shift+S, IME 조합 확정 Enter, 여러 저장소 동시 편집을 직접 확인해야 한다. Linux 검증에는 키보드 조합 이벤트 단위 테스트가 포함된다. Windows GUI, 설치 프로그램과 서명은 검증하지 않았다.
