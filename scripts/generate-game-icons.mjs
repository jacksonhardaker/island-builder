import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const iconSet = require('@iconify-json/game-icons/icons.json');

const ICON_NAMES = [
  // Categories
  'hills',
  'paint-brush',
  'pine-tree',
  'hammer-nails',

  // Sculpt & Paint tools
  'island',
  'waves',
  'dig-dug',
  'water-drop',
  'compass',
  'high-grass',
  'sand-castle',
  'stone-block',
  'stone-path',
  'broom',

  // Flora
  'palm-tree',
  'stone-pile',
  'oak',
  'flowers',
  'reed',
  'lily-pads',
  'cherry',
  'willow-tree',

  // Buildings & Watercraft
  'house',
  'wooden-pier',
  'lantern-flame',
  'windmill',
  'lighthouse',
  'wood-canoe',
  'pagoda',
  'arch-bridge',
  'snowman',

  // Milestones & UI actions
  'sprout',
  'village',
  'lotus-flower',
  'sparkles',
  'anticlockwise-rotation',
  'clockwise-rotation',
  'speaker',
  'speaker-off',
  'padlock',
  'cancel',
  'cloud-download',
  'cloud-upload',
  'check-mark',
  'sun',
  'moon',
  'move',
  'magnifying-glass',
  'treasure-map',
  'trash-can',
  'wood-cabin',
  'wooden-door',
  'wood-beam',
  'planks',
  '3d-stairs',
  'barn',
  'hut',
];

const width = iconSet.width || 512;
const height = iconSet.height || 512;
const extracted = {};

for (const name of ICON_NAMES) {
  const entry = iconSet.icons[name];
  if (!entry) {
    throw new Error(`Icon "${name}" not found in @iconify-json/game-icons!`);
  }
  extracted[name] = entry.body;
}

const outPath = path.resolve(process.cwd(), 'src/ui/GameIcons.ts');
const tsSource = `// Auto-generated from @iconify-json/game-icons via scripts/generate-game-icons.mjs
// Bundled inline for 100% offline PWA play and crisp CSS currentColor styling.

export const GAME_ICON_BODIES = ${JSON.stringify(extracted, null, 2)} as const;

export type GameIconName = keyof typeof GAME_ICON_BODIES;

export function renderGameIcon(name: GameIconName, className = 'gi-icon'): string {
  const body = GAME_ICON_BODIES[name];
  return \`<svg class="\${className}" viewBox="0 0 ${width} ${height}" aria-hidden="true" focusable="false">\${body}</svg>\`;
}
`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, tsSource, 'utf8');
console.log(`Generated ${ICON_NAMES.length} game-icons (${(Buffer.byteLength(tsSource) / 1024).toFixed(1)} KB) -> src/ui/GameIcons.ts`);
