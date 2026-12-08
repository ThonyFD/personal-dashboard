import { useAppearance } from '../theme/AppearanceContext'
import { browserSupportsRefraction } from '../theme/refraction'

// Hidden SVG holding the displacement filter referenced by the Glass skin's
// backdrop-filter. Rendered only for the effective Glass skin in Chromium.
export default function GlassFilters() {
  const { skin } = useAppearance()
  if (skin !== 'glass' || !browserSupportsRefraction()) return null
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
      <filter id="glass-refract">
        <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="2" seed="7" />
        <feDisplacementMap in="SourceGraphic" scale="18" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  )
}
