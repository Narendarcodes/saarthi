import type { CSSProperties } from 'react'
import type { IconProps } from './icons/props.ts'

/** Light chip backing the owner's dark-and-yellow PNG mark (6 Dec 2026) so it reads on dark surfaces too. */
const HYPERION_NAVY = '#FFFFFF'

/**
 * Render the Saarthi product mark.
 * The approved transparent artwork cannot sit directly on light surfaces,
 * so it rides a light chip (presentation backing, not a logo redraw).
 * Decorative — hidden from the accessibility tree; the adjacent brand
 * name or headline carries the accessible name.
 * @param props.size - square edge in px (default 24).
 * @param props.className - extra class for layout placement.
 * @returns the Saarthi mark element.
 */
export function HyperionMark({ size = 24, className }: IconProps) {
  const edge = Math.round(size * 0.78)
  const chip: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: size,
    height: size,
    borderRadius: Math.max(4, Math.round(size * 0.24)),
    background: HYPERION_NAVY,
    overflow: 'hidden',
    flex: 'none',
  }
  return (
    <span className={className} style={chip} aria-hidden="true">
      <img
        src="/saarthi-mark-192.png"
        alt=""
        width={edge}
        height={edge}
        style={{ display: 'block' }}
        draggable={false}
      />
    </span>
  )
}
