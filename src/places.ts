export type Place = {
  id: string
  name: string
  category: string
  icon: string
  lngLat: [number, number]
  rating: number
  reviews: number
  priceOrType: string
  status: { open: boolean; label: string }
  address: string
  neighborhood: string
  website: string
  phone: string
  plusCode: string
  description: string
  highlights: string[]
  hours: { day: string; time: string }[]
}

// Hard-coded test place. Real data and search come later.
export const PLACES: Place[] = [
  {
    id: 'lake-union-park',
    name: 'Lake Union Park',
    category: 'Park',
    icon: 'park',
    lngLat: [-122.3371, 47.6273],
    rating: 4.7,
    reviews: 2931,
    priceOrType: 'Waterfront park',
    status: { open: true, label: 'Closes 11:30 PM' },
    address: '860 Terry Ave N, Seattle, WA 98109',
    neighborhood: 'South Lake Union',
    website: 'seattle.gov/parks',
    phone: '+1 206-684-4075',
    plusCode: 'JM8V+W5 Seattle',
    description:
      'A 12-acre waterfront park on the south shore of Lake Union with a wading pool, a model boat pond, historic ships and wide views over the lake to Gas Works Park.',
    highlights: ['Waterfront views', 'Historic ships', 'Wading pool', 'Kayak launch', 'Dog friendly'],
    hours: [
      { day: 'Monday', time: '4 AM – 11:30 PM' },
      { day: 'Tuesday', time: '4 AM – 11:30 PM' },
      { day: 'Wednesday', time: '4 AM – 11:30 PM' },
      { day: 'Thursday', time: '4 AM – 11:30 PM' },
      { day: 'Friday', time: '4 AM – 11:30 PM' },
      { day: 'Saturday', time: '4 AM – 11:30 PM' },
      { day: 'Sunday', time: '4 AM – 11:30 PM' },
    ],
  },
]

export const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN as string

export function staticImage(
  p: Place,
  opts: { style?: string; zoom?: number; bearing?: number; pitch?: number; w?: number; h?: number } = {},
) {
  const { style = 'mapbox/satellite-streets-v12', zoom = 16.4, bearing = 0, pitch = 55, w = 800, h = 440 } = opts
  const [lng, lat] = p.lngLat
  return `https://api.mapbox.com/styles/v1/${style}/static/${lng},${lat},${zoom},${bearing},${pitch}/${w}x${h}@2x?access_token=${TOKEN}`
}
