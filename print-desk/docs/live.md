# 直播監看與 YouTube 直播

## 觀眾如何觀看

1. 登入列印工作台，從側欄開啟「直播監看」。有機台觀看權限的成員可在「機台相機」查看四機總覽，也可選擇單台或切換全螢幕。這裡顯示工作台取得的即時畫面及機台回報的狀態、進度與預估剩餘時間。
2. 工作台有直播連結時，選擇「YouTube 直播」查看站內播放器，或按「在 YouTube 觀看」開啟 YouTube。按下按鈕時，工作台會重新取得目前的連結。YouTube 播放及站內嵌入皆受該場次的觀看設定限制。

機台相機可在 YouTube 尚未開播時使用。YouTube 播放的是 OBS 已送出並由 YouTube 發布的節目畫面。管理員可在「直播設定」調整成員觀看機台相機與取得 OBS 即時場次的權限。

## 在 OBS 加入工作台畫面

將 OBS 裝在執行 Print Desk 的同一台電腦。依部署指南設定相機，確認 `.env` 有 `PRINT_DESK_OBS_PORT=8789`，再重新啟動 Print Desk。先在該電腦的瀏覽器開啟四機總覽，確認所需的畫面及狀態。 [部署與背景服務](deploy.md)

在 OBS 新增場景並加入「瀏覽器」來源，關閉「本機檔案」，貼上對應的網址。四機總覽可從 1920 × 1080 開始，再依畫布調整。若要自動更新 YouTube 觀看網址，將場景命名為 `Print Desk | ` 開頭。 [OBS 瀏覽器來源](https://obsproject.com/kb/browser-source)

| 場景名稱 | 瀏覽器來源網址 |
| --- | --- |
| `Print Desk \| 四機總覽` | `http://127.0.0.1:8789/obs/all` |
| `Print Desk \| P1S` | `http://127.0.0.1:8789/obs/p1s` |
| `Print Desk \| X1 Carbon` | `http://127.0.0.1:8789/obs/x1c` |
| `Print Desk \| H2S` | `http://127.0.0.1:8789/obs/h2s` |
| `Print Desk \| P2S` | `http://127.0.0.1:8789/obs/p2s` |

這些網址只供執行工作台的電腦使用。若自行更改 OBS 連接埠，請一併更新各瀏覽器來源。

## 開播及設定觀看網址

1. 在 YouTube Studio 開啟直播控制室，建立或排定編碼器直播，並選擇觀看權限。「公開」可讓一般觀眾觀看。「不公開」允許拿到連結的人觀看與轉傳。「私人」限指定的 YouTube 帳號觀看。 [YouTube 觀看權限](https://support.google.com/youtube/answer/157177?hl=zh-Hant)
2. 在 OBS 的「設定 → 串流」選擇 YouTube 服務。使用帳號模式時，先連結 YouTube 帳號，再從 OBS「管理直播」選擇對應場次。使用串流金鑰時，將控制室提供的金鑰填入 OBS。
3. 將所需的 `Print Desk | ` 場景切到 OBS 的節目輸出，確認畫面與收音，再按「開始串流」。在 YouTube Studio 確認已收到預覽，若該場次需要手動發布，再按「開始直播」。最後用觀眾的觀看網址驗證畫面與權限。 [YouTube 編碼器直播](https://support.google.com/youtube/answer/2907883?hl=zh-Hant)
4. 結束時在控制室確認直播已結束，並確認 OBS 已停止串流。

### macOS 自動跟隨場次

讓 Print Desk 與 OBS 在同一台 Mac 及同一個 macOS 帳號下執行。到 OBS「工具 → WebSocket 伺服器設定」啟用伺服器與密碼驗證。工作台透過本機連線讀取 OBS 狀態，僅在 OBS 回報 `outputActive`、節目場景名稱符合上述前綴、串流服務為 YouTube 且有有效的 `broadcast_id` 時，才會採用該場的 YouTube 觀看網址。當 OBS 改播另一場符合條件的直播，工作台會更新網址。WebSocket 密碼保留在 Mac 的 OBS 設定內。 [OBS WebSocket 設定](https://obsproject.com/kb/remote-control-guide)

macOS 的背景服務可以自動開啟 OBS。由操作人員在 OBS 開始串流，場次是否自動發布取決於 YouTube Studio 的設定。 [macOS 背景服務設定](deploy.md)

### 使用備用網址

使用串流金鑰、在 Windows 或 Linux 部署，或 OBS 未提供可自動辨識的場次時，請由管理員進入「直播監看 → 直播設定」，在「備用 YouTube 直播網址」填入觀眾用的場次分享網址。場次更換後可直接儲存新網址。公開直播也可填頻道的 `/live` 網址，讓 YouTube 導向該頻道當時的直播。站內播放器需要有可嵌入的單場影片。使用「不公開」直播時，請貼單場分享網址，並確認你接受拿到連結的人可再轉傳。

## 排除常見問題

- **找不到直播按鈕或沒有可用連結。** 確認帳號已登入並有觀看權限。在 macOS 檢查 OBS 的 YouTube 帳號模式、「管理直播」選定的場次、受密碼保護的 WebSocket，以及目前的節目輸出場景。其他部署可在「直播設定」儲存備用網址。
- **OBS 已送出畫面，觀眾仍看不到直播。** 到 YouTube Studio 核對是否選到同一場、預覽是否已收到，以及該場是否已發布。若需要手動發布，按「開始直播」。若在站內無法播放，可按「在 YouTube 觀看」核對觀看權限或影片的嵌入設定。
- **場景有黑畫面或相機離線。** 先在主機瀏覽器開啟 [OBS 本機四機總覽](http://127.0.0.1:8789/obs/all)。全部空白時，檢查 Print Desk 是否在執行、連接埠是否一致。單台缺畫面時，確認機台在線及其 Bambuddy 或本機相機來源可用。若有相機影像但狀態顯示離線，另查機台的狀態回報連線。 [機台與相機部署](deploy.md)
- **外網無法開啟工作台。** 先確認工作台主機仍在線，再查對外 HTTPS 入口的反向代理、通道或 VPN 設定。將部署後的工作台網址或 YouTube 分享網址交給觀眾。 [外網部署](deploy.md)
