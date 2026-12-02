import type { IslandBiomeId } from '../core/world/BiomeDefinitions';

const BIOME_ICON_BODY: Record<IslandBiomeId, string> = {
  // Turquoise sea, golden sandbar, lush green mound, swaying palm & warm sun
  tropical_atoll: `
    <rect x="0" y="0" width="24" height="15" fill="#7fd8f5"/>
    <rect x="0" y="9" width="24" height="6" fill="#a8e9fa"/>
    <rect x="18" y="2" width="4" height="4" fill="#ffe169"/>
    <rect x="19" y="3" width="2" height="2" fill="#fff5b8"/>
    <rect x="0" y="15" width="24" height="9" fill="#18a8b5"/>
    <rect x="0" y="19" width="24" height="5" fill="#0f7e94"/>
    <rect x="2" y="16" width="5" height="1" fill="#6ae8e2"/>
    <rect x="17" y="17" width="5" height="1" fill="#6ae8e2"/>
    <rect x="4" y="14" width="16" height="3" fill="#f3d284"/>
    <rect x="6" y="13" width="12" height="2" fill="#fae2a2"/>
    <rect x="6" y="11" width="11" height="3" fill="#59b84a"/>
    <rect x="8" y="10" width="7" height="2" fill="#76d45f"/>
    <rect x="11" y="7" width="2" height="5" fill="#8b5a2b"/>
    <rect x="12" y="6" width="2" height="2" fill="#9e6a36"/>
    <rect x="8" y="5" width="4" height="2" fill="#3a9d3a"/>
    <rect x="13" y="5" width="5" height="2" fill="#3a9d3a"/>
    <rect x="10" y="3" width="5" height="2" fill="#62c44e"/>
    <rect x="7" y="6" width="2" height="2" fill="#2f8532"/>
    <rect x="17" y="6" width="2" height="2" fill="#2f8532"/>
  `,

  // Cool Nordic twilight sky, deep slate fjord, steep granite cliffs & dark pines
  nordic_fjord: `
    <rect x="0" y="0" width="24" height="15" fill="#7c9cb8"/>
    <rect x="0" y="9" width="24" height="6" fill="#a4bece"/>
    <rect x="3" y="3" width="6" height="2" fill="#d8e6ef"/>
    <rect x="15" y="4" width="5" height="2" fill="#d8e6ef"/>
    <rect x="0" y="15" width="24" height="9" fill="#2b5578"/>
    <rect x="0" y="19" width="24" height="5" fill="#1e3e5c"/>
    <rect x="4" y="17" width="6" height="1" fill="#608eb0"/>
    <rect x="15" y="18" width="5" height="1" fill="#608eb0"/>
    <rect x="2" y="10" width="9" height="6" fill="#5a6b78"/>
    <rect x="4" y="8" width="6" height="3" fill="#6f808d"/>
    <rect x="13" y="11" width="9" height="5" fill="#4f606e"/>
    <rect x="15" y="9" width="5" height="3" fill="#647583"/>
    <rect x="3" y="11" width="8" height="2" fill="#4c7a52"/>
    <rect x="14" y="12" width="7" height="2" fill="#426c48"/>
    <rect x="6" y="7" width="1" height="4" fill="#5b3d28"/>
    <rect x="5" y="5" width="3" height="3" fill="#2b573b"/>
    <rect x="6" y="3" width="1" height="2" fill="#3a724d"/>
    <rect x="16" y="8" width="1" height="4" fill="#5b3d28"/>
    <rect x="15" y="6" width="3" height="3" fill="#224932"/>
    <rect x="16" y="4" width="1" height="2" fill="#336846"/>
  `,

  // Crisp alpine sky, jagged snow-capped peaks, frosted pine & glacial sea
  alpine_snowcap: `
    <rect x="0" y="0" width="24" height="15" fill="#89b8e6"/>
    <rect x="0" y="9" width="24" height="6" fill="#bad8f5"/>
    <rect x="3" y="3" width="1" height="1" fill="#ffffff"/>
    <rect x="9" y="2" width="1" height="1" fill="#ffffff"/>
    <rect x="19" y="4" width="1" height="1" fill="#ffffff"/>
    <rect x="21" y="7" width="1" height="1" fill="#ffffff"/>
    <rect x="0" y="15" width="24" height="9" fill="#3b7ca8"/>
    <rect x="0" y="19" width="24" height="5" fill="#275c85"/>
    <rect x="3" y="17" width="5" height="1" fill="#9cd2f5"/>
    <rect x="15" y="18" width="6" height="1" fill="#9cd2f5"/>
    <rect x="3" y="12" width="18" height="4" fill="#dcebf7"/>
    <rect x="5" y="9" width="8" height="4" fill="#6f879e"/>
    <rect x="6" y="6" width="6" height="4" fill="#8ca3b8"/>
    <rect x="7" y="4" width="4" height="4" fill="#f3f8fc"/>
    <rect x="8" y="3" width="2" height="2" fill="#ffffff"/>
    <rect x="11" y="10" width="8" height="3" fill="#7c93a8"/>
    <rect x="13" y="7" width="5" height="4" fill="#f0f7fc"/>
    <rect x="14" y="6" width="3" height="2" fill="#ffffff"/>
    <rect x="5" y="14" width="14" height="2" fill="#ffffff"/>
    <rect x="17" y="11" width="1" height="3" fill="#5e412c"/>
    <rect x="16" y="9" width="3" height="2" fill="#2d5f49"/>
    <rect x="17" y="8" width="1" height="1" fill="#ffffff"/>
  `,

  // Warm golden-hour sky, amber & russet hills, crimson maple tree & crisp cove
  autumn_maple: `
    <rect x="0" y="0" width="24" height="15" fill="#e8a66b"/>
    <rect x="0" y="8" width="24" height="7" fill="#f5c98e"/>
    <rect x="18" y="3" width="3" height="3" fill="#fff0b5"/>
    <rect x="0" y="15" width="24" height="9" fill="#2d7c8a"/>
    <rect x="0" y="19" width="24" height="5" fill="#1f5c6b"/>
    <rect x="3" y="17" width="5" height="1" fill="#76b8c2"/>
    <rect x="16" y="18" width="5" height="1" fill="#76b8c2"/>
    <rect x="3" y="14" width="18" height="2" fill="#c98b44"/>
    <rect x="4" y="12" width="16" height="3" fill="#d97b29"/>
    <rect x="6" y="10" width="11" height="3" fill="#e89a34"/>
    <rect x="9" y="9" width="5" height="2" fill="#f2b844"/>
    <rect x="11" y="7" width="2" height="5" fill="#6b3e26"/>
    <rect x="8" y="5" width="8" height="4" fill="#c93b24"/>
    <rect x="9" y="3" width="6" height="3" fill="#e65a28"/>
    <rect x="10" y="4" width="3" height="2" fill="#f59833"/>
    <rect x="6" y="8" width="1" height="1" fill="#e65a28"/>
    <rect x="17" y="7" width="1" height="1" fill="#f59833"/>
  `,

  // Blazing desert sky, rolling golden dunes, turquoise oasis pool & date palm
  desert_oasis: `
    <rect x="0" y="0" width="24" height="14" fill="#f0b65e"/>
    <rect x="0" y="8" width="24" height="6" fill="#f9d88c"/>
    <rect x="17" y="2" width="4" height="4" fill="#fff3b0"/>
    <rect x="18" y="3" width="2" height="2" fill="#ffffff"/>
    <rect x="0" y="14" width="24" height="10" fill="#d9a14a"/>
    <rect x="0" y="18" width="24" height="6" fill="#c48938"/>
    <rect x="2" y="12" width="11" height="4" fill="#ecc06a"/>
    <rect x="4" y="10" width="7" height="3" fill="#f5d282"/>
    <rect x="12" y="13" width="11" height="3" fill="#e2b058"/>
    <rect x="14" y="11" width="7" height="3" fill="#f0c874"/>
    <rect x="6" y="16" width="12" height="4" fill="#1fc7b3"/>
    <rect x="8" y="17" width="8" height="2" fill="#5ce8d5"/>
    <rect x="10" y="17" width="4" height="1" fill="#a8f7eb"/>
    <rect x="15" y="11" width="2" height="5" fill="#825228"/>
    <rect x="12" y="9" width="4" height="2" fill="#469e41"/>
    <rect x="16" y="9" width="4" height="2" fill="#469e41"/>
    <rect x="14" y="8" width="4" height="2" fill="#68bf54"/>
  `,

  // Smoky twilight sky, dark basalt caldera cone, glowing lava rim & cobalt sea
  volcanic_caldera: `
    <rect x="0" y="0" width="24" height="15" fill="#3a3347"/>
    <rect x="0" y="9" width="24" height="6" fill="#59475c"/>
    <rect x="11" y="2" width="3" height="2" fill="#8c8391"/>
    <rect x="13" y="4" width="2" height="2" fill="#726878"/>
    <rect x="0" y="15" width="24" height="9" fill="#1d4c7a"/>
    <rect x="0" y="19" width="24" height="5" fill="#133459"/>
    <rect x="3" y="17" width="5" height="1" fill="#487eb0"/>
    <rect x="16" y="18" width="5" height="1" fill="#487eb0"/>
    <rect x="3" y="13" width="18" height="3" fill="#3b3c45"/>
    <rect x="5" y="10" width="14" height="4" fill="#4c4d57"/>
    <rect x="7" y="7" width="10" height="4" fill="#5d5e69"/>
    <rect x="9" y="6" width="6" height="2" fill="#ff5424"/>
    <rect x="10" y="6" width="4" height="1" fill="#ffd046"/>
    <rect x="11" y="8" width="2" height="3" fill="#ff6624"/>
    <rect x="12" y="10" width="1" height="3" fill="#ff942e"/>
    <rect x="6" y="13" width="3" height="2" fill="#4d7a42"/>
  `,

  // Misty sage sky, murky teal bayou, mossy hummock, weeping willow & lily pad
  misty_swamp: `
    <rect x="0" y="0" width="24" height="15" fill="#8ca89d"/>
    <rect x="0" y="9" width="24" height="6" fill="#b4c9be"/>
    <rect x="2" y="5" width="7" height="2" fill="#d3e0d8"/>
    <rect x="15" y="6" width="6" height="2" fill="#d3e0d8"/>
    <rect x="0" y="15" width="24" height="9" fill="#3b6b5c"/>
    <rect x="0" y="19" width="24" height="5" fill="#2a5246"/>
    <rect x="4" y="17" width="4" height="2" fill="#5aa14b"/>
    <rect x="5" y="17" width="1" height="1" fill="#f08fb3"/>
    <rect x="17" y="19" width="4" height="1" fill="#639686"/>
    <rect x="5" y="13" width="14" height="3" fill="#5a7a42"/>
    <rect x="7" y="12" width="10" height="2" fill="#6f944d"/>
    <rect x="11" y="8" width="2" height="5" fill="#5e4934"/>
    <rect x="8" y="5" width="8" height="4" fill="#4b7d46"/>
    <rect x="9" y="4" width="6" height="2" fill="#659e58"/>
    <rect x="8" y="8" width="1" height="4" fill="#6ea65d"/>
    <rect x="10" y="9" width="1" height="3" fill="#588f4c"/>
    <rect x="14" y="8" width="1" height="4" fill="#6ea65d"/>
    <rect x="16" y="8" width="1" height="3" fill="#588f4c"/>
    <rect x="18" y="11" width="1" height="3" fill="#4f7539"/>
    <rect x="18" y="10" width="1" height="2" fill="#6e482b"/>
  `,
};

export function renderBiomeIcon(biomeId: IslandBiomeId, className = 'biome-icon-svg'): string {
  const body = BIOME_ICON_BODY[biomeId] ?? BIOME_ICON_BODY.tropical_atoll;
  return `<svg class="${className}" viewBox="0 0 24 24" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;
}
