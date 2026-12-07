# Print Desk 部署指南

Print Desk 是獨立的本機網站。安裝後由 Node.js 執行，可用作業系統的服務在背景維持運作，日常使用無需開啟 GPT 或 Codex。表單、帳號及列印紀錄儲存在部署主機的 SQLite 資料庫。

## 1. 安裝並建立管理員

先安裝 Git 和 Node.js 24 或更新版本。選擇一台會長時間開機、能連到列印機區域網路的主機。安裝好之後，從專案目錄執行以下指令。[Node.js 下載](https://nodejs.org/en/download)

### macOS 或 Linux

```sh
git clone https://github.com/Sanwanh/bambu-live-overlay.git
cd bambu-live-overlay/print-desk
node --version
test -f .env || cp .env.example .env
npm ci --omit=dev
npm run accounts -- setup
npm start
```

macOS 若以 Homebrew 安裝 Node.js 24，可執行 `brew install node@24`，再以 `export PATH="$(brew --prefix node@24)/bin:$PATH"` 將這版加入目前終端機路徑。[Homebrew Node.js 24](https://formulae.brew.sh/formula/node%4024)

### Windows PowerShell

```powershell
git clone https://github.com/Sanwanh/bambu-live-overlay.git
Set-Location bambu-live-overlay\print-desk
node --version
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd ci --omit=dev
npm.cmd run accounts -- setup
npm.cmd start
```

在**部署主機本身**的瀏覽器開啟 [本機列印工作台](http://127.0.0.1:8787)。輸入終端機顯示的 30 分鐘一次性設定碼，再依畫面建立管理員帳號。設定碼逾期時可重新執行帳號設定指令取得新碼。已有管理員的部署可直接登入。登入後可在「帳號權限」審核新帳號。第一次設定完成後，按 Ctrl+C 停止前景程序，即可調整機台設定或改由背景服務啟動。

沒接實機時也可以登入、送件、審核及安排工作台內的排程。實體派工需要額外設定，見[派工與清板說明](../README.md#使用-bambuddy-派工)。

## 2. 連接四台機器與相機

全新安裝可用 Bambuddy 同時提供機台狀態與相機。Print Desk 主機可以是 macOS、Windows 或 Linux。Bambuddy 可以跟 Print Desk 裝在同一台主機，或安裝在區網裡能連到四台機器的另一台主機。

1. 安裝 Bambuddy 並啟用登入。依韌體及機型的指示開啟區網存取和 Developer Mode，在 Bambuddy 輸入機台 IP、序號及 LAN Access Code。先用第一台驗證即時狀態，再依相同步驟加入其餘機台。[Bambuddy 安裝](https://wiki.bambuddy.cool/getting-started/installation/) · [加入機台](https://wiki.bambuddy.cool/getting-started/first-printer/)
2. 先在 Bambuddy 的機台卡片開啟相機，確認每台都能看到畫面，必要時使用其相機診斷。P1S 使用機台的 TCP 6000。X1 Carbon、H2S 和 P2S 使用 TCP 322，若機台有 **LAN Only Liveview** 選項，請確認已開啟。若 Bambuddy 安裝方式需要另裝 FFmpeg，請在 **Bambuddy 主機**安裝。[相機設定及診斷](https://wiki.bambuddy.cool/features/camera/)
3. 在 Bambuddy 建立具有 **Read Status** 權限的 API Key，範圍包含要接入的機器。先將 `BAMBUDDY_URL` 和 `BAMBUDDY_KEY` 填入 Print Desk 的 `.env`，在專案目錄執行 `npm run machines`，Windows 使用 `npm.cmd run machines`。將查到的各台數字 ID 填入對應欄位，沒裝的機型留空。[Bambuddy API Key 權限](https://wiki.bambuddy.cool/features/api-keys/)
4. 保留 `BAMBUDDY_MONITOR_ONLY=1`，讓 Print Desk 讀取狀態和相機。下列 ID 只是範例，請換成查到的值。完成後啟動或重啟 Print Desk，登入後開啟「直播監看」。

```dotenv
BAMBUDDY_URL=http://127.0.0.1:8000
BAMBUDDY_KEY=填入自己的唯讀金鑰
BAMBUDDY_MONITOR_ONLY=1
BAMBUDDY_P1S_ID=1
BAMBUDDY_X1C_ID=2
BAMBUDDY_H2S_ID=3
BAMBUDDY_P2S_ID=4
PRINT_DESK_OBS_PORT=8789
```

若 Bambuddy 裝在另一台主機，將範例中的 `127.0.0.1:8000` 改為該主機的區網網址與連接埠。機台 LAN 存取碼填在 Bambuddy。Bambuddy API Key 和觀看 token 留在 Print Desk 的本機 `.env`。請讓該檔案及資料目錄只供服務帳號及授權的本機管理員存取。

### 相機有狀態但無影像

- 先在 Bambuddy 測試同一台相機。如果 Bambuddy 也沒畫面，核對機台相機設定、Access Code、TCP 連接埠及網路路由。測試時可暫停 Bambu Studio 等其他軟體的預覽，以免搶用機台相機。
- Bambuddy 有畫面，但 Print Desk 的相機請求回覆 HTTP 401／403 時，確認 API Key 有該台機器的 **Read Status**。如果部署的 Bambuddy 版本無法用 API Key 簽發短效憑證，從 **Settings → Camera → Camera API Tokens** 建立 **Camera stream** 類型的觀看 token，確認它能存取需要的機台，將 token 本身填入 `BAMBUDDY_CAMERA_TOKEN` 並重啟 Print Desk。[相機 token 設定](https://wiki.bambuddy.cool/features/camera/#camera-api-tokens)
- 這套 Bambuddy 設定請讓 `PRINT_DESK_LOCAL_CAMERA` 維持未設定。開啟此選項會優先採用既有的本機相機來源，其中 P1S 必須已有 CodexBambuOverlay 相機服務提供本機 JPEG。此 GitHub 儲存庫根目錄的 Bambu Live Overlay 提供 OBS 狀態卡，可獨立使用。新主機的 Print Desk 相機由上面的 Bambuddy 流程提供。

## 3. 設定 OBS 四機總覽

完成下方的本機預覽後，可接著設定 YouTube 開播、觀看權限和新場次網址。[繁體中文直播指南](live.md)

1. 在安裝 Print Desk 的同一台電腦安裝 OBS Studio。確認 `.env` 已設定 `PRINT_DESK_OBS_PORT=8789`，重啟 Print Desk。
2. 在本機瀏覽器開啟 [四機總覽預覽](http://127.0.0.1:8789/obs/all)。先確認有設定的機台都顯示畫面及狀態。
3. 在 OBS 新增場景，加入「瀏覽器」來源。使用下方網址，建議從 1920 × 1080 開始，再依場景大小調整。個別機台可以放在自己的場景。

| 畫面 | 瀏覽器來源 |
| --- | --- |
| 四機總覽 | `http://127.0.0.1:8789/obs/all` |
| P1S | `http://127.0.0.1:8789/obs/p1s` |
| X1 Carbon | `http://127.0.0.1:8789/obs/x1c` |
| H2S | `http://127.0.0.1:8789/obs/h2s` |
| P2S | `http://127.0.0.1:8789/obs/p2s` |

這組 OBS 網址只供同一台主機上的程式連線。

YouTube 由 OBS 與 YouTube Studio 開播。macOS 可使用 OBS 的 YouTube 帳號模式及「管理直播」，並啟用受密碼保護的 OBS WebSocket。將 OBS 場景命名為 `Print Desk | 四機總覽`，Print Desk 可取得此場景目前正在推流的 YouTube 場次 ID。Windows、Linux 或使用串流金鑰的部署，可在工作台的「直播設定」儲存觀看網址。這組服務啟動指令只會啟動工作台或開啟 OBS，開始推流仍由使用者操作。[OBS 瀏覽器來源](https://obsproject.com/kb/browser-source) · [YouTube 編碼器直播](https://support.google.com/youtube/answer/2907883?hl=zh-Hant)

## 4. 設為背景啟動

停止原先用 `npm start` 開啟的程序。以下方式各維持一個工作台實例。若移動專案資料夾或更換 Node.js 安裝位置，請更新原本選用的啟動設定。

### macOS LaunchAgent

從專案目錄執行：

```sh
npm run macos -- install
npm run macos -- status
```

服務隨目前 macOS 帳號登入啟動，發生程序中斷時由 launchd 重啟。日誌在 `~/Library/Logs/PrintDesk/`。可用 `npm run macos -- stop` 停止服務，用安裝指令重新啟動或載入更新後的 `.env`。若要在機台新報錯時透過 Mac 的預設音訊裝置提示，可另外在 `.env` 設定 `PRINT_DESK_MAC_ALARM=1`。

OBS 若已安裝在 `/Applications/OBS.app`，且 `未命名` 場景集合內已有 `Print Desk | 四機總覽`，可執行 `npm run macos -- obs-install`，讓它等工作台啟動後自動開啟 OBS。需要手動關閉 OBS 時，可先執行 `npm run macos -- obs-stop`。

### Windows 工作排程器

用日常運行工作台的 Windows 帳號開啟 PowerShell，切換到 `bambu-live-overlay\print-desk`。以下設定會在此帳號登入時執行，也可以立即從工作排程器啟動。

```powershell
$project = (Get-Location).Path
$node = (Get-Command node.exe).Source
$account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $node -WorkingDirectory $project -Argument '--env-file=.env lan/server.mjs'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $account
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
$taskSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'Print Desk' -Action $action -Trigger $trigger -Principal $principal -Settings $taskSettings
Start-ScheduledTask -TaskName 'Print Desk'
Get-ScheduledTask -TaskName 'Print Desk'
```

用本機工作台網址驗證服務。修改 `.env` 後用 `Stop-ScheduledTask -TaskName 'Print Desk'`，再用 `Start-ScheduledTask -TaskName 'Print Desk'`。若需要登入後開啟 OBS，可用 Windows 的啟動應用程式設定。[Microsoft 工作排程動作](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtaskaction) · [Microsoft 工作排程設定](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtasksettingsset)

### Linux systemd 使用者服務

在採用 systemd 的 Linux 主機執行 `command -v node` 查出實際 Node.js 路徑。建立 `~/.config/systemd/user/print-desk.service`，調整以下的 `ExecStart` 和 `WorkingDirectory`。範例假設將 GitHub 儲存庫複製到家目錄。

```ini
[Unit]
Description=Print Desk

[Service]
Type=simple
WorkingDirectory=%h/bambu-live-overlay/print-desk
ExecStart=/usr/bin/node --env-file=.env lan/server.mjs
Restart=on-failure
RestartSec=5
UMask=0077

[Install]
WantedBy=default.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now print-desk.service
systemctl --user status print-desk.service
journalctl --user -u print-desk.service -f
```

修改 `.env` 後使用 `systemctl --user restart print-desk.service`。若要讓服務在登出後持續執行、並可在開機時啟動，可依系統權限執行 `loginctl enable-linger "$USER"`。OBS 仍需在有桌面工作階段時開啟。[systemd 使用者服務](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) · [loginctl 登出後常駐](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html)

## 5. 開放區網、HTTPS 與搬遷

- **區網。** 完成首位管理員設定後，把 `.env` 的 `PRINT_DESK_HOST` 改成 `0.0.0.0` 並重啟。其他使用者用部署主機的區網 IP 及 TCP 8787 開啟工作台。在主機防火牆核准可信任的區網來源。以登入及帳號審核控管查看、送件與管理權限。
- **HTTPS。** 若要在外網使用，採用有 HTTPS 的受控反向代理，或使用私人 VPN。反向代理部署時將 `PRINT_DESK_ORIGIN` 設為實際對外 HTTPS 網址，讓工作台使用 Secure 登入 Cookie。代理的上傳限制至少設為 21 MB。若使用 MJPEG，請關閉 `/api/cameras/` 的回應緩衝。機台的 MQTT、相機和 OBS 連接埠保留在各自所需的本機或區網範圍。
- **站台網址。** GitHub 提供可部署的程式碼。現有 GPT Site 網址和部署綁定屬於原部署。若另外使用 GPT Site 作固定入口，請建自己的站台和橋接金鑰，並依[固定入口設定](../README.md#使用-gpt-site-固定入口)操作。
- **備份與搬遷。** 停止原工作台，備份整個 `data/`（或 `PRINT_DESK_DATA` 指定目錄）和 `.env`。在新主機部署程式和依賴後，還原原本的資料目錄與設定，調整本機路徑、連接埠及其他機器的網路位置，再啟動驗收。SQLite 資料包含帳號、列印紀錄及附件，請用私有儲存空間和傳輸方式備份。
