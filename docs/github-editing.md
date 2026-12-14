# GitHub 문서 편집용 Windows 빌드

## 사전 조사와 계획

기준은 marktext/marktext develop 285d14d (0.25.0-dev)다. [이슈 4792](https://github.com/marktext/marktext/issues/4792)의 배지 예제에서 HTML 출력은 이미 올바르다. 기존 softNewlineAsSpace 옵션은 표시를 바꾸지만 원문과 모델에 개행이 남는다.

1. Muya의 marked 블록 파서와 MarkdownToState가 만드는 paragraph 및 리스트 안 text에 기존 인라인 토큰의 범위를 적용한다. def는 별도 분기다. 클립보드의 일반 텍스트와 Markdown은 같은 파서를 쓰고 HTML은 Turndown을 먼저 거친다. ParagraphContent의 일반 Enter와 컨테이너 처리를 유지하고 Shift+Enter만 조정한다.
2. editor.vue는 JSONState의 변경 시 StateToMarkdown 결과를 탭에 보내며 CodeMirror 및 외부 변경은 replaceContent 또는 setContent를 사용한다. 원본 보존은 OT 문서 밖에 두고 변경된 블록만 다시 직렬화한다. 파일 인코딩, BOM 및 줄 끝 처리는 main/filesystem/markdown.ts와 탭의 기존 저장 정책을 활용한다.
3. 기존 imageAction은 전역 폴더나 업로드를 선택할 수 있고 moveImageToFolder는 해시 경로에 덮어쓴다. 클립보드 비트맵은 문서 저장 완료를 기다린 뒤 전용 IPC로 배타 생성한다. 비동기 처리 중에도 데이터 URI가 본문에 들어가지 않게 한다.
4. Electron의 파일 인자, 탭, electron-builder의 md 연결과 Windows x64 패키징을 재사용한다. Vitest로 파싱, 편집, 저장과 이미지 경로를 검증한다.
