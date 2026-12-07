# Privacy Policy — 모아샷 - Pinboard (Moashot Chrome Extension)

*Last updated: 2026-12-04*

---

## English

**모아샷 - Pinboard** is a local-only instant pinboard Chrome extension. We respect your privacy and do **not** collect, transmit, store remotely, share, or sell any personal data.

### 1. Data Collection & External Transmission
- **Zero data collection**: This extension does not collect personally identifiable information, browsing history, analytics, telemetry, or page content.
- **No external servers**: All processing runs 100% locally inside your browser. No data is ever sent to any developer server or third party.

### 2. Local Browser Storage
- Items placed on your board, canvas layout preferences, and temporary drag/context-menu handoff state are stored solely on your device using browser storage (`localStorage`, `chrome.storage.local`, and `chrome.storage.session`).
- External media URLs or embeds (such as images, videos, or YouTube links you choose to pin) are loaded directly by your browser when you view your board.

### 3. Permissions Used & Why
- **`http://*/*` & `https://*/*` (`content-capture.js` & `host_permissions`)**: `content-capture.js` reads the source URL and rendered dimensions (`getBoundingClientRect`) only for the specific image, video, link, or selected text that you explicitly drag onto Pinboard or right-click to send. `host_permissions` is used solely by the local extension service worker (`background.js`) to fetch pinned image bytes cleanly (without CORS taint) when you trigger a PNG capture.
- **`contextMenus`**: Adds right-click menu options to send images, links/videos, or selected text to Pinboard, and right-click options on the toolbar icon to open Pinboard in the Side Panel or a new tab.
- **`sidePanel`**: Displays the Pinboard canvas in Chrome's Side Panel alongside the page you are browsing.
- **`storage`**: Temporarily passes dragged element dimensions (`chrome.storage.session`) and queues items added via context menu (`chrome.storage.local`) on your device until the board opens.
- **`tabs`**: Opens or focuses your Pinboard tab (or opens it in Chrome Split View alongside the active tab) and delivers context-menu items to an open Pinboard tab.

### 4. Data Control & Deletion
- You can export your board locally as JSON or standalone HTML at any time.
- You can delete all board data anytime using the **Clear** button inside Pinboard, or uninstall the extension to remove all locally stored extension data.

### 5. Contact & Source Code
- Repository & Issues: https://github.com/syryuboo/pinboardEX

---

## 한국어 (Korean)

**모아샷 - Pinboard**는 브라우저 내부에서만 동작하는 로컬 인스턴트 핀보드 확장 프로그램입니다. 사용자의 어떠한 개인정보나 브라우징 데이터도 외부 서버로 수집·전송·공유·판매하지 않습니다.

### 1. 개인정보 수집 및 외부 전송 없음
- 본 확장 프로그램은 개인식별정보, 방문 기록, 웹페이지 본문, 사용 통계 등을 수집하거나 외부 서버 및 제3자에게 전송하지 않습니다.
- 모든 기능은 사용자의 브라우저 로컬 환경에서만 실행됩니다.

### 2. 로컬 저장소 사용 안내
- 보드에 모은 항목, 레이아웃 설정, 탭 간 드래그/우클릭 메뉴 전달용 임시 데이터는 사용자 기기 내부(`localStorage`, `chrome.storage.local`, `chrome.storage.session`)에만 저장됩니다.

### 3. 요청 권한 및 사용 목적
- **`http://*/*`, `https://*/*` (`content-capture.js` 및 `host_permissions`)**: `content-capture.js`는 사용자가 직접 드래그하거나 우클릭한 이미지·동영상·링크·선택 텍스트의 URL 및 화면 렌더링 크기(`getBoundingClientRect`)만 읽는 데 사용됩니다. `host_permissions`는 사용자가 PNG 화면 캡처를 실행할 때 핀보드의 이미지를 CORS 제한 없이 로컬 서비스 워커(`background.js`)에서 직접 읽어오는 용도로만 사용됩니다.
- **`contextMenus`**: 웹페이지 우클릭 메뉴("모아샷에 이미지/링크·동영상/텍스트 추가") 및 확장 아이콘 우클릭 메뉴 제공에 사용됩니다.
- **`sidePanel`**: 보고 있는 웹페이지 옆 Chrome 사이드 패널에서 보드를 바로 열기 위해 사용됩니다.
- **`storage`**: 탭 간 드래그 크기 정보 및 보드 오픈 전 대기 항목을 사용자 기기 내에 임시 저장하기 위해 사용됩니다.
- **`tabs`**: 툴바 아이콘 클릭 시 분할뷰/새 탭으로 보드를 열거나 이미 열린 보드 탭으로 항목을 전달하기 위해 사용됩니다.

### 4. 데이터 관리 및 삭제
- 보드의 **비우기(Clear)** 버튼으로 저장된 항목을 언제든 즉시 삭제할 수 있으며, JSON/HTML 파일로 로컬에 백업할 수 있습니다.
- 확장 프로그램을 삭제하면 브라우저에 저장된 확장 데이터가 함께 제거됩니다.

### 5. 문의 및 소스 코드
- GitHub: https://github.com/syryuboo/pinboardEX
