# 列印工作台 Print Desk

給 Bambu Lab P1S、X1 Carbon、H2S、P2S 使用的多人派工系統。前端使用原生 HTML、CSS、JavaScript。內網版以 Node.js 24 與 SQLite 執行，可直接讀取機台狀態，或透過 Bambuddy REST API 派工。

第一次在其他電腦安裝，請從 [macOS、Windows、Linux 部署指南](docs/deploy.md) 開始。指南包含建立管理員、四台相機、OBS、背景執行及移轉資料的步驟。

## 在 Mac mini 啟動

如果 Mac mini 已有 Node.js 24，可直接跳到下方啟動步驟。若使用 Homebrew：

```bash
brew install node@24
export PATH="$(brew --prefix node@24)/bin:$PATH"
node --version
```

將專案放在固定目錄，例如 `~/print-desk`。完成下方「啟動平台」後，確認本機登入、機台連線及相機畫面。按 Ctrl+C 停止前景程序，再安裝登入啟動服務：

```bash
npm run macos -- install
npm run macos -- status
```

此服務隨目前 macOS 帳號登入啟動，程序異常結束時由 launchd 重啟。需要暫停時可執行 `npm run macos -- stop`。設定檔改動後重新執行 `npm run macos -- install` 載入。執行紀錄位於 `~/Library/Logs/PrintDesk/`。長時間監看可依需要在「系統設定 → 能源」設定螢幕關閉時避免系統自動睡眠。

已有 OBS 四機總覽場景時，可執行 `npm run macos -- obs-install`。登入後或 OBS 關閉時，服務會等工作台畫面可用，再在背景開啟 OBS 的四機總覽。若要手動關閉 OBS，先執行 `npm run macos -- obs-stop` 暫停本次登入的自動開啟。已有的 YouTube 推流由 OBS 處理斷線重連，OBS 重新開啟後可手動開始推流。

已有上一版的使用者，先停服務並備份 `data/` 和 `.env`，再在同一個專案目錄換入新版程式。新版啟動時會自動補上帳號審核及機台設定欄位。舊帳號、登入狀態與列印紀錄沿用。

Mac 參考：[Node.js 24 Homebrew 套件](https://formulae.brew.sh/formula/node%4024)、[Apple 桌上型 Mac 睡眠設定](https://support.apple.com/guide/mac-help/set-sleep-and-wake-settings-mchle41a6ccd/mac)、[Bambuddy macOS 安裝](https://wiki.bambuddy.cool/getting-started/installation/)。

## 啟動平台與建立首位管理員

安裝 Node.js 24 或更新版本，解壓縮後在專案目錄執行：

```bash
cp .env.example .env
npm ci --omit=dev
npm run accounts -- setup
npm start
```

PowerShell 的複製指令可用 `Copy-Item .env.example .env`。已有 `.env` 時沿用原檔。首次安裝時，請在工作台主機開啟 [http://127.0.0.1:8787](http://127.0.0.1:8787)，輸入終端機顯示的一次性設定碼，再建立管理員。設定碼有效 30 分鐘。已有管理員可直接登入，並在「帳號權限」變更已核准帳號的角色。

平台預設只綁定本機。要讓同一區域網路的成員送件，可將 `.env` 內的 `PRINT_DESK_HOST` 改為 `0.0.0.0`，並讓成員連線至常開主機的區網 IP 與 8787 埠。跨網段使用可在受控的 HTTPS 反向代理或 VPN 後運作。使用 HTTPS 代理時將 `PRINT_DESK_ORIGIN` 設為實際 HTTPS 網址以啟用 Secure 登入 Cookie。採用代理的檔案上傳限制至少保留 21 MB。

### Mac 上的臨時外網入口

安裝 Homebrew 的 `cloudflared`，在 `.env` 設定 `PRINT_DESK_EXTERNAL_PORT=8788`，重新載入工作台後執行 `node scripts/quick-tunnel.mjs install`。使用 `node scripts/quick-tunnel.mjs status` 取得目前可分享的 HTTPS 網址。通道會隨 macOS 登入啟動，每次重新建立通道時網址會更換。外網入口沿用原本的登入與審核，區網入口仍可使用。

### 使用 GPT Site 固定入口

工作台可在 GPT Site 提供固定網址。Mac 和 GPT Site 使用同一份本機帳號、案件與影像資料。Mac 的工作台服務會定期把可用的 HTTPS 通道位址更新到 GPT Site。請讓 Mac、工作台與通道保持運作。

GPT Site 與 Mac 都需要設定相同的 `PRINT_DESK_BRIDGE_KEY`。Mac 另需設定 `PRINT_DESK_SITE_URL`。若 GPT Site 限制訪客存取，使用 `PRINT_DESK_SITE_ACCESS_TOKEN` 驗證通道登記。

## 帳號註冊與審核

1. 申請人在登入頁按「申請新帳號」，填寫帳號、電子郵件與至少 6 個字元的密碼。顯示名稱使用帳號。
2. 管理員在通知中心或「帳號權限」看到待審申請，可查帳號、聯絡信箱與送審時間，然後核准或退回並填寫原因。
3. 核准後才可登入、送件和查看自己的案件。管理員在列印申請點開案件可核對送件帳號，以及目前帳號資料中的聯絡信箱與團隊。申請人只能查看自己的案件。
4. 管理員可停用、恢復申請人帳號，或產生只顯示一次的臨時密碼。停用與重設都會撤銷舊的登入工作階段。臨時密碼由管理員私下交付，使用者登入時須先設定新密碼。登入後也可從帳號選單主動更改密碼。
5. 「帳號權限」列表顯示帳號的審核狀態、角色與上傳權限。按該列的「設定權限」，設定角色與上傳列印件後一次儲存。角色變更後須重新登入。系統至少要保留一位使用中的管理員。
6. 已核准的一般成員預設可按「上傳列印件」送出模型。管理員可在「設定權限」選擇允許或暫停上傳。上傳設定會立即生效，既有申請仍可查看。

工作台主機驗證帳號與權限，並保存審核紀錄。

## 接上機台

### 從 Bambu Studio 讀取即時狀態

在 Mac 上可使用 Bambu Studio 已儲存的 LAN 存取碼讀取機台狀態。把機台 IP 和序號保存到資料目錄的 `printers.local.json`，格式為 `{ "printers": { "p1s": { "host": "機台 IP", "serial": "機台序號" } } }`，並將檔案權限設為 `600`。可用 `BAMBU_MONITOR_CONFIG` 指定其他位置。可用機型代號為 `p1s`、`x1c`、`h2s` 和 `p2s`。工作台會在執行時從同一位 macOS 使用者的 Bambu Studio 設定讀取 LAN 存取碼。

此連線可顯示進度和溫度，並可搭配工作台的申請、審核和排程。實體派工和遠端控制使用下方的 Bambuddy 整合。

### 使用 Bambuddy 派工

1. 依 [Bambuddy 安裝文件](https://wiki.bambuddy.cool/getting-started/) 將服務裝在能連到四台機器的常開主機，並啟用 Bambuddy 登入。
2. 在各台印表機開啟 **LAN Only Mode** 與 **Developer Mode**，在 Bambuddy 加入該機台的 IP、序號與 LAN Access Code。適用型號及韌體條件可查閱[支援清單](https://wiki.bambuddy.cool/reference/printers/)。
3. 在 Bambuddy 分別編輯已接上的機器，將 **Require plate-clear confirmation** 明確設成 **On**。平台送件前會檢查這個設定。
4. 用 Bambuddy 的整合帳號建立 [API Key](https://wiki.bambuddy.cool/features/api-keys/)，勾選 **Read Status**、**Manage Library**、**Manage Queue**、**Control Printer**，並將機台存取範圍限定為你有接線的機台。版本需提供這些權限及清板介面。
5. 填入 `.env` 的 `BAMBUDDY_URL` 和 `BAMBUDDY_KEY`，再執行 `npm run machines` 查詢可讀取的機台與 ID。核對機台後填入相應的 `BAMBUDDY_*_ID`，再重啟工作台。只填入現場已接的機台。API Key 留在常開主機的 `.env`，LAN Access Code 填入 Bambuddy。
6. 用一台先驗收。選一個小型單色 PLA 檔、一盤一件，安排幾分鐘後開始，確認 Bambuddy 佇列顯示正確型號與排程時間，再測暫停、繼續及清板。完成後再啟用其他機台。

### P1S 外掛料盤

P1S 的預設送料方式是「外掛料盤（單色）」。管理員可在「機台管理 → 機台控制 → 機台設定」調整各機台是否接單及是否已裝 AMS。未裝 AMS 的機台只能安排單色案件，派工時會使用外掛料盤。材料、顏色仍由申請人選填，派工前由管理員在現場裝上對應線材。平台在開放接單的機台都無 AMS 時，會把申請表的顏色改為單選。

## 直播監看

![OBS 四機總覽截圖](../assets/screenshots/print-desk-obs-overview.png)

請依直播指南設定 OBS、在 YouTube Studio 確認上線，並將觀看入口接到工作台。[完整繁體中文直播指南](docs/live.md)

從側欄進入「直播監看」會開啟四機總覽。電腦上四路畫面以 2×2 排列，也可按「全螢幕」放大，或選擇單台查看。機台回報列印異常時，該畫面的紅框會閃爍。按「啟用警報音」可在瀏覽器收到新報錯的聲音。管理員可在「直播設定」調整哪些登入成員可看。

在 Mac 上設定 `PRINT_DESK_MAC_ALARM=1` 後，工作台服務會用系統預設的音訊裝置播放新報錯提示音。每台機器在同一次報錯期間只提醒一次，確認恢復正常後可再次提醒。

機台回報耗材後，工作台與 OBS 顯示槽位、材質及顏色。正在列印時會標出可辨識的使用中槽位。外掛料盤可能只回報其設定值。離線期間顯示暫無耗材資料。

在 Mac 上設定 `PRINT_DESK_LOCAL_CAMERA=1` 可接入實機影像。P1S 使用既有的 CodexBambuOverlay。X1 Carbon、H2S、P2S 需在機台螢幕開啟 **LAN Only Liveview**。有人觀看時，工作台會檢查這三台的區網連線，收到區網影像後就自動切換。區網影像暫時無法使用時，仍可顯示 Bambu Studio 提供的即時畫面。

OBS 可直接使用同一組影像和告警。設定 `PRINT_DESK_OBS_PORT=8789` 後，以 OBS 的「瀏覽器來源」開啟 `http://127.0.0.1:8789/obs/all`，或將結尾換成 `p1s`、`x1c`、`h2s`、`p2s`。這些來源只供同一台 Mac 使用。

| 觀看方式 | 設定方式 |
| --- | --- |
| 工作台內的機台相機 | 先在 Bambuddy 測試每台相機。在工作台開啟「直播監看」，可切換四台機器、全螢幕、暫停觀看、重新連線及下載當下畫面。預設管理員可看。管理員可在「直播設定」開放給登入的申請人。 |
| 工作台內的 YouTube | 在 OBS 連結 YouTube 帳號後，用 OBS 的「管理直播」選擇場次。工作台會讀取四機總覽目前推流的場次，可在「YouTube 直播」頁籤播放。 |
| 跳到 YouTube 觀看 | 按「在 YouTube 觀看」時會重新向工作台取得目前場次。「直播設定」可選填備用直播影片或頻道 `/live` 網址。 |

Bambuddy 相機串流由工作台伺服器轉送。若 Bambuddy 允許 API Key 簽發相機短效憑證，使用有 **Read Status** 權限的 API Key 即可。若目前版本回覆 401／403，可在 Bambuddy 建立 **Single Printer Live Stream** 相機憑證，將有權限的機台加入範圍，再填入 `.env` 的 `BAMBUDDY_CAMERA_TOKEN`。相機憑證和金鑰留在 Mac mini。若使用 HTTPS 反向代理，請對 `/api/cameras/` 關閉回應緩衝，讓 MJPEG 可邊收邊播。

### 用 OBS 在 YouTube 開播

1. 在 Mac mini 啟動 OBS Studio，選用 USB 攝影機，或用 macOS Screen Capture 的 Window Capture 擷取只開啟機台相機的瀏覽器視窗。也可以依 Bambuddy 文件，在 OBS 設定相機覆蓋畫面與專用權限憑證。
2. 到 YouTube Studio 建立直播，設定觀看權限。回到 OBS 設定 YouTube 串流並開始推流，確認直播控制室已接收畫面。
3. 若以 OBS 的「管理直播」選擇場次，工作台會自動更新影片網址。使用串流金鑰時，可在工作台的「直播設定」填入備用分享網址。站內播放取決於 YouTube 的嵌入和觀看權限。

參考：[Bambuddy 相機與 OBS 設定](https://wiki.bambuddy.cool/features/camera/)、[OBS macOS 視窗擷取](https://obsproject.com/kb/macos-screen-capture-source)、[YouTube 編碼器直播](https://support.google.com/youtube/answer/2907883?hl=zh-Hant)。

## 3D 模型預覽

- 「模型預覽」可直接開啟本機 STL、OBJ 或 3MF。新增列印申請也會在選檔後顯示模型，按送出前檔案只在瀏覽器內讀取。
- 已送件的案例如需確認幾何，開啟案件後按「預覽模型」。附件入口受登入與案件權限保護。
- 可拖曳旋轉、縮放、平移、切換俯視、重設視角及全螢幕。畫面顯示模型外框尺寸。STL 與 OBJ 沒有內建長度單位，尺寸以 mm 假設計算。3MF 尺寸依檔案宣告的單位換算。
- 單檔上限 20 MB。預覽用途是確認三角網格與組件位置，材質貼圖或切片路徑請在原本的切片軟體查看。

部署包已包含預覽工具所需的前端程式，`npm start` 可直接使用。若修改預覽依賴，可執行 `npm ci` 後執行 `npm run build:viewer` 重新產生前端套件。

## 日常派工

| 操作人 | 步驟 |
| --- | --- |
| 申請人 | 上傳 STL、OBJ 或未切片 3MF，填寫材料、顏色、成品數量、選填的希望完成時間與備註。單檔最多 20 MB。 |
| 管理員 | 在通知中心開啟案件，下載模型檔，核准或填寫退回原因。 |
| 管理員 | 指定機台、預計開始時間、每盤件數及每盤分鐘數。系統會檢查同一台機器的排程是否重疊。 |
| 管理員 | 用 Bambu Studio 或 OrcaSlicer 選對機型及噴嘴，依每盤件數排版、切片並匯出單盤 **.gcode.3mf**。核對材料、用色、AMS 槽位與目前列印板，再由案件按下派工。 |
| 管理員 | 查看四台機器的狀態，可暫停、繼續、停止，或在取件後確認清板。 |
| 申請人 | 查看自己的案件與審核、排程及完成通知。 |

排程及顯示使用台灣時間。預計開始代表最早可開印時刻，實際時間取決於機台、耗材、上一件及清板確認。每盤使用同一份切片檔。例如 12 件、每盤 4 件會派 3 盤。若同一案件需要不同盤面、剩餘件數無法整除，或要分配到不同機型，可先拆成多筆申請。材料與顏色是需求欄位，實際線材和顏色由管理員確認。多材料的特殊配置可寫於備註，這版派工表單以同材的多色需求為主。預設 AMS 槽位依 Bambuddy 的全域槽位編號，第一組標準 AMS 為 0 至 3，其他組以 Bambuddy 顯示為準。

## 通知、維護與備份

- 登入管理員帳號會看到未讀的新申請通知。要收到站外通知，在 `.env` 設定 `NOTIFY_WEBHOOK_URL` 並重啟。可用可接收 JSON 的 HTTPS webhook，內容包含案件編號與可選的工作台網址。`content` 欄位可交由 Discord Webhook 顯示。測試使用自行建立的私人收件端點，不需改程式。
- 平台遇到 Bambuddy 佇列逾時會停在「待確認派工」，可用對應機台、檔案、盤數及佇列編號核對。清板確認可能使下一盤開始。完成與失敗狀態依 Bambuddy 回報。
- 申請、附件、通知、登入與操作紀錄存於 `data/print-desk.sqlite`。備份時先停止工作台，再複製整個 `data/`，獨立保管 `.env`。請使用一個工作台服務程序，所有使用者透過同一個服務連線。
- macOS 登入啟動服務可用 `npm run macos -- status` 查看，固定站台連線狀態記錄於工作台服務日誌。

Bambuddy 介面參考：[REST API](https://wiki.bambuddy.cool/reference/api/)、[切片檔上傳](https://wiki.bambuddy.cool/features/file-manager/)、[排程與清板](https://wiki.bambuddy.cool/features/print-queue/)。
