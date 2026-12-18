const P = {
  cursor: <path d="M5.1 3.3 18.9 10l-5.6 1.8L10.2 18 5.1 3.3Z" />,
  cube: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" /><path d="m4 7.5 8 4.5 8-4.5M12 12v9" /></>,
  move: <><path d="M12 3v18M3 12h18" /><path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" /></>,
  wireframe: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" /><path d="M4 7.5 12 12l8-4.5M12 12v9M4 16.5 12 12l8 4.5" /></>,
  code: <><path d="m8.5 7-4 5 4 5M15.5 7l4 5-4 5M13.5 5l-3 14" /></>,
  folder: <path d="M3.5 7.5h6l1.7 2H20.5v8.2a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8V7.5Z" />,
  sliders: <><path d="M4 7h6M14 7h6M4 12h10M18 12h2M4 17h3M11 17h9" /><circle cx="12" cy="7" r="1.6" /><circle cx="16" cy="12" r="1.6" /><circle cx="9" cy="17" r="1.6" /></>,
  settings: <><path d="m12 3.5 6.7 3.9v7.2L12 20.5l-6.7-3.9V7.4L12 3.5Z" /><circle cx="12" cy="12" r="3.1" /><path d="M12 3.5v3M12 17.5v3M5.3 7.4l2.6 1.5M16.1 15.1l2.6 1.5M5.3 16.6l2.6-1.5M16.1 8.9l2.6-1.5" /></>,
  user: <><circle cx="12" cy="8.5" r="3.2" /><path d="M5.5 20c.7-3.5 3.1-5.4 6.5-5.4s5.8 1.9 6.5 5.4" /></>,
  send: <><path d="M4 12h14M13 7l5 5-5 5" /></>,
  sparkle: <><path d="M12 3v5M12 16v5M3 12h5M16 12h5M6.2 6.2l3 3M14.8 14.8l3 3M17.8 6.2l-3 3M9.2 14.8l-3 3" /></>,
  branch: <><circle cx="6.5" cy="5.5" r="2" /><circle cx="6.5" cy="18.5" r="2" /><circle cx="17.5" cy="8.5" r="2" /><path d="M6.5 7.5v9M8.4 7.8c4.2.3 7.1 1.2 7.1 3.2v3.5" /></>,
  file: <><path d="M6 3.5h7l5 5v12H6z" /><path d="M13 3.5v5h5M9 13h6M9 16.5h4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  export: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 13v5.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H11" /></>,
  search: <><circle cx="10.5" cy="10.5" r="5.8" /><path d="m15 15 4.5 4.5" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  chevron: <path d="m8 10 4 4 4-4" />,
  layers: <><path d="m12 3 8 4.5-8 4.5-8-4.5L12 3Z" /><path d="m4 12 8 4.5 8-4.5M4 16.5 12 21l8-4.5" /></>,
  grid: <><path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16" /></>,
  play: <path d="M8 5.5v13l10-6.5-10-6.5Z" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="1" />,
  check: <path d="m5 12.5 4.2 4.2L19 7" />,
  alert: <><path d="M12 4 21 20H3L12 4Z" /><path d="M12 9v5M12 17h.01" /></>,
  sphere: <><circle cx="12" cy="12" r="8.2" /><path d="M4.2 9.5h15.6M4.2 14.5h15.6M12 3.8c2.2 2.2 3.3 5 3.3 8.2s-1.1 6-3.3 8.2c-2.2-2.2-3.3-5-3.3-8.2S9.8 6 12 3.8Z" /></>,
  axis: <><path d="M12 20V7M12 20l-5 2M12 20l5 2" /><path d="m12 7-2.2 3M12 7l2.2 3" /><circle cx="12" cy="20" r="1" /></>,
  diff: <><path d="M6 7h6M6 12h6M6 17h3M16 7v10M13 14l3 3 3-3" /></>,
  panel: <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M9 4v16" /></>,
  bolt: <path d="M13 3 5 13h6l-1 8 8-10h-6l1-8Z" />,
  copy: <><rect x="8" y="8" width="11" height="11" rx="1.5" /><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" /></>,
  download: <><path d="M12 4v11M8 11l4 4 4-4" /><path d="M5 19h14" /></>,
  refresh: <><path d="M19 8a7 7 0 1 0 .4 7" /><path d="M19 4v4h-4" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  arrow: <path d="M5 12h13M13 7l5 5-5 5" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9 18 18M18 6l-2.1 2.1M8.1 15.9 6 18" /></>,
  save: <><path d="M5 4.5h11l3 3v12H5z" /><path d="M8 4.5v5h7v-5M8 19.5v-6h8v6" /></>,
  panelLeft: <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M9.5 4v16M6.2 9h1M6.2 12h1M6.2 15h1" /></>,
  panelRight: <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M14.5 4v16M17 9h1M17 12h1M17 15h1" /></>,
  camera: <><path d="M4 8.5h3l1.4-2h7.2l1.4 2h3v10H4z" /><circle cx="12" cy="13" r="3" /></>,
  script: <><path d="M6 3.5h8l4 4v13H6z" /><path d="M14 3.5v4h4M9 12h6M9 15.5h4" /></>,
  minus: <path d="M5 12h14" />,
  trash: <><path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 13h9.4l.8-13M10 11v5M14 11v5" /></>,
};

export function Icon({ name, size = 16, stroke = 1.25, class: className = '' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      stroke-width={stroke}
      stroke-linecap="round"
      stroke-linejoin="round"
      class={className}
      aria-hidden="true"
    >
      {P[name] || P.cube}
    </svg>
  );
}

export function BrandMark({ size = 18 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
      <path d="m12 2.8 8.2 4.7v9.4L12 21.6l-8.2-4.7V7.5L12 2.8Z" stroke="currentColor" stroke-width="1.25" />
      <path d="m8.1 8.3 3.9 2.2 3.9-2.2M12 10.5v5.2M8.1 15.7l3.9 2.2 3.9-2.2" stroke="currentColor" stroke-width="1.1" opacity=".65" />
    </svg>
  );
}
