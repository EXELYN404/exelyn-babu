const paths = {
  cursor: <path d="M5 3l14 8-6 1.6L10 19z" />,
  cube: <><path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z" /><path d="M4 7.4l8 4.6 8-4.6M12 12v9.2" /></>,
  move: <><path d="M12 2v20M2 12h20" /><path d="M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4" /></>,
  sphere: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>,
  code: <path d="M8 6l-5 6 5 6M16 6l5 6-5 6M14 4l-4 16" />,
  folder: <path d="M3 6.5h6l2 2h10v10H3z" />,
  sliders: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20c1.2-4 4-6 7.5-6s6.3 2 7.5 6" /></>,
  export: <><path d="M12 3v12M7 8l5-5 5 5M4 15v5h16v-5" /></>,
  close: <path d="M5 5l14 14M19 5L5 19" />,
  plus: <path d="M12 4v16M4 12h16" />,
  send: <path d="M3 11l18-8-7 18-3-7z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="1" />,
  refresh: <><path d="M20 11a8 8 0 1 0-2.3 6.3" /><path d="M20 4v7h-7" /></>,
  diff: <><path d="M6 4v16M18 4v7M18 15v5" /><path d="M3 8h6M15 8h6M15 18h6" /></>,
  check: <path d="M4 12l5 5L20 6" />,
  alert: <><path d="M12 3l9 17H3z" /><path d="M12 9v5M12 17v.5" /></>,
  trash: <><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14" /></>,
  terminal: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 9l3 3-3 3M13 15h4" /></>,
  chevron: <path d="M8 5l7 7-7 7" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M16 16l5 5" /></>,
  file: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v5h5" /></>,
  play: <path d="M7 4l13 8-13 8z" />,
  bolt: <path d="M13 2L4 14h7l-1 8 9-12h-7z" />,
  gear: <><circle cx="12" cy="12" r="3.2" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" /></>,
  layers: <><path d="M12 3l9 5-9 5-9-5z" /><path d="M3 12l9 5 9-5M3 16l9 5 9-5" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" /></>,
  hand: <><path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11M11 10V5a1.5 1.5 0 0 1 3 0v5M14 10V6.5a1.5 1.5 0 0 1 3 0V12M17 11V9a1.5 1.5 0 0 1 3 0v6a7 7 0 0 1-7 7h-1a7 7 0 0 1-7-7v-3a1.5 1.5 0 0 1 3 0v2" /></>,
  wave: <><path d="M3 12h2l2-7 3 14 3-11 3 8 2-4h3" /></>,
};

export default function Glyph({ name = 'file', size = 16, stroke = 1.6 }) {
  return (
    <svg class="ex-glyph" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={stroke} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {paths[name] || paths.file}
    </svg>
  );
}
