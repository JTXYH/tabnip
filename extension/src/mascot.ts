import type { Motion } from './motion.js'

// Chrome copies the art into an isolated world as plain data. Never parse HTML,
// reference IDs from the host document or load an external image or font.
export type Shape = [
  tag: 'svg' | 'g' | 'circle' | 'ellipse' | 'rect' | 'path',
  attributes: Record<string, string | number>,
  ...children: Shape[],
]

const half: Shape = [
  'g',
  {},
  [
    'path',
    {
      fill: '#0041d1',
      d: 'M-.6 27.6C7.8 27.6 11.1 27 15.4 22.7C20.3 17.8 26.1 12.7 33 12.7C46.8 12.7 51.6 30.5 53.2 46.2C60 54.7 64 64.5 64 74.6C64 88.6 54.8 101.3 43 107.7C31.9 113.7 16.1 115.3 -.6 115.3Z',
    },
  ],
  [
    'path',
    {
      fill: '#fff',
      d: 'M-1 32.9C9.2 32.9 13.6 32 19 26.5C23.2 22.2 28.6 18.1 33 18.1C42.6 18.1 46.7 34.7 47.7 48.1C54.4 56.1 58.6 65.2 58.6 74.6C58.6 86.8 50.7 97.6 40.2 103.2C30.6 108.3 16.6 110.3 -1 110.3Z',
    },
  ],
  [
    'path',
    {
      fill: '#ffb0a1',
      d: 'M24 31.2C24.5 29.5 30.9 23.6 33.9 23.6C37.4 23.6 41 33.9 41 38.9C41 41.3 39.8 40.7 38 39.4C30.9 34.5 23.5 32.8 24 31.2Z',
    },
  ],
]
const face: Shape = [
  'svg',
  {
    viewBox: '0 0 160 144',
    'aria-hidden': 'true',
    class: 'tn-cat',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    fill: 'none',
  },
  [
    'g',
    { class: 'tn-head' },
    [
      'g',
      { transform: 'translate(75 1)' },
      half,
      ['g', { transform: 'scale(-1 1)' }, half],
      ['path', { fill: 'white', d: 'M-2 33H2V110H-2Z' }],
    ],
    [
      'g',
      { class: 'tn-look' },
      [
        'g',
        { class: 'tn-blink', fill: '#0041d1' },
        ['rect', { x: 54.7, y: 55.4, width: 11.5, height: 26.4, rx: 5.75 }],
        ['rect', { x: 83.8, y: 55.4, width: 11.5, height: 26.4, rx: 5.75 }],
      ],
    ],
    [
      'path',
      { class: 'tn-asleep', d: 'M48 73q7 8 15 0m23 0q8 8 15 0', stroke: '#0041d1', 'stroke-width': 5.5 },
    ],
    [
      'path',
      { class: 'tn-joy', d: 'M48 73q7-17 15 0m23 0q8-17 15 0', stroke: '#0041d1', 'stroke-width': 5.5 },
    ],
    [
      'g',
      { class: 'tn-blush', fill: '#ffb6a2' },
      ['ellipse', { cx: 40, cy: 84, rx: 8, ry: 4 }],
      ['ellipse', { cx: 110, cy: 84, rx: 8, ry: 4 }],
    ],
  ],
]
const scroll: Shape = [
  'g',
  { class: 'tn-scroll' },
  [
    'rect',
    { x: 38, y: 90, width: 92, height: 48, rx: 9, stroke: '#1358ce', 'stroke-width': 4, fill: '#fff' },
  ],
  [
    'svg',
    { x: 49, y: 97, width: 47, height: 34, overflow: 'hidden' },
    [
      'path',
      {
        class: 'tn-scrollpaper',
        d: 'M0-20h44M0-10h33M0 0h22M0 10h44M0 20h33M0 30h22M0 40h44M0 50h33M0 60h22M0 70h44',
        stroke: '#70a6fe',
        'stroke-width': 5,
        'stroke-linecap': 'round',
      },
    ],
  ],
  [
    'g',
    { class: 'tn-arrowbox' },
    [
      'path',
      {
        class: 'tn-scrollarrow',
        d: 'M111 101v25m-10-10 10 10 10-10',
        stroke: '#0041d1',
        'stroke-width': 5.6,
      },
    ],
  ],
  [
    'rect',
    {
      x: 26,
      y: 100,
      width: 25,
      height: 21,
      rx: 10,
      stroke: '#0041d1',
      'stroke-width': 4,
      fill: 'white',
    },
  ],
]
const help: Shape = [
  'g',
  { class: 'tn-help' },
  [
    'g',
    { class: 'tn-hello' },
    [
      'path',
      {
        d: 'M109 132c-18-2-25-14-20-34 5-18 16-25 30-21 15 4 21 18 15 35-4 13-11 22-25 20Z',
        fill: 'white',
        stroke: '#0041d1',
        'stroke-width': 4.5,
      },
    ],
    [
      'g',
      { fill: '#ffa28e' },
      ['path', { d: 'M101 111c0-4 7-12 12-11s10 10 7 14-19 1-19-3' }],
      ['ellipse', { cx: 101, cy: 96, rx: 4, ry: 5 }],
      ['ellipse', { cx: 112, cy: 90, rx: 4, ry: 5 }],
      ['ellipse', { cx: 123, cy: 95, rx: 4, ry: 5 }],
    ],
  ],
  [
    'g',
    { class: 'tn-badge' },
    [
      'path',
      {
        d: 'M132 5c14 0 25 8 25 22 0 13-10 21-26 21h-4l-11 7 1-12c-7-4-10-9-10-16 0-14 10-22 25-22Z',
        fill: '#ffbf4d',
        stroke: '#fff4d9',
        'stroke-width': 2,
      },
    ],
    [
      'path',
      {
        class: 'tn-question',
        d: 'M125 21c0-9 15-10 15 0 0 7-8 5-8 10m0 7v.5',
        stroke: '#744000',
        'stroke-width': 4.5,
      },
    ],
    [
      'g',
      { class: 'tn-padlock', stroke: '#744000', 'stroke-width': 4 },
      ['rect', { x: 122, y: 24, width: 20, height: 13, rx: 3 }],
      ['path', { d: 'M126 23v-4a6 6 0 0 1 12 0v4' }],
    ],
    ['path', { class: 'tn-notice', d: 'M132 15v13m0 9v.5', stroke: '#744000', 'stroke-width': 6 }],
  ],
]
const props: Record<Motion, Shape> = {
  open: [
    'g',
    { class: 'tn-open' },
    [
      'g',
      { class: 'tn-window-in' },
      [
        'rect',
        {
          x: 24,
          y: 83,
          width: 102,
          height: 55,
          rx: 10,
          fill: 'white',
          stroke: '#0041d1',
          'stroke-width': 4,
        },
      ],
      ['path', { d: 'M26 98h98', stroke: '#8ab6ff', 'stroke-width': 4 }],
      ['circle', { cx: 36, cy: 91, r: 3, fill: '#fa855d' }],
      ['circle', { cx: 46, cy: 91, r: 3, fill: '#52bba0' }],
      ['path', { d: 'M54 118h42m-11-11 11 11-11 11', stroke: '#1264fa', 'stroke-width': 6 }],
    ],
  ],
  read: [
    'g',
    { class: 'tn-read' },
    [
      'path',
      {
        d: 'M19 89q29-1 56 12 26-13 56-12v42q-32-2-56 9-24-11-56-9Z',
        fill: '#5393ff',
        stroke: '#033db3',
        'stroke-width': 4,
      },
    ],
    [
      'path',
      {
        d: 'M23 85q28 0 52 12 24-12 52-12v9q-26 1-52 12-26-11-52-12Z',
        fill: '#fff',
        stroke: '#2056b6',
        'stroke-width': 3,
      },
    ],
    ['path', { d: 'M75 106v31M36 106l17 4m-17 5 12 3', stroke: '#cbebff', 'stroke-width': 4 }],
    [
      'g',
      { class: 'tn-bookpaws', stroke: '#0041d1', 'stroke-width': 4, fill: 'white' },
      ['rect', { x: 11, y: 101, width: 24, height: 21, rx: 10 }],
      ['rect', { x: 115, y: 101, width: 24, height: 21, rx: 10 }],
    ],
  ],
  find: [
    'g',
    { class: 'tn-find tn-search-lens' },
    ['path', { d: 'M101 95l34 33', stroke: '#163888', 'stroke-width': 16 }],
    ['path', { d: 'M101 95l34 33', stroke: '#ffa242', 'stroke-width': 9 }],
    [
      'circle',
      {
        cx: 82,
        cy: 75,
        r: 29,
        stroke: '#104ccf',
        'stroke-width': 7,
        fill: '#96dcff',
        'fill-opacity': '.54',
      },
    ],
    ['path', { d: 'M64 72q1-12 14-14', stroke: '#fff', 'stroke-width': 5 }],
    [
      'ellipse',
      { cx: 121, cy: 117, rx: 13, ry: 11, fill: '#fff', stroke: '#134bd1', 'stroke-width': 4 },
    ],
  ],
  up: scroll,
  down: scroll,
  click: [
    'g',
    { class: 'tn-click' },
    ['circle', { class: 'tn-pulse', cx: 113, cy: 93, r: 18, stroke: '#fea02a', 'stroke-width': 7 }],
    [
      'g',
      { class: 'tn-point' },
      [
        'path',
        {
          d: 'M107 87l4 47 12-12 11 15 10-7-12-15 16-4Z',
          fill: '#1460ed',
          stroke: '#fff',
          'stroke-width': 4,
        },
      ],
      [
        'path',
        {
          d: 'M114 120c-4-13-22-12-25-1s8 15 17 13q11-1 8-12Z',
          fill: '#fff',
          stroke: '#0041d1',
          'stroke-width': 4,
        },
      ],
    ],
  ],
  fill: [
    'g',
    { class: 'tn-type' },
    ['path', { d: 'M23 103h104l10 32H13Z', stroke: '#0041d1', 'stroke-width': 4, fill: '#80b3ff' }],
    [
      'path',
      { d: 'M30 115h90m-94 10h98', stroke: 'white', 'stroke-width': 5, 'stroke-dasharray': '5 10' },
    ],
    [
      'g',
      { stroke: '#0041d1', 'stroke-width': 4, fill: 'white' },
      ['rect', { class: 'tn-keyleft', x: 35, y: 90, width: 27, height: 23, rx: 11 }],
      ['rect', { class: 'tn-keyright', x: 84, y: 90, width: 27, height: 23, rx: 11 }],
    ],
  ],
  select: [
    'g',
    { class: 'tn-select' },
    [
      'rect',
      {
        x: 30,
        y: 90,
        width: 91,
        height: 47,
        rx: 9,
        stroke: '#0041d1',
        'stroke-width': 4,
        fill: 'white',
      },
    ],
    ['rect', { class: 'tn-selected', x: 37, y: 95, width: 77, height: 18, rx: 6, fill: '#88bdff' }],
    ['path', { d: 'M48 104h35m-35 18h24', stroke: '#1753bc', 'stroke-width': 5 }],
    ['path', { class: 'tn-selected', d: 'M95 104l4 4 7-8', stroke: '#0849a8', 'stroke-width': 4 }],
  ],
  verify: [
    'g',
    { class: 'tn-check' },
    ['circle', { cx: 115, cy: 104, r: 28, stroke: '#1855d1', 'stroke-width': 4, fill: 'white' }],
    ['path', { class: 'tn-tick', d: 'M101 105l10 10 18-22', stroke: '#08aa80', 'stroke-width': 8 }],
  ],
  think: [
    'g',
    { class: 'tn-think', fill: '#ffc35f' },
    ['circle', { cx: 110, cy: 48, r: 4 }],
    ['circle', { cx: 126, cy: 31, r: 6 }],
    ['circle', { cx: 146, cy: 11, r: 9 }],
  ],
  idle: [
    'g',
    { class: 'tn-idle' },
    [
      'g',
      { fill: 'white', stroke: '#0041d1', 'stroke-width': 4 },
      ['rect', { x: 28, y: 99, width: 37, height: 21, rx: 11 }],
      ['rect', { x: 84, y: 99, width: 37, height: 21, rx: 11 }],
    ],
  ],
  loading: [
    'g',
    { class: 'tn-load' },
    ['circle', { cx: 117, cy: 101, r: 25, fill: '#fff', stroke: '#a3beff', 'stroke-width': 6 }],
    [
      'circle',
      {
        class: 'tn-spinner',
        cx: 117,
        cy: 101,
        r: 25,
        stroke: '#2862fc',
        'stroke-dasharray': '63 157',
        'stroke-width': 7,
      },
    ],
  ],
  login: help,
  confirm: help,
  blocked: help,
  human: [
    'g',
    { class: 'tn-human' },
    [
      'g',
      { fill: 'white', stroke: '#0041d1', 'stroke-width': 4 },
      ['rect', { x: 25, y: 99, width: 43, height: 23, rx: 12 }],
      ['rect', { x: 81, y: 99, width: 43, height: 23, rx: 12 }],
    ],
    [
      'path',
      {
        class: 'tn-snooze',
        d: 'M119 43h12l-12 12h13m-2-42h20l-20 20h21',
        stroke: '#7cb1ff',
        'stroke-width': 6,
      },
    ],
  ],
  returned: [
    'g',
    { class: 'tn-returned' },
    [
      'path',
      {
        class: 'tn-fly',
        d: 'M80 100l71-28-22 59-17-18 16-22-24 17Z',
        fill: '#478cff',
        stroke: 'white',
        'stroke-width': 4,
      },
    ],
  ],
  paused: [
    'g',
    { class: 'tn-pause' },
    ['circle', { cx: 117, cy: 101, r: 27, fill: '#ffe2a5', stroke: 'white', 'stroke-width': 4 }],
    ['path', { d: 'M110 92v18m14-18v18', stroke: '#9c5911', 'stroke-width': 7 }],
  ],
  error: [
    'g',
    { class: 'tn-error' },
    ['circle', { cx: 117, cy: 101, r: 27, fill: '#e95050', stroke: 'white', 'stroke-width': 4 }],
    ['path', { d: 'M107 91l20 20m0-20-20 20', stroke: '#fff', 'stroke-width': 7 }],
  ],
  done: [
    'g',
    { class: 'tn-done', color: '#ffb32a' },
    [
      'g',
      { class: 'tn-yay' },
      [
        'path',
        {
          d: 'M0 -7 Q.5 -1 6.5 0 Q.5 1 0 7 Q-.5 1 -6.5 0 Q-.5 -1 0 -7',
          fill: 'currentColor',
          transform: 'translate(20 34) scale(2.2)',
        },
      ],
      [
        'path',
        {
          d: 'M0 -7 Q.5 -1 6.5 0 Q.5 1 0 7 Q-.5 1 -6.5 0 Q-.5 -1 0 -7',
          fill: 'currentColor',
          transform: 'translate(137 23) scale(2.4)',
        },
      ],
    ],
    ['circle', { cx: 117, cy: 101, r: 27, fill: '#16ae81', stroke: '#fff', 'stroke-width': 4 }],
    ['path', { class: 'tn-tick', d: 'M104 101l8 9 17-19', stroke: '#fff', 'stroke-width': 7 }],
  ],
}

const css = `
  .tn-cat { display: block; width: 100%; height: 100%; overflow: visible; pointer-events: none }
  .tn-cat :is(.tn-asleep,.tn-joy,.tn-blush,.tn-question,.tn-padlock,.tn-notice) { display: none }
  [data-motion="login"] .tn-padlock,
  [data-motion="confirm"] .tn-question,
  [data-motion="blocked"] .tn-notice,
  :is([data-motion="login"],[data-motion="confirm"],[data-motion="blocked"],[data-motion="done"]) .tn-blush,
  [data-motion="human"] .tn-asleep,
  [data-motion="done"] .tn-joy { display: block }
  .tn-blink { transform-origin: 75px 69px; animation: nip-blink 4.7s infinite }
  .tn-head { transform-origin: 75px 101px; animation: nip-breathe 2.2s ease-in-out infinite }
  [data-motion="idle"] .tn-head { animation-duration: 3.4s }
  [data-motion="read"] .tn-look { animation: nip-read 1.8s infinite }
  .tn-bookpaws { animation: nip-breathe 1.8s ease-in-out infinite reverse }
  .tn-window-in { transform-origin: 76px 114px; animation: nip-open 2s ease-in-out infinite }
  .tn-search-lens { animation: nip-find 1.8s ease-in-out infinite }
  .tn-scrollarrow { animation: nip-swipe 1.25s ease-out infinite }
  .tn-scrollpaper { animation: nip-paper 1.25s ease-in-out infinite }
  [data-motion="up"] .tn-arrowbox { transform: rotate(180deg); transform-origin: 111px 114px }
  [data-motion="up"] .tn-scrollpaper { animation-direction: reverse }
  .tn-pulse { transform-origin: 113px 93px; animation: nip-pulse 1.55s ease-out infinite }
  .tn-point { animation: nip-touch 1.55s ease-in-out infinite }
  .tn-keyleft,.tn-keyright { animation: nip-key .59s ease-in-out infinite alternate }
  .tn-keyright { animation-delay: -.59s }
  .tn-selected { animation: nip-option 2.35s ease-in-out infinite }
  .tn-tick { stroke-dasharray: 49 51; animation: nip-check 1.9s ease-in-out infinite }
  .tn-think circle { animation: nip-dot 1.3s ease-in-out infinite }
  .tn-think circle:nth-child(2) { animation-delay: .15s }
  .tn-think circle:nth-child(3) { animation-delay: .3s }
  [data-motion="think"] .tn-look { transform: translate(6px,-7px) }
  .tn-spinner { transform-origin: 117px 101px; animation: nip-spin 1.05s linear infinite }
  .tn-hello { transform-origin: 109px 132px; animation: nip-wave 2.5s infinite }
  .tn-badge,.tn-snooze { animation: nip-hover 2s ease-in-out infinite }
  [data-motion="blocked"] .tn-badge { animation: nip-shake 2.7s ease-in-out infinite }
  :is([data-motion="human"],[data-motion="done"]) .tn-look { display: none }
  [data-motion="human"] .tn-head { animation: nip-rest 3.4s ease-in-out infinite }
  [data-motion="done"] .tn-head,.tn-yay { animation: nip-hop 1.9s ease-out infinite }
  [data-motion="error"] .tn-head { animation: nip-shake 2.3s ease-in-out infinite }
  .tn-fly { animation: nip-fly 1.6s ease-in-out infinite }
  @keyframes nip-breathe {50% { transform: translateY(-3px) rotate(1.7deg) }}
  @keyframes nip-blink {0%,20%,24%,83%,87%,100% { transform: scaleY(1) }22%,85% { transform: scaleY(.06) }}
  @keyframes nip-read {0%,100% { transform: translate(-6px,1px) }70% { transform: translate(7px,3px) }}
  @keyframes nip-open {0%,100% { transform: translateY(5px) scale(.78) }22%,78% { transform: scale(1) }}
  @keyframes nip-find {0%,100% { transform: translate(-30px,1px) }45%,65% { transform: translate(12px,-4px) }}
  @keyframes nip-swipe {0%,100% { transform: translateY(-4px) }50% { transform: translateY(6px) }}
  @keyframes nip-paper {0%,12% { transform: translateY(0) }75%,100% { transform: translateY(-30px) }}
  @keyframes nip-pulse {0%,22% { transform: scale(.13); opacity: 0 }24% { opacity: 1 }70%,100% { transform: scale(1.75); opacity: 0 }}
  @keyframes nip-touch {0%,55%,100% { transform: translate(7px,5px) }23% { transform: translate(-2px,-4px) }}
  @keyframes nip-key {0%,25% { transform: translateY(-5px) }72%,100% { transform: translateY(6px) }}
  @keyframes nip-option {0%,30%,92%,100% { transform: translateY(0) }45%,76% { transform: translateY(18px) }}
  @keyframes nip-check {0%,9% { stroke-dashoffset: 49 }42%,100% { stroke-dashoffset: 0 }}
  @keyframes nip-dot {0%,66%,100% { opacity: .48 }33% { opacity: 1; transform: translateY(-5px) }}
  @keyframes nip-spin {to { transform: rotate(360deg) }}
  @keyframes nip-wave {0%,53%,100% { transform: rotate(5deg) }13%,39% { transform: rotate(-11deg) translateY(-5px) }26% { transform: rotate(12deg) }}
  @keyframes nip-hover {50% { transform: translateY(-5px) }}
  @keyframes nip-rest {0%,100% { transform: translateY(7px) scaleY(.82) }50% { transform: translateY(10px) scaleY(.78) }}
  @keyframes nip-hop {0%,42%,100% { transform: translateY(5px) }20% { transform: translateY(-7px) }}
  @keyframes nip-shake {0%,35%,100% { transform: translateX(0) }8%,24% { transform: translateX(-5px) }16%,30% { transform: translateX(4px) }}
  @keyframes nip-fly {0% { transform: translate(-18px,11px); opacity: .35 }24%,72% { opacity: 1 }100% { transform: translate(9px,-31px); opacity: 0 }}

  [data-paused] .tn-cat * { animation-play-state: paused !important }
  @media (prefers-reduced-motion: reduce), (forced-colors: active) {
    .tn-cat * { animation: none !important }
  }
`

export const mascotArt = { css, face, props }

const styled = new WeakSet<Document>()

// This tiny renderer also runs inside mountStrip. executeScript serializes a
// standalone function and cannot refer to imports or an extension stylesheet.
export function createMascot(parent: HTMLElement) {
  const doc = parent.ownerDocument
  if (doc.adoptedStyleSheets && !styled.has(doc)) {
    const sheet = new doc.defaultView!.CSSStyleSheet()
    sheet.replaceSync(css)
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
    styled.add(doc)
  }
  function draw([tag, attrs, ...children]: Shape): SVGElement {
    const element = doc.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value))
    for (const child of children) element.append(draw(child))
    return element
  }
  const svg = draw(face)
  parent.append(svg)
  let last: Motion | undefined
  return {
    set(motion: Motion) {
      if (motion === last) return
      parent.dataset.motion = motion
      if (!last || props[last] !== props[motion]) {
        if (last) svg.lastElementChild!.remove()
        svg.append(draw(props[motion]))
      }
      last = motion
    },
  }
}
