/**
 * Draws the room and its people as SVG, once. The stage turns each layer into a picture and moves only that,
 * so the soft shading costs nothing while someone speaks.
 */
import type { Member } from './members'

export const HEAD = { w: 340, h: 420, x: 170, y: 210 } // the eye line's middle is at x, y
export const BODY = { w: 620, h: 560, x: 310, y: 60 } // the same point, seen from the body

/** Repeatable, so that everyone looks the same every day. */
function dice(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
}
const n = (v: number): string => v.toFixed(1)
const both = (draw: (side: 1 | -1) => string): string => draw(-1) + draw(1)

function svg(box: { w: number; h: number; x: number; y: number }, inside: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${box.w * 2}" height="${box.h * 2}" ` +
    `viewBox="${-box.x} ${-box.y} ${box.w} ${box.h}"><defs>` +
    [2, 4, 7, 12, 20]
      .map(
        (b) =>
          `<filter id="b${b}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${b}"/></filter>`
      )
      .join('') +
    `<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="4"/>` +
    `<feColorMatrix values="0 0 0 0 .5  0 0 0 0 .42  0 0 0 0 .36  0 0 0 1.4 -.55"/></filter>` +
    `<filter id="weave" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9 .5" numOctaves="2" seed="9"/>` +
    `<feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .9 -.42"/></filter></defs>${inside}</svg>`
  )
}

function facePath([w, jaw, chin]: Member['face']): string {
  const half = (s: number): string =>
    `C${s * w * 0.62},-128 ${s * w * 0.99},-92 ${s * w * 0.97},-34 ` +
    `C${s * w * 1.01},4 ${s * w * 0.97},40 ${s * jaw},80 ` +
    `C${s * jaw * 0.86},${chin - 22} ${s * 36},${chin} 0,${chin}`
  const back =
    `C-36,${chin} ${-jaw * 0.86},${chin - 22} ${-jaw},80 C${-w * 0.97},40 ${-w * 1.01},4 ${-w * 0.97},-34 ` +
    `C${-w * 0.99},-92 ${-w * 0.62},-128 0,-128Z`
  return `M0,-128 ${half(1)} ${back}`
}

/** Many fine lines from `from` to `to`, each bent a little differently. */
function strands(
  count: number,
  seed: number,
  line: (t: number, r: () => number) => string,
  color: string,
  width: number,
  opacity: number
): string {
  const r = dice(seed)
  let d = ''
  for (let i = 0; i < count; i++) d += line(i / (count - 1), r)
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity="${opacity}"/>`
}

function face(m: Member): string {
  const [light, mid, dark] = m.skin
  const [w, jaw, chin] = m.face
  const path = facePath(m.face)
  const old = m.age
  const ears = both(
    (s) =>
      `<path d="M${s * (w - 4)},-14 C${s * (w + 15)},-30 ${s * (w + 19)},0 ${s * (w + 9)},24 C${s * (w + 5)},38 ${s * (w - 4)},38 ${s * (w - 7)},28Z" fill="${s < 0 ? light : mid}"/>` +
      `<path d="M${s * (w + 2)},-10 C${s * (w + 11)},-14 ${s * (w + 11)},6 ${s * (w + 4)},18" fill="none" stroke="${dark}" stroke-width="3" opacity=".5"/>`
  )
  return (
    ears +
    `<clipPath id="f"><path d="${path}"/></clipPath>` +
    `<radialGradient id="s" gradientUnits="userSpaceOnUse" cx="-26" cy="-34" r="190"><stop offset="0" stop-color="${light}"/><stop offset=".55" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/></radialGradient>` +
    `<path d="${path}" fill="url(#s)"/><g clip-path="url(#f)">` +
    // the side away from the window, and the turn of the jaw
    `<path d="M${w * 0.6},-140 C${w * 0.72},-40 ${w * 0.66},40 ${jaw * 0.5},${chin + 20} L160,170 L160,-150Z" fill="${dark}" opacity=".42" filter="url(#b12)"/>` +
    `<path d="${path}" fill="none" stroke="${dark}" stroke-width="15" opacity=".5" filter="url(#b7)"/>` +
    `<ellipse cx="0" cy="${chin + 4}" rx="70" ry="17" fill="${dark}" opacity=".5" filter="url(#b7)"/>` +
    // forehead, cheekbones, chin
    `<ellipse cx="-20" cy="-74" rx="44" ry="26" fill="#fff" opacity=".2" filter="url(#b12)"/>` +
    `<ellipse cx="-50" cy="26" rx="21" ry="14" fill="#fff" opacity=".17" filter="url(#b7)"/>` +
    `<ellipse cx="38" cy="24" rx="15" ry="11" fill="#fff" opacity=".09" filter="url(#b7)"/>` +
    `<ellipse cx="-6" cy="${chin - 17}" rx="17" ry="9" fill="#fff" opacity=".15" filter="url(#b7)"/>` +
    both(
      (s) =>
        `<ellipse cx="${s * 50}" cy="42" rx="24" ry="17" fill="#b2402c" opacity=".15" filter="url(#b12)"/>` +
        // eye sockets, and the fold beside the nose
        `<path d="M${s * 12},-22 C${s * 26},-36 ${s * 58},-34 ${s * 70},-14 C${s * 64},14 ${s * 28},18 ${s * 14},6Z" fill="${dark}" opacity=".36" filter="url(#b7)"/>` +
        `<path d="M${s * 21},13 C${s * 32},21 ${s * 48},20 ${s * 58},9" fill="none" stroke="${dark}" stroke-width="${2 + old * 2}" opacity="${0.16 + old * 0.26}" filter="url(#b2)"/>` +
        `<path d="M${s * 19},46 C${s * 31},58 ${s * 38},72 ${s * 39},90" fill="none" stroke="${dark}" stroke-width="${3 + old * 2.5}" opacity="${0.16 + old * 0.38}" filter="url(#b2)"/>` +
        (old > 0.6
          ? `<path d="M${s * 66},-8 l${s * 11},-5 M${s * 67},-2 l${s * 12},1 M${s * 65},5 l${s * 10},6" stroke="${dark}" stroke-width="1.4" opacity=".4" fill="none"/>`
          : '')
    ) +
    (old > 0.4
      ? `<path d="M-46,-80 C-20,-88 20,-88 48,-79 M-40,-65 C-16,-72 18,-72 42,-64 M-5,-40 l-2,14 M6,-40 l2,13" fill="none" stroke="${dark}" stroke-width="2" opacity="${old * 0.36}" filter="url(#b2)"/>`
      : '') +
    // nose: shaded side, ridge of light, wings, nostrils
    `<path d="M9,-28 C10,0 13,20 23,42 C25,54 12,60 2,58 C8,40 6,0 4,-26Z" fill="${dark}" opacity=".42" filter="url(#b4)"/>` +
    `<path d="M-9,-22 C-8,4 -13,26 -22,42" fill="none" stroke="${dark}" stroke-width="4" opacity=".2" filter="url(#b4)"/>` +
    `<path d="M-2,-20 C-3,4 -3,22 -3,36" stroke="#fff" stroke-width="6" opacity=".26" fill="none" filter="url(#b2)"/>` +
    `<ellipse cx="-4" cy="42" rx="8" ry="7" fill="#fff" opacity=".22" filter="url(#b2)"/>` +
    `<path d="M-21,50 C-25,40 -19,33 -14,36 M21,50 C25,40 19,33 14,36" fill="none" stroke="${dark}" stroke-width="2.4" opacity=".6" filter="url(#b2)"/>` +
    `<path d="M-17,53 C-12,48 -7,52 -3,56 C-1,58 1,58 3,56 C7,52 12,48 17,53" fill="none" stroke="${dark}" stroke-width="3" opacity=".7" filter="url(#b2)"/>` +
    both(
      (s) =>
        `<ellipse cx="${s * 9.5}" cy="53.5" rx="4.8" ry="2.4" transform="rotate(${s * -14} ${s * 9.5} 53.5)" fill="#2a120b" opacity=".8"/>`
    ) +
    `<path d="M0,60 v11" stroke="${dark}" stroke-width="9" opacity=".22" filter="url(#b2)"/>` +
    `<ellipse cx="0" cy="106" rx="21" ry="5" fill="${dark}" opacity=".42" filter="url(#b4)"/>` +
    `<rect x="-120" y="-150" width="240" height="320" filter="url(#grain)" opacity=".3"/>` +
    `</g>` +
    (m.bindi
      ? `<circle cx="0" cy="-37" r="4.4" fill="#8e1226"/><circle cx="-1.2" cy="-38.4" r="1.3" fill="#fff" opacity=".4"/>`
      : '')
  )
}

function beard(m: Member): string {
  if (!m.beard) return ''
  const [w, jaw, chin] = m.face
  const lip = strands(
    150,
    31,
    (t, r) => {
      const x = (t * 2 - 1) * 35
      const y = 63 + Math.abs(x) * 0.13 + r() * 6
      return `M${n(x)},${n(y)}q${n(Math.sign(x) * 3 + r() * 2)},${n(6)} ${n(Math.sign(x) * (4 + Math.abs(x) * 0.14))},${n(10 + r() * 3)}`
    },
    m.hair,
    2.2,
    0.95
  )
  const lipShape = `<ellipse cx="0" cy="67" rx="13" ry="6.5" fill="${m.hair}" filter="url(#b2)"/><path d="M0,62 C-14,57 -32,64 -41,80 C-28,79 -12,77 0,75 C12,77 28,79 41,80 C32,64 14,57 0,62Z" fill="${m.hair}" filter="url(#b2)"/>`
  if (m.beard === 'moustache')
    return lipShape + lip + strandsOver(m, 60, (x) => [x, 64 + Math.abs(x) * 0.13, 11], 34)
  const outline =
    `M${-w * 0.97},-6 C${-w * 0.9},34 ${-46},56 -40,78 C-36,96 -24,104 0,101 C24,104 36,96 40,78 C46,56 ${w * 0.9},34 ${w * 0.97},-6 ` +
    `C${w * 1.04},50 ${jaw * 1.08},${chin - 18} 40,${chin + 24} C18,${chin + 37} -18,${chin + 37} -40,${chin + 24} C${-jaw * 1.08},${chin - 18} ${-w * 1.04},50 ${-w * 0.97},-6Z`
  return (
    `<path d="${outline}" fill="${m.hair}" filter="url(#b2)"/>` +
    `<clipPath id="bd"><path d="${outline}"/></clipPath><g clip-path="url(#bd)">` +
    strands(
      420,
      77,
      (t, r) => {
        const x = (t * 2 - 1) * w
        const y = 8 + r() * (chin + 10)
        return `M${n(x)},${n(y)}q${n(-x * 0.03 + r() * 3 - 1.5)},${n(9)} ${n(-x * 0.09)},${n(19 + r() * 7)}`
      },
      m.hairLight,
      1.1,
      0.5
    ) +
    `<ellipse cx="-34" cy="${chin - 8}" rx="28" ry="20" fill="#fff" opacity=".07" filter="url(#b7)"/></g>` +
    lipShape +
    lip
  )
}
function strandsOver(
  m: Member,
  count: number,
  at: (x: number) => [number, number, number],
  half: number
): string {
  return strands(
    count,
    12,
    (t, r) => {
      const [x, y, len] = at((t * 2 - 1) * half)
      return `M${n(x)},${n(y + r() * 4)}q${n(Math.sign(x) * 3)},${n(len * 0.6)} ${n(Math.sign(x) * 6)},${n(len)}`
    },
    m.hairLight,
    1,
    0.55
  )
}

/** Hair that lies behind the face, and then hair in front of it. */
function hair(m: Member): [string, string] {
  const [w] = m.face
  const cap = (d: string, extra: string): string =>
    `<path d="${d}" fill="${m.hair}"/><clipPath id="hc"><path d="${d}"/></clipPath><g clip-path="url(#hc)">${extra}</g>`
  const sheen = (cx: number, cy: number, rx: number, ry: number, o = 0.3): string =>
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${m.hairLight}" opacity="${o}" filter="url(#b7)"/>`
  if (m.style === 'side') {
    const d =
      `M${-w - 3},2 C${-w - 14},-60 ${-w * 0.9},-138 -14,-152 C50,-164 ${w + 6},-128 ${w + 6},-60 C${w + 7},-34 ${w + 4},-14 ${w + 1},4 ` +
      `C${w - 4},-20 ${w - 5},-44 ${w - 14},-62 C44,-92 10,-98 -26,-88 C-48,-96 ${-w + 16},-76 ${-w + 9},-54 C${-w + 5},-34 ${-w + 4},-18 ${-w - 3},2Z`
    return [
      '',
      cap(
        d,
        sheen(-30, -122, 60, 24, 0.7) +
          sheen(-w, -70, 22, 50, 0.6) +
          strands(
            230,
            5,
            (t, r) => {
              const x = -40 + t * (w + 46)
              return `M${n(-38 + r() * 10)},${n(-90 - r() * 40)}C${n(x * 0.4)},${n(-150 - r() * 10)} ${n(x)},${n(-138 + t * 30)} ${n(x + 6)},${n(-70 + t * 60 + r() * 14)}`
            },
            m.hairLight,
            1.2,
            0.55
          ) +
          strands(
            120,
            8,
            (t, r) =>
              `M${n(-36 - r() * 6)},${n(-92 - r() * 44)}C${n(-60 - t * 20)},${n(-130)} ${n(-w - 6)},${n(-90)} ${n(-w - 2 + r() * 14)},${n(-60 + t * 62)}`,
            m.hairLight,
            1.2,
            0.6
          ) +
          strands(
            70,
            15,
            (t, r) => `M${n(-30 + t * 90)},${n(-140 + r() * 20)}q20,10 ${n(30)},${n(44)}`,
            '#6b6966',
            1.1,
            0.4
          )
      )
    ]
  }
  if (m.style === 'bun') {
    const d =
      `M${-w - 5},26 C${-w - 16},-40 ${-w - 4},-136 0,-148 C${w + 4},-136 ${w + 16},-40 ${w + 5},26 C${w + 1},0 ${w - 2},-26 ${w - 10},-46 ` +
      `C${w - 26},-84 30,-106 2,-112 C-30,-106 ${-w + 26},-84 ${-w + 10},-46 C${-w + 2},-26 ${-w - 1},0 ${-w - 5},26Z`
    return [
      `<ellipse cx="6" cy="-140" rx="44" ry="30" fill="${m.hair}"/><path d="M-26,-150 q32,-18 62,4" stroke="${m.hairLight}" stroke-width="3" opacity=".4" fill="none" filter="url(#b2)"/>`,
      cap(
        d,
        sheen(-40, -96, 20, 26, 0.45) +
          sheen(44, -92, 14, 22, 0.2) +
          strands(
            130,
            21,
            (t, r) =>
              `M${n(-1)},${n(-146 + t * 36)}C${n(-40 - t * 14)},${n(-128 + t * 20)} ${n(-w - 4)},${n(-90 + t * 10)} ${n(-w - 8 + r() * 14)},${n(20 - t * 40)}`,
            m.hairLight,
            1,
            0.42
          ) +
          strands(
            130,
            22,
            (t, r) =>
              `M${n(3)},${n(-146 + t * 36)}C${n(40 + t * 14)},${n(-128 + t * 20)} ${n(w + 4)},${n(-90 + t * 10)} ${n(w + 8 - r() * 14)},${n(20 - t * 40)}`,
            m.hairLight,
            1,
            0.28
          ) +
          `<path d="M1,-148 C0,-134 1,-122 2,-111" stroke="${m.skin[1]}" stroke-width="2.4" opacity=".7" fill="none"/>` +
          strands(
            14,
            3,
            (t) =>
              `M${n(-4 - t * 6)},${n(-140 + t * 12)}C-40,-122 ${n(-w + 2)},-80 ${n(-w + 4)},${n(-30)}`,
            '#d8d2cb',
            1.3,
            0.6
          )
      )
    ]
  }
  if (m.style === 'bob') {
    const back = `<path d="M${-w - 24},96 C${-w - 34},-20 ${-w - 14},-150 0,-154 C${w + 14},-150 ${w + 34},-20 ${w + 24},96 C${w + 4},116 ${w - 20},112 ${w - 26},92 L${-w + 26},92 C${-w + 20},112 ${-w - 4},116 ${-w - 24},96Z" fill="${m.hair}"/>`
    const d =
      `M${-w - 24},96 C${-w - 34},-20 ${-w - 14},-150 0,-154 C${w + 14},-150 ${w + 34},-20 ${w + 24},96 C${w + 10},104 ${w},102 ${w - 6},92 ` +
      `C${w + 5},50 ${w + 1},10 ${w - 5},-22 C${w - 14},-66 20,-100 -26,-112 C-50,-84 ${-w + 6},-52 ${-w + 3},-20 C${-w},10 ${-w - 4},50 ${-w + 6},92 C${-w},102 ${-w - 10},104 ${-w - 24},96Z`
    return [
      back,
      cap(
        d,
        sheen(-w - 4, -40, 12, 50, 0.5) +
          sheen(30, -124, 40, 14, 0.4) +
          strands(
            150,
            41,
            (t, r) =>
              `M${n(-24 + r() * 4)},${n(-150 + t * 38)}C${n(30 + t * 20)},${n(-140 + t * 26)} ${n(w + 12)},${n(-90)} ${n(w + 20 - t * 22)},${n(98 - r() * 10)}`,
            m.hairLight,
            1.1,
            0.42
          ) +
          strands(
            110,
            42,
            (t, r) =>
              `M${n(-28 - r() * 4)},${n(-148 + t * 38)}C${n(-60)},${n(-120 + t * 20)} ${n(-w - 16)},${n(-70)} ${n(-w - 20 + t * 22)},${n(98 - r() * 10)}`,
            m.hairLight,
            1.1,
            0.5
          )
      )
    ]
  }
  if (m.style === 'turban') {
    const base = '#7c2430'
    const shape = `M${-w - 12},-28 C${-w - 30},-90 -70,-178 4,-184 C74,-182 ${w + 30},-92 ${w + 12},-28 C${w - 6},-54 40,-78 4,-98 C-36,-78 ${-w + 6},-54 ${-w - 12},-28Z`
    const fold = (a: string, o: number, width: number, color: string): string =>
      `<path d="${a}" fill="none" stroke="${color}" stroke-width="${width}" opacity="${o}" filter="url(#b2)"/>`
    let folds = ''
    for (let i = 0; i < 6; i++) {
      const k = i * 15
      folds +=
        fold(
          `M${-w - 14 + i * 3},${-34 - k * 0.8} C-60,${-88 - k * 0.75} -10,${-112 - k * 0.6} 34,${-150 - i * 3}`,
          0.6,
          4,
          '#3d0d16'
        ) +
        fold(
          `M${-w - 12 + i * 3},${-40 - k * 0.8} C-60,${-95 - k * 0.75} -10,${-119 - k * 0.6} 30,${-156 - i * 3}`,
          0.35,
          3,
          '#e08a92'
        ) +
        fold(
          `M${w + 14 - i * 3},${-34 - k * 0.8} C60,${-86 - k * 0.7} 26,${-104 - k * 0.5} 0,${-116 - k * 0.5}`,
          0.6,
          4,
          '#3d0d16'
        ) +
        fold(
          `M${w + 12 - i * 3},${-40 - k * 0.8} C60,${-92 - k * 0.7} 26,${-110 - k * 0.5} 0,${-122 - k * 0.5}`,
          0.2,
          3,
          '#e08a92'
        )
    }
    return [
      '',
      `<path d="M-30,-86 L4,-104 L38,-86 L40,-74 L4,-92 L-32,-74Z" fill="#e9dcc8"/>` +
        `<path d="${shape}" fill="${base}"/><clipPath id="hc"><path d="${shape}"/></clipPath><g clip-path="url(#hc)">` +
        `<ellipse cx="-44" cy="-130" rx="40" ry="34" fill="#c25663" opacity=".5" filter="url(#b12)"/>` +
        `<path d="M50,-190 C120,-140 120,-60 104,-20 L60,-60 C80,-100 70,-150 50,-190Z" fill="#2c0810" opacity=".6" filter="url(#b12)"/>${folds}` +
        `<rect x="-140" y="-190" width="280" height="180" filter="url(#weave)" opacity=".16"/></g>`
    ]
  }
  // bald on top, with hair around the sides
  const side = both((s) => {
    const d = `M${s * (w - 3)},4 C${s * (w + 9)},-20 ${s * (w + 9)},-66 ${s * (w - 16)},-86 C${s * (w - 14)},-62 ${s * (w - 8)},-40 ${s * (w - 9)},-20Z`
    return (
      `<path d="${d}" fill="${m.hair}" filter="url(#b2)"/>` +
      strands(
        46,
        50 + s,
        (t, r) =>
          `M${n(s * (w - 14 + r() * 12))},${n(-84 + t * 60)}q${n(s * 7)},9 ${n(s * (5 - t * 4))},${n(24 + r() * 6)}`,
        m.hairLight,
        1.3,
        0.6
      )
    )
  })
  return [
    '',
    side +
      `<ellipse cx="-24" cy="-106" rx="34" ry="11" fill="#fff" opacity=".3" filter="url(#b7)"/>`
  ]
}

export function headArt(m: Member): string {
  const [behind, front] = hair(m)
  return svg(HEAD, behind + face(m) + (m.beard === 'full' ? beard(m) : '') + front)
}

/** What lies over the moving mouth and eyes. */
export function overArt(m: Member): string {
  let out = m.beard === 'moustache' ? beard(m) : ''
  if (m.glasses) {
    const thick = m.glasses === 'dark'
    const color = thick ? '#17120f' : '#8d7a55'
    const lens = (s: number): string =>
      thick
        ? `M${s * 13},-20 L${s * 62},-22 C${s * 70},-20 ${s * 68},14 ${s * 54},19 L${s * 28},19 C${s * 14},17 ${s * 11},-8 ${s * 13},-20Z`
        : `M${s * 14},-15 C${s * 22},-21 ${s * 54},-21 ${s * 63},-14 C${s * 66},4 ${s * 60},20 ${s * 40},20 C${s * 20},20 ${s * 12},4 ${s * 14},-15Z`
    out += both(
      (s) =>
        `<path d="${lens(s)}" fill="#dfeaf0" fill-opacity=".09" stroke="#000" stroke-width="${thick ? 7 : 4}" stroke-opacity=".22" filter="url(#b2)" transform="translate(2 4)"/>` +
        `<path d="${lens(s)}" fill="none" stroke="${color}" stroke-width="${thick ? 5 : 2.4}"/>` +
        `<path d="M${s * 38 - 16},-14 l14,0 l-14,20z" fill="#fff" opacity=".13"/>` +
        `<path d="M${s * 64},-12 L${s * (m.face[0] + 2)},-9" stroke="${color}" stroke-width="${thick ? 5 : 2.4}"/>`
    )
    out += `<path d="M-13,-9 C-6,-15 6,-15 13,-9" fill="none" stroke="${color}" stroke-width="${thick ? 5 : 2.4}"/>`
  }
  return svg(HEAD, out)
}

export function bodyArt(m: Member): string {
  const [light, mid, dark] = m.skin
  const [c, shade] = m.cloth
  const [w, , chin] = m.face
  const neckY = chin - 30
  const woman = m.clothes === 'saree' || m.clothes === 'blazer'
  const wide = woman ? 172 : 204
  const neck = woman ? 38 : 48
  const shoulders =
    `M${-neck - 6},${chin + 34} C${-neck - 20},${chin + 58} ${-wide * 0.72},${chin + 60} ${-wide * 0.9},${chin + 92} C${-wide - 8},${chin + 130} ${-wide - 18},${chin + 240} ${-wide - 26},520 ` +
    `L${wide + 26},520 C${wide + 18},${chin + 240} ${wide + 8},${chin + 130} ${wide * 0.9},${chin + 92} C${wide * 0.72},${chin + 60} ${neck + 20},${chin + 58} ${neck + 6},${chin + 34}Z`
  const fold = (d: string, o = 0.5, width = 6): string =>
    `<path d="${d}" fill="none" stroke="#000" stroke-width="${width}" opacity="${o}" filter="url(#b4)"/><path d="${d}" fill="none" stroke="#fff" stroke-width="${width * 0.6}" opacity="${o * 0.22}" filter="url(#b4)" transform="translate(-6 -1)"/>`
  const top = chin + 34
  const neckPath = `M${-neck},${neckY} L${-neck - 4},${top + 14} C-30,${top + 60} 30,${top + 60} ${neck + 4},${top + 14} L${neck},${neckY}Z`
  const skinNeck =
    `<linearGradient id="nk" x1="0" x2="1"><stop offset="0" stop-color="${light}"/><stop offset=".5" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/></linearGradient>` +
    `<path d="${neckPath}" fill="url(#nk)"/><clipPath id="nc"><path d="${neckPath}"/></clipPath><g clip-path="url(#nc)">` +
    `<ellipse cx="6" cy="${chin + 8}" rx="${neck + 8}" ry="26" fill="${dark}" opacity=".85" filter="url(#b7)"/>` +
    `<path d="M-14,${chin + 22} C-10,${top + 10} -6,${top + 26} -3,${top + 40} M18,${chin + 22} C14,${top + 10} 8,${top + 26} 4,${top + 40}" stroke="${dark}" stroke-width="4" opacity=".3" fill="none" filter="url(#b4)"/></g>`
  const cloth =
    `<linearGradient id="cl" x1="0" x2="1"><stop offset="0" stop-color="${c}"/><stop offset=".45" stop-color="${c}"/><stop offset="1" stop-color="${shade}"/></linearGradient>` +
    `<path d="${shoulders}" fill="url(#cl)"/><clipPath id="sh"><path d="${shoulders}"/></clipPath>`
  const light2 = `<path d="M${-wide * 0.95},${chin + 96} C${-wide * 0.7},${chin + 66} ${-neck - 30},${chin + 62} ${-neck - 14},${chin + 50}" fill="none" stroke="#fff" stroke-width="10" opacity=".2" filter="url(#b7)"/>`
  const open = m.clothes === 'bandhgala' ? '' : skinNeck
  const arms =
    fold(
      `M${-wide * 0.66},${top + 120} C${-wide * 0.72},${top + 190} ${-wide * 0.66},${top + 260} ${-wide * 0.7},520`,
      0.6,
      9
    ) +
    fold(
      `M${wide * 0.66},${top + 120} C${wide * 0.72},${top + 190} ${wide * 0.66},${top + 260} ${wide * 0.7},520`,
      0.6,
      9
    ) +
    fold(`M${-wide * 0.9},${top + 150} q28,18 46,8`, 0.35, 5) +
    fold(`M${wide * 0.92},${top + 170} q-30,20 -50,6`, 0.35, 5)
  const weave = `<rect x="-300" y="80" width="600" height="460" filter="url(#weave)" opacity=".13"/>`
  let front: string
  if (m.clothes === 'suit' || m.clothes === 'jacket') {
    const shirt = m.clothes === 'suit' ? '#e9edf2' : m.accent
    front =
      `<path d="M${-neck - 4},${top + 6} L0,${top + 190} L${neck + 4},${top + 6} C24,${top + 44} -24,${top + 44} ${-neck - 4},${top + 6}Z" fill="${shirt}"/>` +
      `<path d="M10,${top + 40} L0,${top + 190} L${neck + 4},${top + 6}Z" fill="#5a6473" opacity=".25" filter="url(#b4)"/>` +
      (m.clothes === 'suit'
        ? `<path d="M-11,${top + 38} L11,${top + 38} L8,${top + 56} L19,${top + 170} L0,${top + 200} L-19,${top + 170} L-8,${top + 56}Z" fill="${m.accent}"/><path d="M-11,${top + 38} L11,${top + 38} L7,${top + 56} L-7,${top + 56}Z" fill="#000" opacity=".25"/><path d="M-14,${top + 96} l30,-16 M-16,${top + 126} l33,-18 M-17,${top + 156} l34,-19" stroke="#fff" stroke-width="3" opacity=".28"/>`
        : `<path d="M0,${top + 48} V${top + 190}" stroke="#8c8371" stroke-width="2"/><circle cx="0" cy="${top + 80}" r="3" fill="#8c8371"/><circle cx="0" cy="${top + 120}" r="3" fill="#8c8371"/>`) +
      both(
        (s) =>
          `<path d="M${s * (neck + 2)},${top + 2} L${s * 14},${top + 42} L${s * 30},${top + 58} L${s * (neck + 14)},${top + 16}Z" fill="${shirt}" stroke="#7d8796" stroke-opacity=".5" stroke-width="1.5"/>` +
          `<path d="M${s * (neck + 6)},${top - 2} C${s * 60},${top + 40} ${s * 44},${top + 110} 0,${top + 196} L0,${top + 214} C${s * 62},${top + 150} ${s * 96},${top + 96} ${s * 104},${top + 62} L${s * 84},${top + 52} L${s * 88},${top + 30}Z" fill="${s < 0 ? c : shade}" stroke="#000" stroke-opacity=".35" stroke-width="2"/>`
      ) +
      fold(`M2,${top + 212} C6,${top + 280} 4,${top + 330} 6,520`, 0.6, 5) +
      `<path d="M-128,${top + 150} l46,-9 l2,9 l-46,9z" fill="#fff" opacity="${m.clothes === 'suit' ? 0.75 : 0.25}"/>`
  } else if (m.clothes === 'bandhgala') {
    front =
      `<path d="M${-neck - 6},${top - 16} C-30,${top + 22} 30,${top + 22} ${neck + 6},${top - 16} L${neck + 12},${top + 14} C34,${top + 54} -34,${top + 54} ${-neck - 12},${top + 14}Z" fill="${c}" stroke="#000" stroke-opacity=".5" stroke-width="2"/>` +
      `<path d="M${-neck - 4},${top - 13} C-30,${top + 24} 30,${top + 24} ${neck + 4},${top - 13}" fill="none" stroke="#f2ede2" stroke-width="4"/>` +
      fold(`M7,${top + 44} C10,${top + 180} 8,${top + 260} 9,520`, 0.7, 4) +
      [70, 118, 166, 214, 262]
        .map(
          (y) =>
            `<circle cx="0" cy="${top + y}" r="6" fill="${m.accent}"/><circle cx="-1.6" cy="${top + y - 2}" r="2" fill="#fff" opacity=".8"/>`
        )
        .join('') +
      `<path d="M-126,${top + 132} l50,-7 l1,30 q-26,10 -49,4z" fill="none" stroke="#000" stroke-opacity=".4" stroke-width="2"/><path d="M-122,${top + 131} l12,-20 l10,17 l12,-16 l8,14" fill="#f4efe4"/>`
  } else if (m.clothes === 'blazer') {
    front =
      `<path d="M${-neck - 4},${top + 6} L0,${top + 190} L${neck + 4},${top + 6} C24,${top + 74} -24,${top + 74} ${-neck - 4},${top + 6}Z" fill="${m.accent}"/>` +
      fold(`M-14,${top + 74} q12,30 8,90`, 0.22, 4) +
      both(
        (s) =>
          `<path d="M${s * (neck + 4)},${top} C${s * 54},${top + 50} ${s * 40},${top + 120} 0,${top + 200} L0,${top + 216} C${s * 58},${top + 150} ${s * 84},${top + 100} ${s * 86},${top + 70} L${s * 66},${top + 58} L${s * 74},${top + 34}Z" fill="${s < 0 ? c : shade}" stroke="#000" stroke-opacity=".35" stroke-width="2"/>`
      ) +
      `<path d="M-30,${top + 40} C-16,${top + 66} 16,${top + 66} 30,${top + 40}" fill="none" stroke="#d8b45e" stroke-width="2.4"/><circle cx="0" cy="${top + 62}" r="5" fill="#d8b45e"/>`
  } else {
    const g = m.accent
    front =
      `<path d="M${-neck - 8},${top - 2} C-34,${top + 92} 34,${top + 92} ${neck + 8},${top - 2} L${neck},${top - 10} L${-neck},${top - 10}Z" fill="url(#nk)"/>` +
      `<path d="M-34,${top + 30} C-20,${top + 66} 20,${top + 66} 34,${top + 30}" fill="none" stroke="${g}" stroke-width="4"/><circle cx="0" cy="${top + 58}" r="7" fill="${g}"/><circle cx="-2" cy="${top + 56}" r="2.4" fill="#fff" opacity=".8"/>` +
      // the drape over her left shoulder, with its border and pleats
      `<path d="M${neck + 8},${top - 4} C${wide * 0.7},${top + 10} ${wide * 0.95},${top + 50} ${wide + 4},${top + 90} L${wide + 26},520 L-150,520 C-130,${top + 270} -30,${top + 150} ${neck - 2},${top + 40}Z" fill="${c}"/>` +
      `<path d="M${neck + 8},${top - 4} C${wide * 0.7},${top + 10} ${wide * 0.95},${top + 50} ${wide + 4},${top + 90} L${wide + 26},520 L40,520 C70,${top + 240} 90,${top + 120} ${neck + 8},${top - 4}Z" fill="${shade}" opacity=".6" filter="url(#b7)"/>` +
      [0, 1, 2, 3, 4]
        .map((i) =>
          fold(
            `M${neck + 16 + i * 20},${top + 2 + i * 9} C${30 + i * 24},${top + 130} ${-40 + i * 40},${top + 230} ${-90 + i * 60},520`,
            0.45,
            5
          )
        )
        .join('') +
      `<path d="M${neck},${top + 6} C${neck - 6},${top + 100} -60,${top + 220} -146,520" fill="none" stroke="${g}" stroke-width="13"/>` +
      `<path d="M${neck},${top + 6} C${neck - 6},${top + 100} -60,${top + 220} -146,520" fill="none" stroke="#5e1424" stroke-width="3" stroke-dasharray="5 7"/>` +
      `<g fill="${g}" opacity=".55">${Array.from({ length: 26 }, (_, i) => `<circle cx="${20 + ((i * 47) % 160)}" cy="${top + 90 + ((i * 71) % 300)}" r="2.6"/>`).join('')}</g>`
  }
  const earrings =
    m.style === 'bun'
      ? both(
          (s) =>
            `<circle cx="${s * (w + 4)}" cy="42" r="5" fill="${m.accent}"/><circle cx="${s * (w + 4)}" cy="52" r="3.4" fill="${m.accent}"/>`
        )
      : ''
  return svg(
    BODY,
    earrings +
      skinNeck +
      cloth +
      `<g clip-path="url(#sh)">${arms}${light2}</g>${open}${front}<g clip-path="url(#sh)">${weave}</g>`
  )
}

/** A high leather chair behind each member. */
function chairArt(m: Member): string {
  const w = 136
  const top = m.y - 96
  const d = `M${m.x - w},900 L${m.x - w - 6},${top + 70} C${m.x - w - 4},${top + 6} ${m.x - w + 40},${top - 14} ${m.x},${top - 20} C${m.x + w - 40},${top - 14} ${m.x + w + 4},${top + 6} ${m.x + w + 6},${top + 70} L${m.x + w},900Z`
  return (
    `<path d="${d}" fill="#000" opacity=".5" filter="url(#b12)" transform="translate(16 10)"/>` +
    `<path d="${d}" fill="#2c1a12" stroke="#8a5a34" stroke-width="10"/>` +
    `<path d="${d}" fill="#4a1f1a" transform="translate(${m.x * 0.13} ${top * 0.13 + 18}) scale(.87)"/>` +
    `<ellipse cx="${m.x - 70}" cy="${top + 90}" rx="26" ry="80" fill="#c98a72" opacity=".22" filter="url(#b20)"/>`
  )
}

export const ROOM = { w: 1920, h: 1080 }

export function wallArt(members: Member[]): string {
  const panel = (x: number, w: number): string =>
    `<rect x="${x}" y="60" width="${w}" height="560" rx="4" fill="url(#pn)" stroke="#2b160b" stroke-width="5"/>` +
    `<rect x="${x + 18}" y="80" width="${w - 36}" height="520" rx="3" fill="url(#pi)" stroke="#8a5a35" stroke-opacity=".6" stroke-width="2.5"/>`
  const grain = strands(
    90,
    91,
    (t, r) =>
      `M${n(t * 1920)},0c${n(r() * 14 - 7)},200 ${n(r() * 14 - 7)},420 ${n(r() * 10 - 5)},640`,
    '#241006',
    2,
    0.16
  )
  return svg(
    { w: 1920, h: 1080, x: 0, y: 0 },
    `<linearGradient id="pn" x2="1" y2="1"><stop stop-color="#7a4c2b"/><stop offset="1" stop-color="#4d2c17"/></linearGradient>` +
      `<linearGradient id="pi" x2=".4" y2="1"><stop stop-color="#8f5d37"/><stop offset="1" stop-color="#5a351d"/></linearGradient>` +
      `<linearGradient id="sky" y2="1" x2="0"><stop stop-color="#fff6dc"/><stop offset="1" stop-color="#cfe0dc"/></linearGradient>` +
      `<linearGradient id="cu" x2="1"><stop stop-color="#e3d3b4"/><stop offset=".5" stop-color="#b89f76"/><stop offset="1" stop-color="#dcc9a6"/></linearGradient>` +
      `<g filter="url(#b2)"><rect width="1920" height="1080" fill="#5f3a20"/>` +
      [330, 640, 950, 1260, 1570].map((x) => panel(x, 290)).join('') +
      grain +
      `<rect y="0" width="1920" height="42" fill="#3b2010"/><rect y="42" width="1920" height="9" fill="#9a6a41"/>` +
      `<rect y="640" width="1920" height="440" fill="#3a2011"/><rect y="634" width="1920" height="12" fill="#8c5c37"/>` +
      // the window that gives the light
      `<rect x="34" y="50" width="250" height="560" fill="#e9e1d2"/><rect x="52" y="68" width="214" height="524" fill="url(#sky)"/>` +
      `<path d="M52,440 C100,400 160,430 266,396 V592 H52Z" fill="#8fae8b" opacity=".8" filter="url(#b7)"/>` +
      `<path d="M159,68 V592 M52,250 H266" stroke="#e9e1d2" stroke-width="13"/>` +
      `<path d="M0,40 C44,46 60,46 80,40 C70,240 40,420 30,660 L0,660Z M318,40 C270,46 250,46 238,40 C252,240 290,420 296,660 L330,660Z" fill="url(#cu)"/>` +
      `<path d="M22,50 C26,260 14,460 10,650 M54,46 C52,240 32,440 22,650 M300,50 C296,240 312,440 316,650 M268,46 C272,240 296,440 304,650" stroke="#8a7149" stroke-width="7" opacity=".55" fill="none"/>` +
      // a clock and a framed landscape, so that the wall is a room's wall
      `<circle cx="1105" cy="150" r="47" fill="#2b180d"/><circle cx="1105" cy="150" r="39" fill="#f3ead9"/><path d="M1105,150 V121 M1105,150 L1127,160" stroke="#2b180d" stroke-width="5" stroke-linecap="round"/>` +
      `<rect x="712" y="104" width="148" height="104" fill="#c9a566"/><rect x="722" y="114" width="128" height="84" fill="#a9c3c9"/><path d="M722,176 L760,138 L790,166 L812,146 L850,180 V198 H722Z" fill="#5f7f74"/>` +
      `</g>` +
      members.map(chairArt).join('') +
      `<path d="M40,60 L300,60 L1500,1080 L300,1080Z" fill="#ffe9bd" opacity=".13" filter="url(#b20)"/>` +
      `<radialGradient id="vg" cx=".45" cy=".42" r=".75"><stop offset=".55" stop-opacity="0"/><stop offset="1" stop-opacity=".62"/></radialGradient><rect width="1920" height="1080" fill="url(#vg)"/>`
  )
}

export function tableArt(members: Member[]): string {
  const at = (m: Member): number => m.x
  const things = members
    .map((m, i) => {
      const x = at(m)
      const glass = x + (i % 2 ? -118 : 118)
      return (
        // papers, a pen, a glass of water, the microphone and the name
        `<path d="M${x - 74},838 L${x + 66},838 L${x + 84},884 L${x - 96},884Z" fill="#efe9dc"/><path d="M${x - 70},834 L${x + 60},833 L${x + 74},876 L${x - 90},877Z" fill="#fbf8f0"/>` +
        `<path d="M${x - 56},846 h92 M${x - 60},855 h110 M${x - 64},864 h84" stroke="#a49c8a" stroke-width="2"/>` +
        `<path d="M${x + 30},872 l38,-26" stroke="#23262c" stroke-width="5" stroke-linecap="round"/>` +
        `<path d="M${glass - 19},790 L${glass + 19},790 L${glass + 15},862 Q${glass},868 ${glass - 15},862Z" fill="#dbe9ec" opacity=".34"/><path d="M${glass - 17},814 L${glass + 17},814 L${glass + 14},860 Q${glass},866 ${glass - 14},860Z" fill="#bcd6dc" opacity=".42"/><ellipse cx="${glass}" cy="790" rx="19" ry="5" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="2"/><path d="M${glass - 12},798 L${glass - 9},852" stroke="#fff" stroke-width="4" opacity=".6"/>` +
        `<path d="M${x - 22},900 C${x - 24},860 ${x - 12},830 ${x - 4},800" fill="none" stroke="#17181b" stroke-width="5"/><rect x="${x - 12}" y="776" width="17" height="32" rx="8" fill="#2a2c31" transform="rotate(16 ${x - 4} 792)"/><rect x="${x - 9}" y="780" width="4" height="22" rx="2" fill="#777d88" transform="rotate(16 ${x - 4} 792)"/><ellipse cx="${x - 22}" cy="902" rx="26" ry="7" fill="#17181b"/>` +
        `<path d="M${x - 92},916 L${x + 92},916 L${x + 100},968 L${x - 100},968Z" fill="#1c1209"/><path d="M${x - 92},916 L${x + 92},916 L${x + 98},962 L${x - 98},962Z" fill="#e8d9b4"/><path d="M${x - 92},916 L${x + 92},916 L${x + 93},922 L${x - 93},922Z" fill="#fff8e2"/>` +
        `<text x="${x}" y="951" font-family="Georgia, 'Times New Roman', serif" font-size="28" font-weight="600" text-anchor="middle" fill="#2c1a0c">${m.plate}</text>`
      )
    })
    .join('')
  const grain = strands(
    70,
    61,
    (t, r) =>
      `M0,${n(830 + t * 250)}c500,${n(r() * 16 - 8)} 1200,${n(r() * 16 - 8)} 1920,${n(r() * 8 - 4)}`,
    '#1d0d05',
    2,
    0.28
  )
  return svg(
    { w: 1920, h: 1080, x: 0, y: 0 },
    `<linearGradient id="tp" x2="0" y2="1"><stop stop-color="#8d5a33"/><stop offset=".5" stop-color="#6d4122"/><stop offset="1" stop-color="#3c2110"/></linearGradient>` +
      `<path d="M0,826 C500,788 1420,788 1920,826 V1080 H0Z" fill="#000" opacity=".45" filter="url(#b12)" transform="translate(0 -14)"/>` +
      `<path d="M0,826 C500,790 1420,790 1920,826 V1080 H0Z" fill="url(#tp)"/>${grain}` +
      `<path d="M0,828 C500,792 1420,792 1920,828" fill="none" stroke="#d99f68" stroke-width="4" opacity=".7"/>` +
      `<ellipse cx="420" cy="880" rx="420" ry="34" fill="#ffe3b5" opacity=".28" filter="url(#b20)"/>` +
      members
        .map(
          (m) =>
            `<ellipse cx="${m.x}" cy="872" rx="110" ry="24" fill="#1a0c05" opacity=".35" filter="url(#b12)"/>`
        )
        .join('') +
      things +
      `<rect y="1020" width="1920" height="60" fill="#000" opacity=".25" filter="url(#b20)"/>`
  )
}
