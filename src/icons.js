const paths={
  signal:'<path d="M2 15h4V6h6v12h6V9h4"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  nets:'<circle cx="6" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><path d="M6 9v6h5l4 3M9 6h9v6"/>',
  holes:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  section:'<path d="M3 5h18v14H3zM3 10h18M3 14h18M10 3v18M14 3v18"/>',
  revisions:'<path d="M4 11V4h7M4 4l8 8m8 1v7h-7m7 0-8-8M15 5h6m-3-3v6M3 18h6"/>',
  brand:'<path d="M3.7 8.1V3.7h4.4m7.8 0h4.4v4.4m0 7.8v4.4h-4.4m-7.8 0H3.7v-4.4"/>'+
    '<circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/>',
  folder:'<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  shield:'<path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10z"/><path d="m9 12 2 2 4-4"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.2-3 4m.1 3h.01"/>',
  upload:'<path d="M12 15V3m-4 4 4-4 4 4M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  more:'<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>',
  search:'<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  minus:'<path d="M5 12h14"/>',
  chevron:'<path d="m9 6 6 6-6 6"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  eye:'<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  'eye-off':'<path d="M3 3l18 18M9 6.4A10 10 0 0 1 12 6c6.4 0 10 6 10 6a13 13 0 0 1-3.1 3.3M6.4 7.8A14 14 0 0 0 2 12s3.6 6 10 6a10 10 0 0 0 5-1.3"/>',
  cursor:'<path d="m5 3 14 9-6 1.3L10 20 5 3z"/>',
  hand:'<path d="M8 13V6a1.5 1.5 0 1 1 3 0v5-7a1.5 1.5 0 1 1 3 0v7-5a1.5 1.5 0 1 1 3 0v6-3a1.5 1.5 0 1 1 3 0v5c0 5-2 7-6 7h-2c-3 0-4-2-6-5l-2-3a1.5 1.5 0 0 1 2.6-1.5L8 13Z"/>',
  ruler:'<path d="m3 15 12-12 6 6L9 21l-6-6Zm8-8 2 2m-5 1 2 2m-5 1 2 2"/>',
  grid:'<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9h16M4 15h16M9 4v16M15 4v16"/>',
  fit:'<path d="M10 4H4v6m10-6h6v6M4 14v6h6m10-6v6h-6"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  scan:'<path d="M4 9V4h5m6 0h5v5m0 6v5h-5M4 15v5h5M9 12h6m-3-3v6"/>',
  sliders:'<path d="M5 4v6m0 4v6m7-16v10m0 4v2m7-16v2m0 4v10"/><path d="M3 10h4v4H3zm7 4h4v4h-4zm7-8h4v4h-4z"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  chip:'<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="10" y="10" width="4" height="4" rx=".5"/><path d="M9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3"/>',
  solo:'<circle cx="12" cy="12" r="5"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/>',
  warning:'<path d="M11 3 2 19a1 1 0 0 0 1 1h18a1 1 0 0 0 1-1L13 3a1 1 0 0 0-2 0Z"/><path d="M12 9v4m0 3h.01"/>',
  check:'<path d="m5 12 4 4L19 6"/>'
};

export function svg(name) {
  return '<svg class="svg-icon" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+(paths[name]||'')+'</svg>';
}
