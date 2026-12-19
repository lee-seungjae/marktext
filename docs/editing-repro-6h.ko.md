# 6시간 편집 테스트에서 수정한 문제 재현법

대상은 github-editing의 7f554dc 이후부터 98de680까지다. 각 항목의 링크는 해당 수정과 회귀 테스트로 연결된다. 이전 동작은 링크된 커밋의 바로 전 버전에서, 기대 결과는 98de680에서 확인한다.

Windows 기본 단축키 기준이다. 각 예시를 별도 .md 파일로 열고 기본 편집 화면에서 조작한다. 번호 옆의 점이나 체크박스는 라벨 글자 수에 포함하지 않는다. 저장 관련 사례는 Ctrl+S 후 탭을 닫고 다시 열어 확인한다. 삭제·교체 후에는 Ctrl+Z로 원문 복원도 확인한다. 빈 불릿은 파일에 마커 뒤 공백 한 칸을 넣어도 된다.

아래 절차는 랜덤 입력을 줄인 회귀 테스트를 토대로 작성했다. ‘범위 지정’은 테스트가 선택의 양 끝을 직접 지정한 사례로, 마우스만으로 동일하게 선택된다는 뜻은 아니다. 한글 조합은 Linux Electron의 Chromium 입력 이벤트로 검증했다. Windows 실기 IME 확인은 별도다.

## 1. 코드 언어 칸의 한글 중복 · [8bcc297](https://github.com/Lee-seungjae/marktext/commit/8bcc29743ff6aca725eaa154e2ce50b81f0dccfd)

~~~~markdown
```
body
```
~~~~

코드 본문을 클릭하고 언어 칸에 한글 ‘한’을 조합해 확정한다. Shift+Tab 뒤 x를 입력한다.

**확인** 언어는 한x다. ㅎ하한한처럼 중간 글자가 쌓이거나 포커스가 빠지지 않는다.

## 2. 목록 안 표 복사 오류 · [14b1607](https://github.com/Lee-seungjae/marktext/commit/14b1607a3fa54a0c70e87340b1206a725ae741ad)

~~~~markdown
- label
  | aa | bb |
  | --- | --- |
  | cc | dd |
~~~~

범위 지정. aa 앞에서 label의 첫 글자 뒤까지 역방향으로 선택해 복사한다. 별도로 bb의 두 글자 사이부터 cc 앞까지 복사한다. 인용문 안 표로도 반복한다.

**확인** 복사 예외가 없고 두 번째 복사에는 네 셀이 모두 들어가며 label은 빠진다.

## 3. 코드 선택 후 Enter · [64f4a4d](https://github.com/Lee-seungjae/marktext/commit/64f4a4d4264fcfd5a6b5ed34ac350a0dbf8e9fe9)

~~~~markdown
```js
  aBC
DEf
```
~~~~

B 직전부터 E 직후까지 선택하고 Enter를 누른다.

**확인** 선택한 부분이 사라지고 a와 f가 각각 두 칸 들여쓴 줄에 남는다. 커서는 f 앞이다.

## 4. 구분선에서 Tab 포커스 이탈 · [36664b8](https://github.com/Lee-seungjae/marktext/commit/36664b8b55e266a49faeb57ab0b95a46bc994270)

~~~~markdown
---
~~~~

구분선에 커서를 놓고 Tab과 Shift+Tab을 각각 누른다.

**확인** 편집기 밖으로 포커스가 나가지 않고 구분선도 유지된다.

## 5. 여러 블록을 걸친 한글 교체 · [7191f55](https://github.com/Lee-seungjae/marktext/commit/7191f554d81f1f4b620fc2a0734222dec6565804)

~~~~markdown
```
가나
```

다라
~~~~

범위 지정. 가 뒤부터 다 뒤까지 선택하고 한글 조합을 시작한다. 한 번은 조합을 취소하고, 다시 선택해 ‘한’을 확정한다.

**확인** 취소하면 두 블록이 그대로다. 확정하면 코드에 가한라만 남고 Undo 한 번으로 복원된다.

## 6. 한글 조합 취소 시 원문 삭제 · [ca955f8](https://github.com/Lee-seungjae/marktext/commit/ca955f86bb012ffcae2326750cad1cec6ebc5377)

~~~~markdown
## 제목

```
body
```

| aa | bb |
| --- | --- |
| cc | dd |
~~~~

제목 일부, 코드 일부, 셀 일부를 각각 선택하고 한글 조합을 시작한 뒤 확정 없이 취소한다. 언어 칸에도 글자를 넣어 반복한다.

**확인** 각각 원래 선택한 글자가 남아 있다. 테스트에서는 빈 조합 문자열을 전송해 취소했다.

## 7. 인용문 앞부분이 잘라내기 후 남음 · [9512055](https://github.com/Lee-seungjae/marktext/commit/95120552cc0867cfa3f482f7f211f8f93c46f1c0)

~~~~markdown
A

> B
>
> 1. C
> 2. D

E
~~~~

범위 지정. A 뒤에서 C 앞까지 Ctrl+X로 잘라낸다.

**확인** 첫 문단은 AC다. 인용문에는 D만 첫 항목으로 남고 E는 인용문 밖에 있다.

## 8. 체크박스와 표 시작점에서 입력 소실 · [5f3da69](https://github.com/Lee-seungjae/marktext/commit/5f3da693c726ebca9b63d4041f25a94cbe939c01)

~~~~markdown
- [ ] alpha
- [x] bravo
~~~~

alpha 맨 앞에서 Shift+왼쪽 후 x를 입력한다. 중간에 Home을 한 번 더 누르는 경우와 표 첫 셀에서도 반복한다.

**확인** 입력이 사라지지 않고 alpha 앞에 x가 붙는다.

## 9. 제목에서 중첩 인용문까지 잘라내기 · [d4438a0](https://github.com/Lee-seungjae/marktext/commit/d4438a06577704e1cf461019c3f4680119528968)

~~~~markdown
가나
===

> 다라
>
> > 마바
> >
> > 사아
~~~~

범위 지정. 가 뒤부터 마 뒤까지 잘라낸다. 코드 본문에서 중첩 목록까지 선택하는 변형은 링크의 두 번째 테스트를 참고한다.

**확인** 제목은 가바로 남고 사아는 중첩 인용문으로 남는다. 다라가 다시 나타나지 않는다.

## 10. 체크 목록 붙여넣기 후 자식 위치 · [74aa3cb](https://github.com/Lee-seungjae/marktext/commit/74aa3cb7a8beca5be0acd4ac98d5a3021bcf6185)

~~~~markdown
- [x] A
- [ ] BC
  - child
- [ ] D
~~~~

A 뒤부터 B 뒤까지 선택한 후 마크다운 두 줄 `- [ ] X`와 `- [x] Y`를 붙인다. 역방향 선택으로도 반복한다.

**확인** A, X, YC, D 순서다. child는 YC 아래에 있고 커서는 Y 뒤에 있다.

## 11. 목록 안 인라인 코드가 펜스로 변함 · [7f63234](https://github.com/Lee-seungjae/marktext/commit/7f632341d1808ca2e43336e12058275023500304)

~~~~markdown
- A
      ```
      B
      ```
  3. C
- D
~~~~

D 뒤에 x를 붙이고 저장한 뒤 다시 연다. 백틱 줄 앞 공백 여섯 칸을 유지한다.

**확인** 첫 항목의 3. C와 백틱이 남고 Dx는 별도 항목이다.

## 12. 혼합 목록 내어쓰기 후 선택 위치 · [5e9ea96](https://github.com/Lee-seungjae/marktext/commit/5e9ea96bc44ec9f0fe4bc0d482b12429c7256ff7)

~~~~markdown
- [ ] a
  - bc
- [x] d
~~~~

b와 c 사이에서 d 바로 앞까지 선택하고 Shift+Tab으로 내어쓴다. Ctrl+[로도 반복한다.

**확인** bc만 승격된다. 선택 끝은 d 앞에 유지되고 d의 체크 상태도 보존된다.

## 13. 검색 결과 없는 삽입 메뉴 · [1adc51b](https://github.com/Lee-seungjae/marktext/commit/1adc51b746414ec5e3c3ebbfe36cfbca6da17914)

~~~~markdown

~~~~

빈 문단에 /zzzzzzz를 입력하고 방향키, Enter, Tab을 각각 새 문서에서 시험한다.

**확인** 이전 검색의 명령이 실행되거나 예외가 발생하지 않는다.

## 14. 표 바로 뒤 문단의 첫 글자 소실 · [44c11eb](https://github.com/Lee-seungjae/marktext/commit/44c11ebfa9b87c90b44211910be78cadabfe8df3)

~~~~markdown
| aa | bb |
| --- | --- |
| cc | dd |

tail
~~~~

tail 앞에서 Shift+왼쪽 후 x를 입력한 다음 Backspace를 누른다. tail을 제목이나 목록으로 바꿔 반복한다.

**확인** xtail에서 tail로 돌아가고 네 셀은 그대로다.

## 15. 빈 체크 항목의 줄바꿈 뒤 입력 소실 · [0fe9869](https://github.com/Lee-seungjae/marktext/commit/0fe98691498e80a070c2a6b06143aed4453874bf)

~~~~markdown
- [ ]
~~~~

빈 라벨에서 Shift+Enter, 왼쪽, Shift+아래, x 순서로 누른다.

**확인** 첫 줄은 비어 있고 다음 줄에 x가 남는다. 체크 항목은 하나다.

## 16. 깊은 들여쓰기에서 코드 뒤 텍스트 유실 · [9fe49d2](https://github.com/Lee-seungjae/marktext/commit/9fe49d20b9ac1c91a375528942e2b11bcaedd5b5)

~~~~markdown
* Z
* A
  9) B
         * D

         *
      10) H
          ```
          F
          ```
      11) G
          - [ ] I
  12) J
~~~~

Z 뒤에 x를 붙인 뒤 저장하고 다시 연다.

**확인** G가 코드 언어로 흡수되지 않고 본문에 보인다. 닫는 백틱 바로 뒤에 불필요한 빈 줄 표시가 붙지 않는다.

## 17. 인용문 안 번호 목록 파싱 예외 · [5aeec2e](https://github.com/Lee-seungjae/marktext/commit/5aeec2e1edafdccf328fea54def493c3799768cb)

~~~~markdown
- alpha
  > 9) beta
  next
- delta
~~~~

파일을 열고 전체를 복사한 다음 HTML로 내보낸다.

**확인** 예외 없이 9로 시작하는 목록이 유지된다. next는 beta의 연속 줄이고 delta는 바깥 항목이다.

## 18. 빈 첫 자식과 뒤의 불릿이 분리됨 · [bf6d31c](https://github.com/Lee-seungjae/marktext/commit/bf6d31c291031f9389ab9bec0931fac674e6ad6e)

~~~~markdown
- alpha
  -
  - bravo
  - charlie
~~~~

alpha 끝에 x를 붙이고 저장한 뒤 다시 연다.

**확인** 빈 항목과 bravo, charlie가 처음부터 한 목록이다. 편집 전후 구조가 같다.

## 19. 빈 항목 아래의 손자 위치 · [9266f36](https://github.com/Lee-seungjae/marktext/commit/9266f36c4aa7fac527d57cdc73df803ac405164a)

~~~~markdown
- alpha
  -
    - child
  - next
~~~~

alpha 뒤에 x를 붙이고 다시 연다. child를 인용문 또는 체크 항목으로도 바꿔 본다.

**확인** child는 빈 항목 아래에 남고 next는 빈 항목의 형제다.

## 20. 혼합 목록 일부를 풀었을 때 간격 · [ffa07e5](https://github.com/Lee-seungjae/marktext/commit/ffa07e58fd735fbe5803b2528fc3139ff744cd81)

~~~~markdown
- [ ] a

- b
~~~~

b 앞에서 Backspace를 한 번 누른다.

**확인** b가 일반 문단이 되고 a는 Tight로 남는다. 무관한 다른 목록은 바뀌지 않는다.

## 21. 알림 상자가 인용문으로 바뀜 · [74db222](https://github.com/Lee-seungjae/marktext/commit/74db2229ed41d9409b877b9a20e36a55578f48f7)

~~~~markdown
> [!TIP]
> - label
~~~~

label 앞에서 Enter를 누르고 저장해 다시 연다. 별도로 불릿 없는 label 앞에서 Tab으로 코드 블록도 만들어 본다.

**확인** TIP 상자 안에 빈 항목과 label이 남는다. 두 번째 경우에는 들여쓴 코드가 유지된다.

## 22. 빈 항목을 채울 때 다음 문단이 흡수됨 · [e03655b](https://github.com/Lee-seungjae/marktext/commit/e03655ba17dc616e06cca5ca0c8a2fc5f62ad32a)

~~~~markdown
-

  outside
wrapped
~~~~

빈 항목에 label을 입력한 뒤 저장하고 다시 연다.

**확인** outside wrapped는 목록 밖의 독립 문단이다. 수정하지 않은 원본의 줄바꿈도 남는다.

## 23. 이미지와 본문을 함께 선택한 뒤 입력 소실 · [8a8bd34](https://github.com/Lee-seungjae/marktext/commit/8a8bd3428236d6833ef94c4e483f2211a994193c)

~~~~markdown
가나 ![sample](missing.png)

다음
~~~~

이미지 바로 뒤에서 Shift+Home을 누르고 x를 입력한 뒤 저장한다.

**확인** 첫 문단은 x, 다음 문단은 다음이다. Undo로 글과 이미지가 함께 복원된다.

## 24. 번호 목록을 올린 뒤 뒤쪽 간격 · [0513b5b](https://github.com/Lee-seungjae/marktext/commit/0513b5b4dc8068312c866a4c900295e726176375)

~~~~markdown
- alpha

  more
- [x] beta
  1. gamma
  2. next
- delta
- end
~~~~

gamma 앞에서 Backspace를 누른다.

**확인** 분리된 delta와 end 사이에 빈 줄이 생기지 않는다. alpha의 추가 문단은 유지된다.

## 25. 여러 체크 항목 중 마지막 하나를 풀 때 간격 · [0329e25](https://github.com/Lee-seungjae/marktext/commit/0329e257e27c30f7f4cd4e7840892857ae421968)

~~~~markdown
- [x] alpha

  more
- [x] beta
- gamma
- delta
~~~~

beta 앞에서 Backspace를 한 번 누른다.

**확인** beta는 일반 문단이 되고 gamma와 delta는 Tight로 남는다.

## 26. 목록 뒤 들여쓴 제목이 흡수됨 · [98de680](https://github.com/Lee-seungjae/marktext/commit/98de6806a893fd425a82204262c6f2e13aa82840)

~~~~markdown
-

  title
-
~~~~

빈 항목에 label을 입력하고 다시 연다. 두 줄 제목을 공백 두 칸 뒤의 `## title`로 바꿔도 시험한다.

**확인** 두 경우 모두 제목은 목록 밖에 남고 제목 형식도 유지된다.
