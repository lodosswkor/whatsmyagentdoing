# whatsmyagentdoing — lodossw 포크

[English](README.md) · **한국어**

여러 컴퓨터에서 돌고 있는 AI 코딩 에이전트(Claude Code, Codex, OpenCode, Hermes, Gemini, Grok 등)가 **지금 무엇을 하고 있는지** 사무실 그림으로 보여 주는 대시보드입니다. 폰에서도 볼 수 있습니다.

- 원본: [Charonyuu/whatsmyagentdoing](https://github.com/Charonyuu/whatsmyagentdoing) (MIT) → [millo0o 의 cute-office](https://github.com/millo0o/whatsmyagentdoing/tree/cute-office)(2D 파스텔 사무실, 직접 그린 캐릭터) → 이 포크
- 이 포크의 작업 브랜치는 **`lodossw-dev`** 입니다. `main` 은 원본 사본으로 둡니다.
- 원본 문서(영문, 원래 기능 전체 설명): [docs/README.upstream.md](docs/README.upstream.md)

> **보기 전용입니다.** 에이전트에게 명령을 보내는 기능은 보안상 코드에서 주석 처리했습니다. 명령은 Claude Code Remote Control 로 오케스트레이터에게만 내리고, 이 대시보드는 일하는 모습을 보는 용도로 씁니다.

---

## 빠르게 시작하기 (처음 쓰는 분)

**1. 준비물 설치** (한 번만)
- **Node.js**: https://nodejs.org 에서 LTS 버전을 받아 설치. 설치 확인은 터미널에서 `node --version` (v18 이상이면 OK, v22.13 이상 권장)
- **git**: Mac 은 터미널에서 `git --version` 을 치면 설치 안내가 뜸. Windows 는 https://git-scm.com
- (폰으로 볼 거라면) **Tailscale**: https://tailscale.com 에서 컴퓨터와 폰에 설치하고 같은 계정으로 로그인

**2. 내려받기** (한 번만) — 터미널(Windows 는 PowerShell)에서

```bash
git clone -b lodossw-dev https://github.com/lodosswkor/whatsmyagentdoing
```

**3. 실행** — 쓸 때마다

```bash
cd whatsmyagentdoing
node bin/cli.js
```

브라우저에 `http://localhost:4545` 이 열리면 끝입니다. 에이전트들이 사무실에 나타납니다.

**4. 끄기**: 실행한 터미널에서 `Ctrl + C`, 또는 다른 터미널에서 `node bin/cli.js --stop`

**5. 폰에서 보기** (선택)
1. 브라우저에서 `http://localhost:4545/#settings` → **원격 접속 켜기**
2. 폰(Tailscale 켠 상태)으로 QR 스캔
3. 처음엔 "아직 들어올 수 없어요"가 뜸 → 컴퓨터의 상세설정 → **허용 기기**에서 **허용** → 폰에서 새로고침

**6. 업데이트**: 상세설정 → **업데이트** → "지금 업데이트". (터미널로는 `git pull` 후 다시 실행)

**자주 막히는 곳**
- `Already running at …` : 이미 켜져 있다는 뜻. 그 주소를 열거나, 옵션을 바꾸려면 `node bin/cli.js --stop` 후 다시 실행
- 에이전트가 안 보임 : 오래 전 세션은 숨겨짐. `node bin/cli.js --hours 240` 으로 최근 10일까지 보기
- 터미널을 닫으면 꺼짐 : 계속 켜 두려면 `nohup node bin/cli.js --no-open > /dev/null 2>&1 &` (Mac·Linux)

---

## 무엇이 달라졌나 (원본 대비)

| 기능 | 설명 |
|---|---|
| **프로젝트별 사무실** | 세션을 git 저장소(폴더) 기준으로 나눠 사무실 하나씩. cmux 워크스페이스·tmux 세션·herdr 워크스페이스, 컴퓨터 기준으로도 나눌 수 있음 |
| **에이전트 이름** | `claude --agent store-fe-agent` 이름, cmux/tmux/herdr 탭 이름, 서브에이전트 종류로 표시. 재기동으로 같은 이름이 여럿이면 최근 하나만 |
| **실행 중인 에이전트 찾기** | Claude 세션 목록(`~/.claude/sessions`), 프로세스 목록, cmux·tmux·herdr 로 어느 터미널에서 도는지 확인 |
| **여러 컴퓨터 한 화면** | 다른 컴퓨터를 등록하면 그 에이전트까지 합쳐서 표시 |
| **원격 보기 (읽기 전용)** | Tailscale 안에서만, 링크(토큰) + **허용한 내 기기**만 접속 |
| **상세설정 페이지** | 원격 접속, 허용 기기, 다른 컴퓨터, 디자인 세트, 캐릭터, 업데이트를 한 페이지에서 |
| **디자인 세트** | 2D(캐릭터 묶음) / 3D(Office, 카페, 성, 할로윈 묘지, 해적 만, 우주 정거장, 네온 오락실, 크리스마스 오두막) 중 선택 |
| **캐릭터 관리** | 시트 이미지를 화면에서 올리고 지우기 |
| **허브 모드** | 에이전트 없이 다른 컴퓨터만 모아 보는 상시 서버용 `--hub` |
| **업데이트** | 원본이 아니라 이 포크의 브랜치를 보고 `git pull` |
| **목록 화면** | 사무실 옆에 카드 목록 화면을 다시 살림 (사무실 / 목록) |
| **가벼운 대기** | 화면을 보는 사람이 없으면 확인 작업을 쉼 |
| **한국어·영어** | 이 포크에서 추가한 화면이 페이지 언어(한국어/영어)를 따름 |

---

## 설치와 실행

Node.js **18 이상**(OpenCode·Hermes 세션까지 보려면 **22.13 이상**). `npm install` 은 필요 없습니다.

```bash
git clone -b lodossw-dev https://github.com/lodosswkor/whatsmyagentdoing
cd whatsmyagentdoing
node bin/cli.js            # 브라우저에서 http://localhost:4545 이 열림
```

| 옵션 | 뜻 |
|---|---|
| `--hours <n>` | 최근 n 시간 안의 세션만 (기본 24). 며칠째 켜 둔 에이전트까지 보려면 `--hours 240` |
| `--no-open` | 브라우저를 열지 않음 |
| `--remote` | 원격 접속 켜기 (상세설정에서 켜도 되고, 켠 상태는 기억됨) |
| `--hub` | 허브 모드 (아래 참고) |
| `--private` | 프롬프트·답변·제목을 숨기고 상태만 |
| `--stop` | 떠 있는 대시보드 끄기 |
| `-p, --port <n>` | 포트 (기본 4545) |

이미 떠 있는 대시보드가 있으면 새 옵션이 적용되지 않습니다. `node bin/cli.js --stop` 후 다시 실행하세요.

**상세설정**: 오른쪽 위 설정 → **상세설정**, 또는 `http://localhost:4545/#settings`. 대시보드를 띄운 그 컴퓨터에서만 열립니다(폰·다른 컴퓨터에서는 안 보임).

---

## 사무실과 이름

- 메뉴가 두 단계입니다: **💻 컴퓨터**(다른 컴퓨터를 등록하면 나타남) → 그 안의 **🏢 사무실**. 🏢 메뉴에서 **나누는 기준**도 바꿀 수 있습니다.
  - 📁 프로젝트 폴더 (기본): 세션 작업 폴더가 속한 git 저장소. 하위 폴더에서 실행해도 같은 사무실. `~/.claude-mem` 같은 숨김 폴더·홈 폴더 세션은 **기타**
  - 🪟 터미널 그룹: cmux 워크스페이스 · tmux 세션 · herdr 워크스페이스
- 주소로 고정: `?pc=macmini-home&office=eland-apps`, `?by=terminal&office=ELAND-APPS`
- 이름은 이 순서로 정합니다: 직접 붙인 이름(✏️) → 터미널 탭 이름 → `--agent` 이름 → 서브에이전트 종류 → 대화 제목 → 폴더 이름

### 지원 범위

| | 사무실·이름·실행 중 표시 |
|---|---|
| Claude Code, Codex, OpenCode, Hermes, Gemini, Grok (CLI) | ✅ macOS · Linux |
| cmux / tmux | ✅ 탭·창 이름, 그룹 |
| herdr | ✅ macOS · Linux · **Windows** (herdr 가 직접 알려 주는 정보만 사용) |
| 일반 터미널 창, GUI 앱 | 상태·이름은 보이고 터미널 정보는 없음 |

---

## 원격 보기 (폰, iPad)

**읽기 전용**입니다. 다른 기기에서는 상태와 대화만 볼 수 있고, 이름 바꾸기·사무실에서 빼기도 막혀 있습니다.

1. 상세설정 → **원격 접속 켜기**
2. 폰을 Tailscale 에 연결한 채로 **QR 을 스캔**
3. 처음 들어온 기기는 "🔒 아직 들어올 수 없어요" 화면 → 상세설정 → **허용 기기**에서 그 기기 **허용**
4. 폰에서 새로고침. 홈 화면에 추가하면 앱처럼 쓸 수 있음

접속 방식

- 기본: tailnet 주소로 바로 (`http://<이 컴퓨터>.<tailnet>.ts.net:4545`). 따로 설정할 것 없음
- HTTPS 로 쓰려면: Tailscale 관리자 콘솔 **DNS → HTTPS Certificates → Enable** 후 `tailscale serve --bg 4545`. 그러면 링크가 `https://…ts.net` 로 바뀌고 tailnet 직접 접속은 닫힘
- **Funnel(공개 인터넷)은 쓰지 마세요.**

### 보안 구조

| 관문 | 내용 |
|---|---|
| Tailscale | tailnet 기기만 연결 가능 |
| 링크(토큰) | 없으면 401. 상세설정에서 **새 링크로 바꾸기**를 누르면 예전 링크는 모두 무효 |
| 허용 기기 | `tailscale whois` 로 기기·계정 확인. 내 계정의 허용된 기기만 통과, 다른 계정은 항상 거부 |
| 로컬 전용 | 링크 발급, 기기 허용, 컴퓨터 등록, 캐릭터·디자인 변경, 업데이트·종료는 이 컴퓨터(localhost)에서만 |
| 보내기 없음 | 에이전트에게 입력하는 코드는 모두 주석 처리. 마지막으로 살아 있던 버전은 태그 `send-feature` |

링크는 열쇠입니다. 채팅·메신저에 붙여넣지 말고, 의심되면 새 링크로 바꾸거나 기기를 **차단**하세요.

---

## 여러 컴퓨터를 한 화면에

모아 보는 쪽(메인)이 다른 컴퓨터의 상태를 가져옵니다.

1. 각 컴퓨터: 이 포크를 실행하고 상세설정 → 원격 접속 켜기 → **링크 복사**
2. 메인 컴퓨터: 상세설정 → **다른 컴퓨터**에 이름과 링크 추가
3. 각 컴퓨터의 상세설정 → 허용 기기에 **메인 컴퓨터가 '허용 대기'로 뜨면 허용**
4. 💻 메뉴에서 컴퓨터, 🏢 메뉴에서 그 컴퓨터의 사무실을 고름. 폰은 메인 컴퓨터 링크 하나만 열면 됨

- 서로 등록해도 중복되지 않습니다(상대가 합쳐 둔 것은 다시 가져오지 않음).
- 꺼진 컴퓨터는 1분 뒤 화면에서 빠지고 상세설정에 🔴 로 표시됩니다.
- 등록한 링크는 `~/.whatsmyagentdoing/machines.json`(권한 600)에만 저장됩니다.

### 허브 모드 (`--hub`)

에이전트를 돌리지 않는 **상시 켜 둘 기기**(리눅스 서버, 미니 PC)를 모아 보기 전용으로 쓸 때만 필요합니다. Mac 몇 대라면 주로 쓰는 Mac 에 나머지를 등록하면 충분합니다.

```bash
node bin/cli.js --hub --no-open
```

- 자기 에이전트 로그를 읽지 않고, 대기 중 기본 캐릭터도 만들지 않음
- 원격 접속 자동으로 켜짐
- 화면 없는 서버라면 `ssh -L 4545:localhost:4545 <서버>` 로 내 PC 브라우저에서 상세설정을 엶

---

## 디자인 세트와 캐릭터

상세설정 → **디자인 세트**에서 하나를 고르면 바로 바뀝니다. 고른 값은 컴퓨터마다 저장되고(`~/.whatsmyagentdoing/design.json`), 폰에서도 같은 모양으로 보입니다.

- **2D**: 파스텔 2D 사무실 + 캐릭터 묶음(캐릭터를 올릴 때 붙인 **세트 이름**별) 또는 기본 캐릭터
- **3D**: Office 3D, 그리고 화면에서 받는 테마 7종 (카페, 성, 할로윈 묘지, 해적 만, 우주 정거장, 네온 오락실, 크리스마스 오두막)
- 직접 올린 캐릭터는 **2D 에서만** 나옵니다.
- 고르지 않으면 2D + 등록한 캐릭터 전부 (허브는 고를 필요 없음)

상세설정 → **캐릭터**: 방향 시트(정면·왼쪽·오른쪽·뒷모습 4칸)와 걷기 시트(왼쪽으로 걷는 4프레임), 캐릭터 수(줄 수), 세트 이름을 넣고 추가합니다. PNG·JPG·WebP 만 받습니다. 시트 형식과 이미지 생성 프롬프트는 [CHARACTERS.md](CHARACTERS.md).

`assets/chars/` 는 git 에 올라가지 않습니다. **남의 캐릭터 그림은 개인적으로만** 쓰세요.

---

## 업데이트

상세설정 → **업데이트**. 이 폴더가 따라가는 원격 브랜치(`origin/lodossw-dev`)에 새 커밋이 있으면 알려 주고, 버튼으로 `git pull --ff-only` 후 서버를 다시 시작합니다. 원작자 버전과는 비교하지 않습니다.

예전에 `cute-office` 로 받은 곳은 한 번 전환하세요.

```bash
git fetch origin && git checkout -b lodossw-dev --track origin/lodossw-dev
```

원작자 새 버전(테마 등)은 `main` 에서 GitHub "Sync fork" 로 받은 뒤 필요한 것만 `lodossw-dev` 로 가져옵니다.

---

## 저장 위치 (`~/.whatsmyagentdoing/`)

| 파일 | 내용 |
|---|---|
| `remote-token`, `remote-token-read` | 원격 링크 토큰 (600) |
| `remote-on` | 원격 접속 켬 상태 |
| `devices.json` | 허용 기기 목록 (600) |
| `machines.json` | 등록한 다른 컴퓨터와 링크 (600) |
| `design.json` | 고른 디자인 세트 |
| `scenes/` | 받은 3D 테마 |

---

## 개발

```bash
npm run test:server      # 원격·읽기 전용·로컬 전용·중계 경로
npm run test:terminals   # Claude 세션 목록, 프로세스 목록, cmux, tmux(실제 서버), herdr(실제 서버)
npm run test:machines    # 여러 컴퓨터 합치기
npm run test:devices     # 허용 기기
npm run test:chars       # 캐릭터 업로드
npm run test:watcher     # 원본 로그 감시 (OMP 항목 1건은 원래부터 실패)
```

tmux·herdr 테스트는 설치돼 있을 때만 돌고, 각자 별도 소켓·세션을 띄워 실제 사용 중인 것은 건드리지 않습니다.

---

## 한계

- 로그는 블록 단위로 기록돼서 "답변 작성 중"은 실시간 타이핑이 아닙니다.
- 실행 중인 에이전트와 세션을 잇는 것은 실행 인자의 세션 ID, 없으면 "그 폴더의 그 에이전트 최신 세션"입니다. 같은 폴더에서 같은 에이전트를 두 개 돌리면 구분하지 못해 연결하지 않습니다.
- 프로세스 목록은 macOS·Linux 만. Windows 는 herdr 안에서 돌릴 때만 터미널 정보가 잡힙니다.
- 로그 형식은 공개 API 가 아니라서 각 에이전트 업데이트로 바뀔 수 있습니다.

## 라이선스

MIT. 원저작권 Copyright (c) 2026 cheoyu ([LICENSE](LICENSE)). 3D 모델은 [Kenney](https://kenney.nl) CC0.
