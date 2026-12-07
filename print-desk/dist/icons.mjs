const paths = {
  'print-nozzle': '<path d="M12 2.5v2.75m-8 2.5h4m8 0h4M8 5.25h8v5.5l-4 4-4-4ZM12 14.75V16.5M3.5 19.75h17M7 22h10"/>',
  dashboard: '<rect x="2.5" y="4" width="19" height="14" rx="1.2"/><path d="M8 21h8m-4-3v3M5.5 14.5H9l2.1-5 2.7 4 2.1-2h2.6"/>',
  file: '<path d="M7 4.5H5v17h14v-17h-2m-2 0a3 3 0 0 0-6 0H7v3h10v-3Z"/><path d="M8.5 11.5h7m-7 3.5h7m-7 3.5H13"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="1.4"/><path d="M7 2.8v4m10-4v4M3 10h18M7 13.5h2m3 0h2m3 0h1M7 17h2m3 0h2m3 0h1"/>',
  printer: '<path d="M4 4.5h13l3 2.3v13.4L17 22H4Zm13 0V22M4 20h13M6.5 8H15v9.5H6.5Zm1-1.7H11m.5 3v2.3m-1.4 0h2.8m-1.4 0v1.5m-3.4 2.4h5.3"/>',
  camera: '<path d="M3 8h13.6a2.7 2.7 0 0 1 0 5.4H3Zm8.2 5.4v3m-3.4 0h6.8v2.3H7.8ZM10.5 5.2H18l3 2.8H3l2.5-2.8h2.2"/><circle cx="17.2" cy="10.7" r="1.2"/>',
  bell: '<path d="M10.4 5h3.2m-1.6 0V3m-2 0h4M5 15.8v-.7a7 7 0 0 1 14 0v.7M4.4 16h15.2l1 2H3.4Zm5.8 4.2h3.6"/>',
  badge: '<rect x="3" y="5.5" width="18" height="14" rx="1.5"/><path d="M10 5.5V3h4v2.5m.7 5h3.6m-3.6 3h3.6m-3.6 3h2.4M6.2 16v-.6a3.3 3.3 0 0 1 3-1.7 3.3 3.3 0 0 1 3 1.7v.6"/><circle cx="9.2" cy="10.7" r="1.8"/>',
  user: '<circle cx="12" cy="7.5" r="3.2"/><path d="M5 20v-2a4.5 4.5 0 0 1 4.5-4.5h5A4.5 4.5 0 0 1 19 18v2Z"/>',
  spool: '<circle cx="10" cy="12" r="7"/><circle cx="10" cy="12" r="2.2"/><path d="M10 5h4a7 7 0 0 1 0 14h-4m7-6h3l2 2v4m-14-9 1 1"/>',
  settings: '<path d="M4 6h6m4 0h6M4 12h10m4 0h2M4 18h3m4 0h9"/><rect x="10" y="4.5" width="4" height="3" rx=".5"/><rect x="14" y="10.5" width="4" height="3" rx=".5"/><rect x="7" y="16.5" width="4" height="3" rx=".5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v.8m0 10.4v.8M6 12h.8m10.4 0h.8M12 8.6V12l2.8 1.9"/>',
  check: '<path d="m7 12 3.4 3.4 6.9-6.9"/><path d="M12 3.5 20 7v10l-8 3.5L4 17V7Z"/>',
  play: '<circle cx="12" cy="12" r="8.5"/><path d="m10 8.5 5 3.5-5 3.5Z"/>',
  youtube: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m10 8.6 5.5 3.4-5.5 3.4Z"/>',
  box: '<path d="m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9ZM3.5 7.5 12 12l8.5-4.5M12 12v9m-4.3-15.8L16 9.8v3.3"/>',
  fullscreen: '<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',
  pause: '<path d="M8.5 6h2.6v12H8.5zm4.4 0h2.6v12h-2.6z"/>',
  'view-top': '<path d="M3.5 6.5h17v13h-17Zm2.5 3h12v7H6Zm4.3-6.2 1.7 2 1.7-2"/>',
  minus: '<path d="M5 12h14"/>',
  refresh: '<path d="M20 11a8.1 8.1 0 1 0-2 6m2-11v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.3"/><path d="m15.1 15.1 4.8 4.8"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  download: '<path d="M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  key: '<circle cx="7.5" cy="9" r="4"/><path d="m10.4 11.8 8.7 8.7 1.8-1.8m-5.7-3.2 1.8-1.8m-3.9 0 1.7-1.7"/>',
  exit: '<path d="M10 4H4v16h6m-1-8h12m-4-4 4 4-4 4"/>'
};
export function icon(name, size = 20) {
  return '<svg class="line-icon" aria-hidden="true" viewBox="0 0 24 24" width="' + size + '" height="' + size +
    '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || '') + '</svg>';
}
