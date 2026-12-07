# Bambu Live Overlay

[![skills.sh](https://skills.sh/b/Sanwanh/bambu-live-overlay)](https://skills.sh/Sanwanh/bambu-live-overlay)

An Agent Skill that sets up a local, automatically updating Bambu Lab printer-status card in OBS for YouTube and other live streams.

It reads the printer's LAN MQTT status, renders a transparent browser overlay, helps configure the Bambu Studio virtual camera, and verifies the result from printer to streaming preview.

## Print Desk 列印工作台

同一個儲存庫也提供 [Print Desk](print-desk/README.md)，包含帳號與列印申請管理、四機相機、列印進度、剩餘時間及 OBS 線上監看。第一次在其他電腦安裝，請從 [macOS、Windows、Linux 部署指南](print-desk/docs/deploy.md) 開始。

## Usage screenshot

![OBS showing the Bambu camera with a live printer-status overlay](assets/screenshots/obs-overlay-live.png)

The status card sits above the Bambu camera source and updates the job name, state, percentage, layer count, remaining time, nozzle temperature, and bed temperature. The displayed language follows the installed overlay version and can be customized.

## Install the Skill

```bash
npx skills add Sanwanh/bambu-live-overlay
```

Then invoke it in a compatible agent:

```text
Use $bambu-live-overlay to add my Bambu Lab printer status to OBS.
```

## What the overlay shows

- Print job and state
- Percentage and progress bar
- Current and total layers
- Remaining time
- Nozzle and bed temperatures

## Supported setup

- macOS: automated background-service installer
- Windows and Linux: portable Python runtime with manual/service guidance
- OBS Browser Source: transparent 900×160 card
- Bambu Studio local/LAN access: no Bambu Cloud credential upload

## Security

The repository contains no printer serials, access codes, stream keys, account data, or fixed private-network addresses. The runtime reads the Bambu Studio local access code only on the user's computer and connects directly to the printer over the local network.

Review the Skill and scripts before installing. Do not expose Bambu MQTT port `8883` to the public internet.

## License

MIT

