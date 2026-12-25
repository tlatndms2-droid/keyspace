# Keyspace

같은 단축키를 노트, 캔버스, 파일 목록 같은 공간마다 다르게 쓰는 옵시디언 플러그인입니다. 블렌더의 키맵을 본보기로 삼았습니다.

- 설치: `main.js`, `manifest.json`, `styles.css`를 보관함의 `.obsidian/plugins/keyspace/`에 넣고 켭니다.
- 지정: 설정의 Keyspace 메뉴에서 하거나, 화면의 단추, 오른쪽 클릭 메뉴의 항목, 명령 팔레트의 명령을 오른쪽 클릭해 ‘단축키 지정’을 누릅니다. 명령이 없는 단추에도 됩니다. 메뉴 항목은 키를 누를 때 마우스가 올라가 있는 것에 실행됩니다.
- 시험: `node tests/run.mjs`, `node tests/rightclick.mjs`, `node tests/overlap.mjs`, `node tests/menu.mjs`, `node tests/labels.mjs`, `node tests/windows.mjs` (따로 만든 보관함과 프로필만 씁니다. 마지막 것은 샌드박스 내용으로 설정 창과 새 창까지 시험하므로 창이 잠깐 뜹니다)
- 옵시디언의 `hotkeys.json`은 읽기만 하고 고치지 않습니다.
- `workspace.scope`와 `hotkeyManager`는 비공식 기능입니다. 옵시디언을 업데이트한 뒤에는 시험을 다시 돌려 보세요.
- 기획: [docs/기획.html](docs/기획.html)
