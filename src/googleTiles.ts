import type { StyleSpecification } from 'mapbox-gl'

/**
 * LOCAL-ONLY Google satellite layer.
 * Uses Google's unofficial tile endpoint, which Google's terms don't allow on a public site,
 * so it is only available in the Vite dev server (`bun run dev`). Production builds
 * (`bun run deploy`) drop all of it: every use site checks `import.meta.env.DEV` inline, which the
 * bundler replaces with `false` and tree-shakes. Keep it that way (a re-exported flag isn't folded).
 */

// lyrs=y is Google Maps' "Satellite" view (imagery + labels); lyrs=s is imagery only.
const tile = (n: number) => `https://mt${n}.google.com/vt/lyrs=y&hl=en&x={x}&y={y}&z={z}`

// A function, not a constant, so nothing evaluates at module load and production builds drop it.
export const googleStyle = (): StyleSpecification => ({
  version: 8,
  sources: {
    'google-satellite': {
      type: 'raster',
      tiles: [0, 1, 2, 3].map(tile),
      tileSize: 256,
      maxzoom: 21,
      attribution: '© Google',
    },
  },
  layers: [{ id: 'google-satellite', type: 'raster', source: 'google-satellite' }],
  fog: {
    color: 'rgb(186, 210, 235)',
    'high-color': 'rgb(36, 92, 223)',
    'horizon-blend': 0.03,
    'space-color': 'rgb(4, 6, 14)',
    'star-intensity': 0.5,
  },
})

/** One Google tile around a point, for the Layers menu thumbnail. */
export function googleThumb([lng, lat]: [number, number], z = 12) {
  const n = 2 ** z
  const x = Math.floor(((lng + 180) / 360) * n)
  const r = (lat * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  return tile(0).replace('{x}', String(x)).replace('{y}', String(y)).replace('{z}', String(z))
}
