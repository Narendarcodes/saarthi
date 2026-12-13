/** The standard red "PDF" file badge used for document sources (owner 13 Dec 2026: real PDF icon, short name). */
export function PdfIcon({size = 14}: {size?: number}) {
  return (
    <svg className="hy-pdf" viewBox="0 0 24 28" width={size} height={Math.round(size * 28 / 24)} aria-hidden="true">
      <path d="M3 1h12l6 6v19a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1z" fill="#fff" stroke="#c9ccd1" />
      <path d="M15 1v5a1 1 0 0 0 1 1h5" fill="#eceef1" stroke="#c9ccd1" />
      <rect x="0" y="14" width="17" height="8" rx="1.5" fill="#E2231A" />
      <text x="8.5" y="20.2" fontFamily="Arial,Helvetica,sans-serif" fontWeight="700" fontSize="6" fill="#fff" textAnchor="middle">PDF</text>
    </svg>
  );
}
