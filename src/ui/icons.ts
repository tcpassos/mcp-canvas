/** The icons, as the inside of a 24 by 24 SVG drawn with a line. */
const PATHS = {
  brush: '<path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L11 16l-3.500.500L8 13Z"/><path d="M7.500 16.500c-2.500 0-3 2-3.500 3.500-.300.800-1 1-2 1 2.500 1.500 7.500 1.500 8-2.500"/>',
  eraser: '<path d="m7 21-4.300-4.300a1 1 0 0 1 0-1.400L13.300 4.700a1 1 0 0 1 1.400 0l5.600 5.600a1 1 0 0 1 0 1.400L11 21Z"/><path d="M22 21H7M5.500 12.500l6 6"/>',
  rect: '<rect x="4" y="5" width="16" height="14" rx="1.500" stroke-dasharray="3 2.500"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="9" ry="7" stroke-dasharray="3 2.500"/>',
  lasso: '<path d="M12 4c5 0 9 2.500 9 6s-4 6-9 6-9-2.500-9-6 4-6 9-6Z" stroke-dasharray="3 2.500"/><path d="M7 15.500c-1 2 0 4.500 3 5"/>',
  fill: '<path d="m19 11-8-8-8.600 8.600a2 2 0 0 0 0 2.800l5.200 5.200a2 2 0 0 0 2.800 0Z"/><path d="m5 2 5 5M2 13h15M22 20a2 2 0 1 1-4 0c0-1.600 1.700-2.400 2-4 .300 1.600 2 2.400 2 4Z"/>',
  move: '<path d="M8 13V5.500a1.500 1.500 0 0 1 3 0V11m0-6.500a1.500 1.500 0 0 1 3 0V11m0-5a1.500 1.500 0 0 1 3 0v6m0-3.500a1.500 1.500 0 0 1 3 0V15a6 6 0 0 1-6 6h-2a6 6 0 0 1-4.500-2L4 14.500a1.500 1.500 0 0 1 2.300-2Z"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  bin: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  invert: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M4 4l16 16M10 6a9 9 0 0 1 2-.300c6 0 10 6.300 10 6.300a17 17 0 0 1-3 3.600M6.500 7.500A17 17 0 0 0 2 12s4 7 10 7a9 9 0 0 0 4-1"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M6 12h12M12 6v12"/>',
  expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;
}
