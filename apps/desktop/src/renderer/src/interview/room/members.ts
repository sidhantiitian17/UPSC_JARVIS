/** Five invented people. No one real, no real board and no official emblem is drawn or named. */
export type Hair = 'side' | 'bun' | 'turban' | 'bob' | 'bald'
export type Clothes = 'suit' | 'bandhgala' | 'saree' | 'blazer' | 'jacket'

export type Member = {
  id: string
  /** The plate on the table. */
  plate: string
  x: number
  y: number
  size: number
  /** Skin in the light, in the middle and in the shade. */
  skin: [string, string, string]
  lips: string
  hair: string
  hairLight: string
  style: Hair
  beard?: 'full' | 'moustache'
  glasses?: 'thin' | 'dark'
  /** 0 to 1: lines in the face. */
  age: number
  clothes: Clothes
  cloth: [string, string]
  accent: string
  /** Half widths of the cheeks and the jaw, and where the chin ends. */
  face: [number, number, number]
  brow: number
  bindi?: boolean
}

export const MEMBERS: Member[] = [
  {
    id: 'w1',
    plate: 'Member 1',
    x: 356,
    y: 498,
    size: 0.86,
    skin: ['#e2ac84', '#c98c63', '#8a5237'],
    lips: '#9c4a45',
    hair: '#1d1512',
    hairLight: '#6d5a50',
    style: 'bun',
    age: 0.45,
    clothes: 'saree',
    cloth: ['#7a1f35', '#4a1020'],
    accent: '#c9a24a',
    face: [80, 62, 132],
    brow: 0.75,
    bindi: true
  },
  {
    id: 'm2',
    plate: 'Member 2',
    x: 654,
    y: 470,
    size: 0.88,
    skin: ['#d79d72', '#b97b52', '#75452b'],
    lips: '#8a4c40',
    hair: '#18191d',
    hairLight: '#4b4d55',
    style: 'turban',
    beard: 'full',
    age: 0.5,
    clothes: 'suit',
    cloth: ['#2f3a4d', '#1a2130'],
    accent: '#7c2430',
    face: [84, 70, 140],
    brow: 1.1
  },
  {
    id: 'chair',
    plate: 'Chairperson',
    x: 960,
    y: 452,
    size: 0.92,
    skin: ['#e6b892', '#cd9870', '#895a3d'],
    lips: '#94564a',
    hair: '#9b9995',
    hairLight: '#e9e7e2',
    style: 'side',
    glasses: 'thin',
    age: 0.95,
    clothes: 'bandhgala',
    cloth: ['#26282d', '#121316'],
    accent: '#c9b27a',
    face: [83, 68, 142],
    brow: 1.05
  },
  {
    id: 'w2',
    plate: 'Member 3',
    x: 1266,
    y: 478,
    size: 0.86,
    skin: ['#c58a62', '#a66c47', '#683d26'],
    lips: '#8d3f3c',
    hair: '#17110f',
    hairLight: '#5a4437',
    style: 'bob',
    glasses: 'dark',
    age: 0.2,
    clothes: 'blazer',
    cloth: ['#1f4a4c', '#0f2a2c'],
    accent: '#e8e0d0',
    face: [79, 60, 130],
    brow: 0.8
  },
  {
    id: 'm3',
    plate: 'Member 4',
    x: 1564,
    y: 492,
    size: 0.88,
    skin: ['#daa277', '#bd8157', '#7a4a30'],
    lips: '#8b4d42',
    hair: '#4b4643',
    hairLight: '#a19b95',
    style: 'bald',
    beard: 'moustache',
    age: 0.75,
    clothes: 'jacket',
    cloth: ['#6b5a41', '#3d3223'],
    accent: '#ece6da',
    face: [88, 76, 138],
    brow: 1
  }
]
