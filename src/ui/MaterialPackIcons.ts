import type { MaterialPackId } from '../core/packs/MaterialPackCatalog';

const MATERIAL_PACK_ICON_BODY: Record<MaterialPackId, string> = {
  // Honey cedar planks, dark timber corner posts & warm shingle roof band
  cedar_wood: `
    <rect x="0" y="0" width="24" height="7" fill="#7c3c27"/>
    <rect x="0" y="0" width="24" height="2" fill="#9a4e34"/>
    <rect x="2" y="2" width="4" height="2" fill="#68301e"/>
    <rect x="10" y="2" width="4" height="2" fill="#68301e"/>
    <rect x="18" y="2" width="4" height="2" fill="#68301e"/>
    <rect x="0" y="4" width="24" height="2" fill="#8f4830"/>
    <rect x="0" y="6" width="24" height="2" fill="#52351d"/>
    <rect x="0" y="8" width="24" height="16" fill="#b98450"/>
    <rect x="3" y="10" width="18" height="2" fill="#cc9761"/>
    <rect x="3" y="12" width="18" height="1" fill="#8d5e34"/>
    <rect x="3" y="15" width="18" height="2" fill="#c7915b"/>
    <rect x="3" y="17" width="18" height="1" fill="#8d5e34"/>
    <rect x="3" y="20" width="18" height="2" fill="#cc9761"/>
    <rect x="3" y="22" width="18" height="1" fill="#8d5e34"/>
    <rect x="0" y="8" width="3" height="16" fill="#6e4a2b"/>
    <rect x="21" y="8" width="3" height="16" fill="#6e4a2b"/>
    <rect x="1" y="8" width="1" height="16" fill="#825935"/>
    <rect x="22" y="8" width="1" height="16" fill="#825935"/>
    <rect x="8" y="11" width="8" height="8" fill="#5c3c21"/>
    <rect x="9" y="12" width="6" height="6" fill="#ffdf8e"/>
    <rect x="11" y="12" width="2" height="6" fill="#6e4a2b"/>
    <rect x="9" y="14" width="6" height="2" fill="#6e4a2b"/>
  `,

  // Curved Mediterranean terracotta barrel tiles, sun-baked whitewash stucco & coastal-blue shutters
  whitewash_terracotta: `
    <rect x="0" y="0" width="24" height="8" fill="#b34d30"/>
    <rect x="1" y="0" width="3" height="7" fill="#d96c4a"/>
    <rect x="6" y="0" width="3" height="7" fill="#d96c4a"/>
    <rect x="11" y="0" width="3" height="7" fill="#d96c4a"/>
    <rect x="16" y="0" width="3" height="7" fill="#d96c4a"/>
    <rect x="21" y="0" width="3" height="7" fill="#d96c4a"/>
    <rect x="2" y="0" width="1" height="6" fill="#ee8d68"/>
    <rect x="7" y="0" width="1" height="6" fill="#ee8d68"/>
    <rect x="12" y="0" width="1" height="6" fill="#ee8d68"/>
    <rect x="17" y="0" width="1" height="6" fill="#ee8d68"/>
    <rect x="22" y="0" width="1" height="6" fill="#ee8d68"/>
    <rect x="0" y="7" width="24" height="1" fill="#8f3b24"/>
    <rect x="0" y="8" width="24" height="16" fill="#ece6d8"/>
    <rect x="0" y="8" width="24" height="2" fill="#dcd4c2"/>
    <rect x="2" y="12" width="3" height="2" fill="#f7f3e8"/>
    <rect x="18" y="18" width="4" height="2" fill="#e0d8c6"/>
    <rect x="7" y="11" width="10" height="9" fill="#3a6e91"/>
    <rect x="8" y="12" width="3" height="7" fill="#5998c2"/>
    <rect x="13" y="12" width="3" height="7" fill="#5998c2"/>
    <rect x="11" y="12" width="2" height="7" fill="#2c536e"/>
    <rect x="6" y="20" width="12" height="2" fill="#c96242"/>
  `,

  // Salt-bleached silver driftwood planks with knots, dark joints & pale coastal shingles
  weathered_driftwood: `
    <rect x="0" y="0" width="24" height="7" fill="#767268"/>
    <rect x="0" y="1" width="5" height="2" fill="#9a9589"/>
    <rect x="6" y="1" width="5" height="2" fill="#8d887d"/>
    <rect x="12" y="1" width="5" height="2" fill="#9a9589"/>
    <rect x="18" y="1" width="6" height="2" fill="#8d887d"/>
    <rect x="3" y="4" width="5" height="2" fill="#a8a296"/>
    <rect x="9" y="4" width="5" height="2" fill="#918c80"/>
    <rect x="15" y="4" width="6" height="2" fill="#a8a296"/>
    <rect x="0" y="7" width="24" height="1" fill="#575249"/>
    <rect x="0" y="8" width="24" height="16" fill="#a8a296"/>
    <rect x="0" y="8" width="5" height="16" fill="#b3ada0"/>
    <rect x="5" y="8" width="1" height="16" fill="#6b6459"/>
    <rect x="6" y="8" width="5" height="16" fill="#9d978b"/>
    <rect x="11" y="8" width="1" height="16" fill="#6b6459"/>
    <rect x="12" y="8" width="5" height="16" fill="#bab4a8"/>
    <rect x="17" y="8" width="1" height="16" fill="#6b6459"/>
    <rect x="18" y="8" width="6" height="16" fill="#a29c90"/>
    <rect x="2" y="13" width="2" height="3" fill="#80796d"/>
    <rect x="14" y="16" width="2" height="3" fill="#8a8377"/>
    <rect x="0" y="11" width="24" height="1" fill="#787166"/>
    <rect x="0" y="20" width="24" height="1" fill="#787166"/>
    <rect x="2" y="11" width="1" height="1" fill="#4f4a42"/>
    <rect x="8" y="11" width="1" height="1" fill="#4f4a42"/>
    <rect x="14" y="11" width="1" height="1" fill="#4f4a42"/>
    <rect x="20" y="11" width="1" height="1" fill="#4f4a42"/>
  `,

  // Carved cream ashlar limestone blocks & highland blue-slate roof
  island_limestone: `
    <rect x="0" y="0" width="24" height="7" fill="#4a5866"/>
    <rect x="0" y="1" width="7" height="2" fill="#647585"/>
    <rect x="8" y="1" width="7" height="2" fill="#586878"/>
    <rect x="16" y="1" width="8" height="2" fill="#647585"/>
    <rect x="4" y="4" width="7" height="2" fill="#6e8091"/>
    <rect x="12" y="4" width="7" height="2" fill="#5e6f80"/>
    <rect x="0" y="7" width="24" height="1" fill="#3a4552"/>
    <rect x="0" y="8" width="24" height="16" fill="#a69c84"/>
    <rect x="1" y="9" width="10" height="4" fill="#ddd4be"/>
    <rect x="1" y="9" width="10" height="1" fill="#ece4d0"/>
    <rect x="12" y="9" width="11" height="4" fill="#d3c9b0"/>
    <rect x="12" y="9" width="11" height="1" fill="#e5dcc6"/>
    <rect x="1" y="14" width="5" height="4" fill="#cfc5ac"/>
    <rect x="7" y="14" width="10" height="4" fill="#e2d9c3"/>
    <rect x="7" y="14" width="10" height="1" fill="#f0e8d5"/>
    <rect x="18" y="14" width="5" height="4" fill="#d6ccb4"/>
    <rect x="1" y="19" width="11" height="4" fill="#d8cfb8"/>
    <rect x="1" y="19" width="11" height="1" fill="#e8e0cb"/>
    <rect x="13" y="19" width="10" height="4" fill="#cfc4aa"/>
    <rect x="13" y="19" width="10" height="1" fill="#e0d6be"/>
  `,

  // Kiln-fired red clay running-bond brickwork, pale sandstone corner quoins & charcoal slate
  red_clay_brick: `
    <rect x="0" y="0" width="24" height="6" fill="#363d47"/>
    <rect x="0" y="1" width="24" height="2" fill="#4a5361"/>
    <rect x="0" y="4" width="24" height="1" fill="#434b56"/>
    <rect x="0" y="6" width="24" height="18" fill="#d5c7ab"/>
    <rect x="3" y="7" width="5" height="3" fill="#b3533e"/>
    <rect x="9" y="7" width="6" height="3" fill="#9c4432"/>
    <rect x="16" y="7" width="5" height="3" fill="#b3533e"/>
    <rect x="3" y="11" width="3" height="3" fill="#9c4432"/>
    <rect x="7" y="11" width="6" height="3" fill="#bc5c46"/>
    <rect x="14" y="11" width="7" height="3" fill="#a64a37"/>
    <rect x="3" y="15" width="6" height="3" fill="#a94f3c"/>
    <rect x="10" y="15" width="6" height="3" fill="#bc5c46"/>
    <rect x="17" y="15" width="4" height="3" fill="#994230"/>
    <rect x="3" y="19" width="4" height="4" fill="#9e4533"/>
    <rect x="8" y="19" width="6" height="4" fill="#b55640"/>
    <rect x="15" y="19" width="6" height="4" fill="#a44835"/>
    <rect x="0" y="7" width="2" height="4" fill="#e3d7be"/>
    <rect x="0" y="15" width="2" height="4" fill="#e3d7be"/>
    <rect x="22" y="11" width="2" height="4" fill="#e3d7be"/>
    <rect x="22" y="19" width="2" height="4" fill="#e3d7be"/>
  `,

  // Woven golden palm-frond thatch eaves over lashed vertical bamboo stalks with nodes
  bamboo_thatch: `
    <rect x="0" y="0" width="24" height="7" fill="#b68d46"/>
    <rect x="0" y="0" width="24" height="2" fill="#cfa459"/>
    <rect x="1" y="2" width="2" height="5" fill="#d9b164"/>
    <rect x="5" y="2" width="2" height="6" fill="#9e7634"/>
    <rect x="9" y="2" width="2" height="5" fill="#d9b164"/>
    <rect x="13" y="2" width="2" height="6" fill="#9e7634"/>
    <rect x="17" y="2" width="2" height="5" fill="#d9b164"/>
    <rect x="21" y="2" width="2" height="6" fill="#9e7634"/>
    <rect x="0" y="7" width="24" height="17" fill="#6b542a"/>
    <rect x="1" y="8" width="4" height="16" fill="#c8ab66"/>
    <rect x="2" y="8" width="1" height="16" fill="#dfc47e"/>
    <rect x="6" y="8" width="4" height="16" fill="#baa05b"/>
    <rect x="7" y="8" width="1" height="16" fill="#d4b972"/>
    <rect x="11" y="8" width="4" height="16" fill="#ccb06a"/>
    <rect x="12" y="8" width="1" height="16" fill="#e3c984"/>
    <rect x="16" y="8" width="4" height="16" fill="#baa05b"/>
    <rect x="17" y="8" width="1" height="16" fill="#d4b972"/>
    <rect x="21" y="8" width="2" height="16" fill="#c8ab66"/>
    <rect x="0" y="13" width="24" height="1" fill="#8a6d38"/>
    <rect x="0" y="19" width="24" height="1" fill="#8a6d38"/>
    <rect x="1" y="14" width="4" height="1" fill="#e8d294"/>
    <rect x="11" y="14" width="4" height="1" fill="#e8d294"/>
    <rect x="6" y="20" width="4" height="1" fill="#e8d294"/>
    <rect x="16" y="20" width="4" height="1" fill="#e8d294"/>
  `,

  // Dark shou sugi ban eaves & charred cedar frame around a warm shoji paper lattice screen
  shoji_charred_cedar: `
    <rect x="0" y="0" width="24" height="6" fill="#242930"/>
    <rect x="0" y="2" width="24" height="2" fill="#353d47"/>
    <rect x="2" y="1" width="3" height="4" fill="#46505e"/>
    <rect x="9" y="1" width="3" height="4" fill="#46505e"/>
    <rect x="16" y="1" width="3" height="4" fill="#46505e"/>
    <rect x="0" y="6" width="24" height="18" fill="#362f2c"/>
    <rect x="3" y="8" width="18" height="13" fill="#efe5cc"/>
    <rect x="4" y="9" width="16" height="11" fill="#f7eed6"/>
    <rect x="8" y="8" width="1" height="13" fill="#4a403b"/>
    <rect x="15" y="8" width="1" height="13" fill="#4a403b"/>
    <rect x="3" y="12" width="18" height="1" fill="#4a403b"/>
    <rect x="3" y="16" width="18" height="1" fill="#4a403b"/>
    <rect x="3" y="20" width="18" height="2" fill="#4a403b"/>
    <rect x="0" y="6" width="24" height="2" fill="#26211f"/>
  `,

  // Oxidized verdigris standing-seam copper roof over dark volcanic basalt stone blocks
  basalt_copper: `
    <rect x="0" y="0" width="24" height="8" fill="#3e8270"/>
    <rect x="1" y="0" width="3" height="7" fill="#59ad97"/>
    <rect x="6" y="0" width="3" height="7" fill="#4e9a86"/>
    <rect x="11" y="0" width="3" height="7" fill="#5eb39c"/>
    <rect x="16" y="0" width="3" height="7" fill="#4e9a86"/>
    <rect x="21" y="0" width="3" height="7" fill="#59ad97"/>
    <rect x="4" y="0" width="1" height="8" fill="#2b5e50"/>
    <rect x="9" y="0" width="1" height="8" fill="#2b5e50"/>
    <rect x="14" y="0" width="1" height="8" fill="#2b5e50"/>
    <rect x="19" y="0" width="1" height="8" fill="#2b5e50"/>
    <rect x="0" y="8" width="24" height="16" fill="#282b30"/>
    <rect x="1" y="9" width="9" height="4" fill="#4b4e54"/>
    <rect x="1" y="9" width="9" height="1" fill="#636770"/>
    <rect x="11" y="9" width="12" height="4" fill="#3f4248"/>
    <rect x="11" y="9" width="12" height="1" fill="#575b63"/>
    <rect x="1" y="14" width="6" height="4" fill="#40434a"/>
    <rect x="8" y="14" width="9" height="4" fill="#51555c"/>
    <rect x="8" y="14" width="9" height="1" fill="#6a6f78"/>
    <rect x="18" y="14" width="5" height="4" fill="#454850"/>
    <rect x="1" y="19" width="11" height="4" fill="#4b4e54"/>
    <rect x="1" y="19" width="11" height="1" fill="#60646d"/>
    <rect x="13" y="19" width="10" height="4" fill="#3c3f45"/>
    <rect x="13" y="19" width="10" height="1" fill="#52565e"/>
  `,

  // Falu barn-red vertical clapboard, crisp white Nordic trim & window mullions, dark pine roof
  nordic_painted: `
    <rect x="0" y="0" width="24" height="6" fill="#2d3640"/>
    <rect x="0" y="1" width="24" height="2" fill="#3f4b59"/>
    <rect x="0" y="5" width="24" height="2" fill="#eef0eb"/>
    <rect x="0" y="7" width="24" height="17" fill="#a83b32"/>
    <rect x="4" y="7" width="1" height="17" fill="#8a2c24"/>
    <rect x="8" y="7" width="1" height="17" fill="#8a2c24"/>
    <rect x="15" y="7" width="1" height="17" fill="#8a2c24"/>
    <rect x="19" y="7" width="1" height="17" fill="#8a2c24"/>
    <rect x="0" y="7" width="2" height="17" fill="#eef0eb"/>
    <rect x="22" y="7" width="2" height="17" fill="#eef0eb"/>
    <rect x="7" y="10" width="10" height="10" fill="#eef0eb"/>
    <rect x="8" y="11" width="8" height="8" fill="#567b96"/>
    <rect x="9" y="12" width="2" height="2" fill="#8ab5d4"/>
    <rect x="11" y="11" width="2" height="8" fill="#eef0eb"/>
    <rect x="8" y="14" width="8" height="2" fill="#eef0eb"/>
  `,
};

export function renderMaterialPackIcon(
  packId: MaterialPackId,
  className = 'pack-icon-svg'
): string {
  const body = MATERIAL_PACK_ICON_BODY[packId] ?? MATERIAL_PACK_ICON_BODY.cedar_wood;
  return `<svg class="${className}" viewBox="0 0 24 24" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;
}
