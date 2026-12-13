import type {SVGProps} from 'react';

/**
 * Gemini-parity icons (owner recording 10 Dec 2026). Material-symbol style outlines, 20 px, currentColor.
 * The spark is Saarthi's own four-point mark in the same gradient style, not Google's logo.
 */
const P: Record<string, string> = {
  moreVert: 'M10 4.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm0 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm0 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z',
  moreHoriz: 'M4.5 11.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm5.5 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm5.5 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z',
  close: 'M5.3 4.2 10 8.9l4.7-4.7 1.1 1.1-4.7 4.7 4.7 4.7-1.1 1.1-4.7-4.7-4.7 4.7-1.1-1.1 4.7-4.7-4.7-4.7 1.1-1.1Z',
  plus: 'M9.25 4h1.5v5.25H16v1.5h-5.25V16h-1.5v-5.25H4v-1.5h5.25V4Z',
  chevronDown: 'm5.5 7.5 4.5 4.5 4.5-4.5 1 1-5.5 5.5-5.5-5.5 1-1Z',
  chevronUp: 'm5.5 12.5 4.5-4.5 4.5 4.5 1-1L10 6l-5.5 5.5 1 1Z',
  chevronRight: 'm7.5 4.5 5.5 5.5-5.5 5.5-1-1 4.5-4.5-4.5-4.5 1-1Z',
  check: 'm8 13.2-3.6-3.6-1.1 1.1L8 15.4l8.7-8.7-1.1-1.1L8 13.2Z',
  checkCircle: 'M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm-1.2 9.1L6.4 10.2l-1 1 3.4 3.4 6-6-1-1-5 5Z',
  thumbUp: 'M8.2 17H15a2 2 0 0 0 1.9-1.4l1.5-5A2 2 0 0 0 16.5 8H12l.6-3.2A1.6 1.6 0 0 0 9.8 3.6L6 8.3V17h2.2Zm-.7-8.2 3.1-3.9-.8 4.6h6.7a.5.5 0 0 1 .5.6l-1.5 5a.5.5 0 0 1-.5.4H7.5V8.8ZM2 8h2.5v9H2V8Z',
  thumbDown: 'M11.8 3H5a2 2 0 0 0-1.9 1.4l-1.5 5A2 2 0 0 0 3.5 12H8l-.6 3.2a1.6 1.6 0 0 0 2.8 1.2l3.8-4.7V3h-2.2Zm.7 8.2-3.1 3.9.8-4.6H3.5a.5.5 0 0 1-.5-.6l1.5-5a.5.5 0 0 1 .5-.4h7.5v6.7ZM18 12h-2.5V3H18v9Z',
  thumbUpFill: 'M6 8.3 9.8 3.6a1.6 1.6 0 0 1 2.8 1.2L12 8h4.5a2 2 0 0 1 1.9 2.6l-1.5 5A2 2 0 0 1 15 17H6V8.3ZM2 8h2.5v9H2V8Z',
  thumbDownFill: 'M14 11.7 10.2 16.4a1.6 1.6 0 0 1-2.8-1.2L8 12H3.5a2 2 0 0 1-1.9-2.6l1.5-5A2 2 0 0 1 5 3h9v8.7ZM18 12h-2.5V3H18v9Z',
  redo: 'M10 3.5a6.5 6.5 0 0 1 5.6 3.2V4h1.5v5.3h-5.3V7.8h2.6A5 5 0 1 0 15 10h1.5A6.5 6.5 0 1 1 10 3.5Z',
  copy: 'M7 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm0 1.5a.5.5 0 0 0-.5.5v9a.5.5 0 0 0 .5.5h8a.5.5 0 0 0 .5-.5V4a.5.5 0 0 0-.5-.5H7ZM3.5 6H5v10a.5.5 0 0 0 .5.5H13V18H5.5a2 2 0 0 1-2-2V6Z',
  newChat: 'M4 3.5h7v1.5H4.5a.5.5 0 0 0-.5.5v10a.5.5 0 0 0 .5.5h10a.5.5 0 0 0 .5-.5V9h1.5v6.5a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2Zm11.6-1.3 2.2 2.2-7.6 7.6H8V9.8l7.6-7.6Zm0 2.1L9.5 10.4v.6h.6l6.1-6.1-.6-.6Z',
  popOut: 'M3.5 4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V4Zm2-.5a.5.5 0 0 0-.5.5v12a.5.5 0 0 0 .5.5h9a.5.5 0 0 0 .5-.5V4a.5.5 0 0 0-.5-.5h-9ZM7 6h6v1.5H7V6Z',
  openNew: 'M4.5 3.5H9V5H4.5a.5.5 0 0 0-.5.5v10a.5.5 0 0 0 .5.5h10a.5.5 0 0 0 .5-.5V11h1.5v4.5a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2Zm7-1h6v6H16V5.1l-6.2 6.2-1.1-1.1L14.9 4h-3.4V2.5Z',
  settings: 'M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0 1.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3ZM8.6 1.5h2.8l.4 2.2c.5.2 1 .5 1.4.8l2.1-.8 1.4 2.4-1.7 1.5a6 6 0 0 1 0 1.6l1.7 1.5-1.4 2.4-2.1-.8c-.4.3-.9.6-1.4.8l-.4 2.2H8.6l-.4-2.2c-.5-.2-1-.5-1.4-.8l-2.1.8-1.4-2.4L5 10.8a6 6 0 0 1 0-1.6L3.3 7.7l1.4-2.4 2.1.8c.4-.3.9-.6 1.4-.8l.4-2.2Z',
  chat: 'M3 4.5h14V6H3V4.5Zm0 4.75h14v1.5H3v-1.5ZM3 14h9v1.5H3V14Z',
  chatList: 'M4 3h12a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 16 14H7l-3.5 3V4.5A1.5 1.5 0 0 1 4 3Zm1 1.5v9l1.4-1H16v-8H5Zm2 2h6V8H7V6.5Zm0 3h4V11H7V9.5Z',
  returnArrow: 'M5 4h1.5v6.5h7.6l-2.6-2.6 1.1-1.1 4.4 4.45-4.4 4.45-1.1-1.1 2.6-2.6H5V4Z',
  screen: 'M3 4a1.5 1.5 0 0 1 1.5-1.5h11A1.5 1.5 0 0 1 17 4v8.5a1.5 1.5 0 0 1-1.5 1.5H11v1.5h2V17H7v-1.5h2V14H4.5A1.5 1.5 0 0 1 3 12.5V4Zm1.5 0v8.5h11V4h-11Z',
  select: 'M3 3h4v1.5H4.5V7H3V3Zm10 0h4v4h-1.5V4.5H13V3ZM3 13h1.5v2.5H7V17H3v-4Zm12.5 0H17v4h-4v-1.5h2.5V13Z',
  attach: 'M9.25 13V5.9L6.6 8.5 5.5 7.4 10 3l4.5 4.4-1.1 1.1-2.65-2.6V13h-1.5ZM4 15.5h12V17H4v-1.5Z',
  skills: 'M5 2.5h8.5L16 5v12.5H5a1.5 1.5 0 0 1-1.5-1.5V4A1.5 1.5 0 0 1 5 2.5ZM5 4v12h9.5V5.6L12.9 4H5Zm2 3h6v1.5H7V7Zm0 3h6v1.5H7V10Z',
  doc: 'M5.5 2H12l4 4v10.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 16.5v-13A1.5 1.5 0 0 1 5.5 2Zm0 1.5v13h9V7H11V3.5H5.5ZM7 10h6v1.5H7V10Zm0 3h6v1.5H7V13Z',
  letter: 'M3.5 4.5h13a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm.5 2.1v7.4h12V6.6l-6 4-6-4Zm1.4-.6L10 9l4.6-3H5.4Z',
  info: 'M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm0 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM9.25 9h1.5v5h-1.5V9Zm0-3h1.5v1.5h-1.5V6Z',
  collapse: 'M4 9.25h12v1.5H4v-1.5Zm2-4h8v1.5H6v-1.5Zm0 8h8v1.5H6v-1.5Z',
};

export function GIcon({name, className, ...rest}: {name: keyof typeof P | 'spark'; className?: string} & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  if (name === 'spark') {
    return (
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false" className={['hy-gi', className].filter(Boolean).join(' ')} {...rest}>
        <defs>
          <linearGradient id="hyGemSpark" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#f4b400" /><stop offset=".35" stopColor="#ea4335" /><stop offset=".65" stopColor="#4285f4" /><stop offset="1" stopColor="#34a853" />
          </linearGradient>
        </defs>
        <path fill="url(#hyGemSpark)" d="M12 1.5c.6 5.4 4.8 9.8 10.5 10.5-5.7.7-9.9 5.1-10.5 10.5C11.4 17.1 7.2 12.7 1.5 12 7.2 11.3 11.4 6.9 12 1.5Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false" className={['hy-gi', className].filter(Boolean).join(' ')} {...rest}>
      <path fill="currentColor" fillRule="evenodd" d={P[name]} />
    </svg>
  );
}
