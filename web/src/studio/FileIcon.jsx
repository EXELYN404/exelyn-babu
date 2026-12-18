import { ext } from '../lib/api.js';

export default function FileIcon({ path = '', size = 18, folder = false }) {
  const type = folder ? 'folder' : ext(path);
  const common = { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true' };
  if (type === 'py') return (
    <svg {...common}>
      <path fill="#3776AB" d="M11.9 2.2c-2 0-3.7.2-3.7 2.1v2.4h5.1v.9H6.4c-2.1 0-3.6 1.2-3.6 3.7v2.4c0 2.1 1.2 3.7 3.6 3.7h1.7v-2.6c0-2 1.7-3.6 3.7-3.6h3.7c1.7 0 3.1-1.4 3.1-3.1V4.3c0-1.7-1.4-2.1-3.1-2.1h-3.6Zm-2 1.5a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8Z"/>
      <path fill="#FFD43B" d="M12.1 21.8c2 0 3.7-.2 3.7-2.1v-2.4h-5.1v-.9h6.9c2.1 0 3.6-1.2 3.6-3.7v-2.4c0-2.1-1.2-3.7-3.6-3.7h-1.7v2.6c0 2-1.7 3.6-3.7 3.6H8.5c-1.7 0-3.1 1.4-3.1 3.1v2.8c0 1.7 1.4 2.1 3.1 2.1h3.6Zm2-1.5a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Z"/>
    </svg>
  );
  if (type === 'js' || type === 'mjs' || type === 'cjs') return (
    <svg {...common}><rect x="3" y="3" width="18" height="18" rx="3" fill="#F7DF1E"/><text x="12" y="16.2" textAnchor="middle" fontFamily="Arial, sans-serif" fontWeight="700" fontSize="8.4" fill="#111">JS</text></svg>
  );
  if (type === 'jsx' || type === 'tsx') return (
    <svg {...common}>
      <circle cx="12" cy="12" r="2" fill="#61DAFB"/>
      <g fill="none" stroke="#61DAFB" strokeWidth="1.25">
        <ellipse cx="12" cy="12" rx="9" ry="3.6"/>
        <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)"/>
        <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)"/>
      </g>
    </svg>
  );
  if (type === 'ts') return (
    <svg {...common}><rect x="3" y="3" width="18" height="18" rx="3" fill="#3178C6"/><text x="12" y="16.2" textAnchor="middle" fontFamily="Arial, sans-serif" fontWeight="700" fontSize="8.4" fill="#fff">TS</text></svg>
  );
  if (type === 'json') return (
    <svg {...common}><path d="M8.3 4.2c-1.7 0-2.2.9-2.2 2.5v2.1c0 1.2-.6 1.7-1.6 1.7v2.9c1 0 1.6.5 1.6 1.7v2.1c0 1.6.5 2.5 2.2 2.5M15.7 4.2c1.7 0 2.2.9 2.2 2.5v2.1c0 1.2.6 1.7 1.6 1.7v2.9c-1 0-1.6.5-1.6 1.7v2.1c0 1.6-.5 2.5-2.2 2.5" fill="none" stroke="#F2CC60" strokeWidth="1.6" strokeLinecap="round"/><circle cx="12" cy="12" r="1.2" fill="#F2CC60"/></svg>
  );
  if (type === 'md' || type === 'markdown') return (
    <svg {...common}><path d="M5 3.5h10l4 4v13H5z" fill="#E8EDF2" opacity=".9"/><path d="M15 3.5v4h4" fill="#AEB8C4"/><path d="M8 17v-6l2 2 2-2v6M14.5 17v-5M13 13.5l1.5-1.5 1.5 1.5" fill="none" stroke="#26303B" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"/></svg>
  );
  if (type === 'css') return (
    <svg {...common}><rect x="3" y="3" width="18" height="18" rx="3" fill="#264DE4"/><path d="M8 8h8l-.7 8-3.3 1-3.3-1L8 8Z" fill="#fff" opacity=".92"/><path d="M12 9.2h3.1l-.4 4.3-2.7.8-2.7-.8-.2-2h2l.1.9 1.1.3 1.1-.3.1-1.3H9.1l-.2-2H12Z" fill="#264DE4"/></svg>
  );
  if (type === 'html' || type === 'htm') return (
    <svg {...common}><rect x="3" y="3" width="18" height="18" rx="3" fill="#E44D26"/><path d="M8.5 8 5.8 12l2.7 4M15.5 8l2.7 4-2.7 4M13.2 7.5l-2.4 9" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
  );
  if (['glb','gltf','stl','obj'].includes(type)) return (
    <svg {...common}><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" fill="none" stroke="#C7A4FF" strokeWidth="1.4"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9" fill="none" stroke="#C7A4FF" strokeWidth="1.1" opacity=".7"/></svg>
  );
  if (type === 'png' || type === 'jpg' || type === 'jpeg' || type === 'webp' || type === 'svg') return (
    <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2.5" fill="#163A2A" stroke="#6EE7A8" strokeWidth="1.2"/><circle cx="9" cy="9.5" r="1.7" fill="#FFD166"/><path d="m5.5 17 4.5-5 3 3 2.5-2.5 3 4.5" fill="none" stroke="#6EE7A8" strokeWidth="1.3" strokeLinejoin="round"/></svg>
  );
  if (type === 'folder') return (
    <svg {...common}><path d="M3.5 6.5h6l1.7 2h9.3v9.7a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8V6.5Z" fill="#2E3742" stroke="#9AA4B2" strokeWidth="1.1"/></svg>
  );
  return (
    <svg {...common}><path d="M6 3.5h8l4 4v13H6z" fill="#1A1F26" stroke="#8B929E" strokeWidth="1.2"/><path d="M14 3.5v4h4" fill="none" stroke="#8B929E" strokeWidth="1.2"/></svg>
  );
}
