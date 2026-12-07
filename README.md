# Bambu Live Overlay

[![skills.sh](https://skills.sh/b/Sanwanh/bambu-live-overlay)](https://skills.sh/Sanwanh/bambu-live-overlay)

透過 OBS 和 YouTube 直播 Bambu Lab 列印畫面，並即時顯示列印狀態。這個儲存庫包含 **Print Desk 四機工作台**和**單機 OBS 疊圖技能**。

## Print Desk 四機直播

Print Desk 提供列印申請與排程管理，並集中顯示 P1S、X1 Carbon、H2S、P2S 的相機、列印狀態、進度、預估剩餘時間及耗材。OBS 可用同一個畫面向 YouTube 推流，也可為個別機台建立場景。

![目前的 OBS 四機總覽。P2S 有影像，其餘相機顯示未連線](assets/screenshots/print-desk-obs-overview.png)

上圖擷取自目前 OBS 的四機總覽。截圖時 P2S 有影像，其餘三台相機顯示未連線。

- 登入工作台後，按「觀看直播」開啟四機總覽。有 YouTube 場次時，可在站內播放或按「在 YouTube 觀看」。[工作台與 YouTube 觀看說明](print-desk/docs/live.md#觀眾如何觀看)
- 要開播，可在 OBS 加入瀏覽器來源、選擇 YouTube 場次，並設定工作台自動跟隨場次或使用備用網址。[OBS 與 YouTube 直播指南](print-desk/docs/live.md)
- 換電腦時，可依指南建立管理員、連接機台和相機，以及設定背景服務。[macOS、Windows、Linux 部署指南](print-desk/docs/deploy.md)

## 單機 OBS 疊圖技能

技能從印表機的區網 MQTT 讀取狀態，產生透明的 OBS 瀏覽器疊圖。疊圖顯示列印工作名稱、狀態、進度、層數、剩餘時間、噴嘴與熱床溫度。

```bash
npx skills add Sanwanh/bambu-live-overlay
```

在支援技能的助理中輸入「使用 `$bambu-live-overlay`，把我的 Bambu Lab 列印狀態加到 OBS」。macOS 提供登入後自動執行的安裝方式，Windows 和 Linux 可執行 Python 版。[各平台設定](references/platforms.md)

<details>
<summary>單機 OBS 疊圖畫面</summary>

![單台印表機的 OBS 相機與即時列印狀態疊圖](assets/screenshots/obs-overlay-live.png)

</details>

請把機台存取碼、YouTube 串流金鑰及資料庫留在部署主機。單機技能以區網連到印表機的 MQTT `8883`，此連接埠供區網使用。[單機 OBS 與 YouTube 設定](references/obs-youtube.md)

## 授權

MIT

