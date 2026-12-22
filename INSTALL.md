# MarkText for GitHub 설치 및 업데이트

[README의 요청문](README.md#ai로-설치하기)을 설치할 컴퓨터에서 실행되는 AI에 전달하세요. 처음 설치할 때와 업데이트할 때 모두 아래 절차를 따릅니다.

> 이 앱은 MarkText의 비공식 시험판입니다. Windows SmartScreen이나 macOS Gatekeeper가 경고를 표시하면 작업을 멈추고 경고 내용과 파일 출처를 사용자에게 알려 주세요. 보안 설정을 바꾸거나 파일의 차단·격리 표시를 제거하지 마세요. Mac 앱은 Apple 공증을 받지 않았습니다.

## 1. 설치 대상 확인

현재 컴퓨터의 운영체제와 CPU를 확인하고 아래 파일을 선택하세요. 원격 작업 공간에서만 실행 중이라면 사용자 컴퓨터에 설치할 수 없음을 알려 주세요. 표에 없는 환경에서는 설치를 중단하세요.

| 환경              | 배포 파일                       | 새로 설치할 위치                          |
| ----------------- | ------------------------------- | ----------------------------------------- |
| Windows x64       | `MarkText-GitHub-win-x64.zip`   | `%LOCALAPPDATA%\Programs\MarkText-GitHub` |
| Mac Apple Silicon | `MarkText-GitHub-mac-arm64.dmg` | `~/Applications/MarkText for GitHub.app`  |
| Mac Intel         | `MarkText-GitHub-mac-x64.dmg`   | `~/Applications/MarkText for GitHub.app`  |

기존 바로가기와 설치 위치를 확인하세요. 이 포크가 이미 있으면 그 위치에서 업데이트하세요. 원본 MarkText는 그대로 두고, 두 앱을 구분하기 어렵거나 대상 폴더에 다른 파일이 있으면 교체 전에 사용자에게 확인하세요.

## 2. 릴리스 선택과 파일 검증

1. [이 포크의 릴리스 목록](https://github.com/lee-seungjae/marktext/releases)에서 사용자가 지정한 태그를 찾으세요. 지정이 없으면 `v0.24.0-github.6`처럼 `v숫자.숫자.숫자-github.숫자` 형식인 태그 중 해당 운영체제와 CPU용 배포 파일이 있는 가장 최근 릴리스를 선택하세요. [GitHub API](https://api.github.com/repos/lee-seungjae/marktext/releases)를 쓸 때는 초안은 제외하고 시험판은 포함하세요. `/releases/latest`는 시험판을 건너뜁니다.
2. 앱의 **정보** 창이나 `--version` 출력에서 `-github.숫자`까지 포함한 태그를 확인하세요. 이미 같은 버전이면 재설치 없이 결과를 알려 주세요. `github.6`까지는 원본 버전 번호만 표시되고 **업데이트 확인** 메뉴가 원본 MarkText를 가리킬 수 있습니다. 이 경우 위의 포크 릴리스 목록을 사용하세요.
3. 선택한 릴리스에서 표의 배포 파일과 `SHA256SUMS.txt`를 새 임시 폴더에 받으세요.
4. Windows에서는 PowerShell의 `Get-FileHash -Algorithm SHA256`, macOS에서는 `shasum -a 256`으로 배포 파일의 해시를 계산하세요. `SHA256SUMS.txt`에서 파일명이 정확히 일치하는 항목의 해시와 비교하세요. 파일이나 체크섬이 없거나 값이 다르면 열거나 설치하지 말고 중단하세요.

## 3. 기존 설정 보존

MarkText가 실행 중이면 사용자에게 열린 문서를 저장하고 앱을 종료해 달라고 요청하세요. 앱이 정상 종료된 뒤에만 교체하세요.

- 원본과 이 포크가 기본 설정 폴더를 공유할 수 있습니다. Windows의 `%APPDATA%\marktext`와 macOS의 `~/Library/Application Support/marktext`는 그대로 두세요.
- Windows에서 `marktext.exe` 옆에 `marktext-user-data` 폴더가 있으면 포터블 설정을 사용 중입니다. 기존 바로가기에 `--user-data-dir`이 있으면 지정된 경로를 유지하세요.
- 교체할 앱과 바로가기는 별도로 백업하세요. 설치가 실패하면 기존 앱과 바로가기를 복원하세요.

## 4. 설치

### Windows

1. 검증한 ZIP 전체를 새 폴더에 풀고 `marktext.exe`와 `resources\app.asar`가 있는지 확인하세요. 기존 `marktext-user-data` 폴더가 있으면 새 실행 파일 옆에 폴더 전체를 복사하세요.
2. 준비한 폴더를 설치 위치에 놓으세요. 새로 설치했다면 실행 파일은 `%LOCALAPPDATA%\Programs\MarkText-GitHub\marktext.exe`입니다.
3. 현재 사용자의 바탕 화면과 시작 메뉴에 `MarkText for GitHub` 바로가기를 만들거나 갱신하세요. 기존 바로가기의 사용자 설정 경로를 보존하고 원본 앱의 바로가기는 변경하지 마세요.

### macOS

1. 검증한 DMG를 읽기 전용으로 마운트하고 그 안의 `MarkText.app`을 찾으세요.
2. 새로 설치할 때는 필요하면 `~/Applications`를 만들고 앱 번들 전체를 `~/Applications/MarkText for GitHub.app`으로 복사하세요. 업데이트할 때는 확인한 기존 위치를 사용하세요.
3. 복사가 끝나면 디스크 이미지를 추출하세요.

## 5. 결과 확인

설치한 위치에서 앱을 열고 편집 창이 나타나는지 확인하세요. 사용자에게 릴리스 태그, SHA-256 일치 여부, 설치 위치, 실행 결과와 백업 위치를 알려 주세요. 첫 실행을 확인하지 못했다면 그 이유를 함께 알려 주세요.
