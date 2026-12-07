# 單機疊圖的 OBS 與 YouTube 設定

使用 Print Desk 四機總覽時，請依四機瀏覽器來源和直播場次設定操作。[Print Desk 四機直播指南](../print-desk/docs/live.md)

## 加入 Bambu Studio 虛擬相機

先在 Bambu Studio 啟用虛擬相機。若 Bambu Studio 提供 SDP 檔案，請在 OBS 新增「媒體來源」，填入 SDP 的檔案路徑或網址，並在 FFmpeg 輸入選項加入以下設定。[Bambu Studio 虛擬相機](https://wiki.bambulab.com/en/software/bambu-studio/virtual-camera)

```text
protocol_whitelist=file,udp,rtp
```

macOS 常用的 SDP 路徑如下。請先確認檔案存在，並保持虛擬相機來源執行。

```text
~/Library/Application Support/BambuStudio/cameratools/ffmpeg.sdp
```

## 加入列印狀態疊圖

1. 在 OBS 的相機來源上方加一個「瀏覽器」來源。
2. 啟用「本機檔案」，選擇由技能產生的 `overlay.html`，寬度設為 `900`，高度設為 `160`。
3. 將透明疊圖移到畫面左上角或右上角，留出噴嘴及列印物的視野。
4. 在 OBS 畫布確認畫面和狀態卡都可見，並觀察進度或層數是否會隨機台回報更新。[OBS 瀏覽器來源](https://obsproject.com/kb/browser-source)

## 開始 YouTube 直播

1. 在 YouTube Studio 的直播控制室建立編碼器直播。若只要分享給拿到網址的人，選擇「不公開」。若要限定指定帳號，選擇「私人」。可讓所有人查找的場次選擇「公開」。[YouTube 觀看權限](https://support.google.com/youtube/answer/157177?hl=zh-Hant)
2. 在 OBS「設定 → 串流」選擇 YouTube，使用已連結的帳號選擇場次，或填入控制室提供的串流金鑰。金鑰保存在 OBS 裡。
3. 將單機場景切至 OBS 節目畫面，確認畫面及收音，按「開始串流」。回到 YouTube Studio 確認預覽和串流健康度。如果場次採手動開播，在控制室再按「開始直播」。[YouTube 編碼器直播](https://support.google.com/youtube/answer/2907883?hl=zh-Hant)
4. 從控制室複製觀眾用的分享網址，開啟觀看頁確認畫面與疊字。要結束時，在 YouTube Studio 結束場次並停止 OBS 串流。

串流期間讓電腦保持喚醒，並讓 OBS、疊圖程序與相機來源維持運作。若 YouTube 的預覽出現串流健康度警告，核對 OBS 輸出設定。[YouTube 編碼器設定](https://support.google.com/youtube/answer/2853702?hl=zh-Hant)
