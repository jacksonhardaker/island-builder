import * as THREE from 'three';
import {
  DEFAULT_MATERIAL_PACK_ID,
  getMaterialPack,
  isValidMaterialPackId,
  PackVisualSpec,
} from '../../core/packs/MaterialPackCatalog';
import { AtlasTile, getAtlasTileUV } from '../textures/PixelAtlasGenerator';

interface VoxelBoxSpec {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  tileTop: AtlasTile;
  tileSide?: AtlasTile;
  tileFront?: AtlasTile;
  shade?: number;
  tint?: [number, number, number];
}

function buildCompositeBoxGeometry(boxes: VoxelBoxSpec[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (const box of boxes) {
    const x0 = box.x - box.w * 0.5;
    const x1 = box.x + box.w * 0.5;
    const y0 = box.y;
    const y1 = box.y + box.h;
    const z0 = box.z - box.d * 0.5;
    const z1 = box.z + box.d * 0.5;

    const uvTop = getAtlasTileUV(box.tileTop);
    const uvSide = getAtlasTileUV(box.tileSide ?? box.tileTop);
    const uvFront = getAtlasTileUV(box.tileFront ?? box.tileSide ?? box.tileTop);
    const s = box.shade ?? 1.0;
    const tr = box.tint ? box.tint[0] : 1.0;
    const tg = box.tint ? box.tint[1] : 1.0;
    const tb = box.tint ? box.tint[2] : 1.0;

    const pushFace = (
      p: [number, number, number, number, number, number, number, number, number, number, number, number],
      nx: number,
      ny: number,
      nz: number,
      uv: { u0: number; v0: number; u1: number; v1: number },
      topShade: number,
      botShade: number
    ) => {
      const base = positions.length / 3;
      positions.push(...p);
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      uvs.push(uv.u0, uv.v0, uv.u0, uv.v1, uv.u1, uv.v1, uv.u1, uv.v0);
      colors.push(
        topShade * tr, topShade * tg, topShade * tb,
        botShade * tr, botShade * tg, botShade * tb,
        botShade * tr, botShade * tg, botShade * tb,
        topShade * tr, topShade * tg, topShade * tb
      );
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    pushFace([x0, y1, z0, x0, y1, z1, x1, y1, z1, x1, y1, z0], 0, 1, 0, uvTop, s, s);
    pushFace([x0, y1, z1, x0, y0, z1, x1, y0, z1, x1, y1, z1], 0, 0, 1, uvFront, s * 0.97, s * 0.84);
    pushFace([x1, y1, z0, x1, y0, z0, x0, y0, z0, x0, y1, z0], 0, 0, -1, uvSide, s * 0.94, s * 0.81);
    pushFace([x1, y1, z1, x1, y0, z1, x1, y0, z0, x1, y1, z0], 1, 0, 0, uvFront, s * 0.95, s * 0.82);
    pushFace([x0, y1, z0, x0, y0, z0, x0, y0, z1, x0, y1, z1], -1, 0, 0, uvFront, s * 0.93, s * 0.8);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function buildHalfSphereGeometry(
  rx: number,
  ry: number,
  rz: number,
  centerY: number,
  tile: AtlasTile
): THREE.BufferGeometry {
  // Hemisphere with pole along +Y, then rotated +90 deg around X so the dome faces +Z (front of torso)
  const geo = new THREE.SphereGeometry(1, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
  geo.rotateX(Math.PI * 0.5);
  geo.scale(rx, ry, rz);
  geo.translate(0, centerY, 0);

  const uvTile = getAtlasTileUV(tile);
  const uvAttr = geo.attributes.uv;
  const posAttr = geo.attributes.position;
  const count = posAttr.count;
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const u = uvAttr.getX(i);
    const v = uvAttr.getY(i);
    uvAttr.setXY(
      i,
      uvTile.u0 + u * (uvTile.u1 - uvTile.u0),
      uvTile.v0 + v * (uvTile.v1 - uvTile.v0)
    );

    // Subtle vertical shading matching composite tunic meshes
    const relY = (posAttr.getY(i) - (centerY - ry)) / Math.max(0.0001, ry * 2);
    const shade = 0.88 + Math.max(0, Math.min(1, relY)) * 0.14;
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }

  uvAttr.needsUpdate = true;
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export class VoxelPrefabCatalog {
  private geometries = new Map<string, THREE.BufferGeometry>();

  constructor() {
    this.registerDefaults();
  }

  public getGeometry(prefabId: string): THREE.BufferGeometry | undefined {
    const cached = this.geometries.get(prefabId);
    if (cached) return cached;

    // Lazily build and cache parameterized modular block variants: "<baseKey>@<packId>"
    const atIdx = prefabId.indexOf('@');
    if (atIdx > 0) {
      const baseKey = prefabId.slice(0, atIdx);
      const packId = prefabId.slice(atIdx + 1);
      if (isValidMaterialPackId(packId)) {
        if (packId === DEFAULT_MATERIAL_PACK_ID) {
          return this.geometries.get(baseKey);
        }
        const pack = getMaterialPack(packId);
        const built = this.buildModularBlockGeometry(baseKey, pack.visual);
        if (built) {
          this.geometries.set(prefabId, built);
          return built;
        }
      }
    }
    return undefined;
  }

  public dispose(): void {
    for (const g of this.geometries.values()) {
      g.dispose();
    }
    this.geometries.clear();
  }

  private registerDefaults(): void {
    // 1. Coastal Palm Tree
    this.geometries.set(
      'palm_tree',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.1, z: 0, w: 0.24, h: 0.24, d: 0.24, tileTop: AtlasTile.TrunkBark, shade: 0.88 },
        { x: 0.02, y: 0.14, z: 0, w: 0.19, h: 0.34, d: 0.19, tileTop: AtlasTile.TrunkBark },
        { x: 0.06, y: 0.46, z: 0.02, w: 0.17, h: 0.34, d: 0.17, tileTop: AtlasTile.TrunkBark, shade: 0.96 },
        { x: 0.11, y: 0.78, z: 0.04, w: 0.15, h: 0.32, d: 0.15, tileTop: AtlasTile.TrunkBark, shade: 0.98 },
        { x: 0.15, y: 1.08, z: 0.05, w: 0.14, h: 0.24, d: 0.14, tileTop: AtlasTile.TrunkBark },
        { x: 0.16, y: 1.28, z: 0.05, w: 0.36, h: 0.16, d: 0.36, tileTop: AtlasTile.FoliagePalm, shade: 1.03 },
        { x: 0.48, y: 1.24, z: 0.05, w: 0.38, h: 0.12, d: 0.24, tileTop: AtlasTile.FoliagePalm },
        { x: 0.74, y: 1.14, z: 0.05, w: 0.24, h: 0.1, d: 0.2, tileTop: AtlasTile.FoliagePalm, shade: 0.94 },
        { x: -0.16, y: 1.24, z: 0.05, w: 0.38, h: 0.12, d: 0.24, tileTop: AtlasTile.FoliagePalm },
        { x: -0.42, y: 1.14, z: 0.05, w: 0.24, h: 0.1, d: 0.2, tileTop: AtlasTile.FoliagePalm, shade: 0.94 },
        { x: 0.16, y: 1.24, z: 0.37, w: 0.24, h: 0.12, d: 0.38, tileTop: AtlasTile.FoliagePalm },
        { x: 0.16, y: 1.14, z: 0.63, w: 0.2, h: 0.1, d: 0.24, tileTop: AtlasTile.FoliagePalm, shade: 0.93 },
        { x: 0.16, y: 1.24, z: -0.27, w: 0.24, h: 0.12, d: 0.38, tileTop: AtlasTile.FoliagePalm },
        { x: 0.16, y: 1.14, z: -0.53, w: 0.2, h: 0.1, d: 0.24, tileTop: AtlasTile.FoliagePalm, shade: 0.93 },
      ])
    );

    // 2. Rounded Oak Tree
    this.geometries.set(
      'oak_tree',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.12, z: 0, w: 0.3, h: 0.22, d: 0.3, tileTop: AtlasTile.TrunkBark, shade: 0.86 },
        { x: 0, y: 0.1, z: 0, w: 0.22, h: 0.48, d: 0.22, tileTop: AtlasTile.TrunkBark },
        { x: 0, y: 0.52, z: 0, w: 0.88, h: 0.38, d: 0.88, tileTop: AtlasTile.FoliageOak, shade: 0.95 },
        { x: -0.18, y: 0.68, z: 0.14, w: 0.62, h: 0.36, d: 0.62, tileTop: AtlasTile.FoliageOak, shade: 1.0 },
        { x: 0.16, y: 0.72, z: -0.12, w: 0.64, h: 0.38, d: 0.64, tileTop: AtlasTile.FoliageOak, shade: 1.02 },
        { x: 0.02, y: 0.98, z: 0.02, w: 0.54, h: 0.28, d: 0.54, tileTop: AtlasTile.FoliageOak, shade: 1.06 },
      ])
    );

    // 3. Highland Pine Tree
    this.geometries.set(
      'pine_tree',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.12, z: 0, w: 0.24, h: 0.22, d: 0.24, tileTop: AtlasTile.TrunkBark, shade: 0.86 },
        { x: 0, y: 0.1, z: 0, w: 0.18, h: 0.36, d: 0.18, tileTop: AtlasTile.TrunkBark },
        { x: 0, y: 0.38, z: 0, w: 0.86, h: 0.26, d: 0.86, tileTop: AtlasTile.FoliagePine, shade: 0.92 },
        { x: 0, y: 0.62, z: 0, w: 0.7, h: 0.26, d: 0.7, tileTop: AtlasTile.FoliagePine, shade: 0.97 },
        { x: 0, y: 0.86, z: 0, w: 0.52, h: 0.26, d: 0.52, tileTop: AtlasTile.FoliagePine, shade: 1.01 },
        { x: 0, y: 1.1, z: 0, w: 0.34, h: 0.24, d: 0.34, tileTop: AtlasTile.FoliagePine, shade: 1.05 },
        { x: 0, y: 1.32, z: 0, w: 0.16, h: 0.18, d: 0.16, tileTop: AtlasTile.FoliagePine, shade: 1.08 },
      ])
    );

    // 4. Pink Cherry Blossom Sanctuary Tree
    this.geometries.set(
      'cherry_tree',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.12, z: 0, w: 0.3, h: 0.22, d: 0.3, tileTop: AtlasTile.TimberBeam, shade: 0.88 },
        { x: -0.03, y: 0.1, z: 0, w: 0.22, h: 0.48, d: 0.22, tileTop: AtlasTile.TimberBeam },
        { x: 0.1, y: 0.48, z: 0.06, w: 0.16, h: 0.28, d: 0.16, tileTop: AtlasTile.TimberBeam },
        { x: 0, y: 0.58, z: 0, w: 0.96, h: 0.34, d: 0.96, tileTop: AtlasTile.FoliageCherry, shade: 0.97 },
        { x: 0.22, y: 0.74, z: 0.16, w: 0.68, h: 0.32, d: 0.68, tileTop: AtlasTile.FoliageCherry, shade: 1.03 },
        { x: -0.2, y: 0.78, z: -0.14, w: 0.64, h: 0.32, d: 0.64, tileTop: AtlasTile.FoliageCherry, shade: 1.01 },
        { x: 0.02, y: 1.02, z: 0.02, w: 0.52, h: 0.24, d: 0.52, tileTop: AtlasTile.FoliageCherry, shade: 1.06 },
      ])
    );

    // 5. Cascading Weeping Willow Tree
    this.geometries.set(
      'willow_tree',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.12, z: 0, w: 0.32, h: 0.24, d: 0.32, tileTop: AtlasTile.TrunkBark, shade: 0.86 },
        { x: 0, y: 0.12, z: 0, w: 0.24, h: 0.62, d: 0.24, tileTop: AtlasTile.TrunkBark },
        { x: 0, y: 0.7, z: 0, w: 0.92, h: 0.36, d: 0.92, tileTop: AtlasTile.FoliagePalm, shade: 0.98 },
        { x: 0, y: 0.98, z: 0, w: 0.62, h: 0.24, d: 0.62, tileTop: AtlasTile.FoliagePalm, shade: 1.04 },
        // Drooping willow curtains
        { x: 0.42, y: 0.28, z: 0.0, w: 0.14, h: 0.56, d: 0.74, tileTop: AtlasTile.FoliagePalm, shade: 0.91 },
        { x: -0.42, y: 0.28, z: 0.0, w: 0.14, h: 0.56, d: 0.74, tileTop: AtlasTile.FoliagePalm, shade: 0.91 },
        { x: 0.0, y: 0.28, z: 0.42, w: 0.74, h: 0.56, d: 0.14, tileTop: AtlasTile.FoliagePalm, shade: 0.93 },
        { x: 0.0, y: 0.28, z: -0.42, w: 0.74, h: 0.56, d: 0.14, tileTop: AtlasTile.FoliagePalm, shade: 0.9 },
      ])
    );

    // 6. 3D Wildflower & Berry Clump
    this.geometries.set(
      'wildflowers',
      buildCompositeBoxGeometry([
        { x: -0.06, y: -0.04, z: 0.04, w: 0.28, h: 0.16, d: 0.28, tileTop: AtlasTile.MeadowTop },
        { x: 0.1, y: -0.04, z: -0.08, w: 0.22, h: 0.12, d: 0.22, tileTop: AtlasTile.MeadowTop, shade: 0.96 },
        { x: -0.06, y: 0.12, z: 0.04, w: 0.1, h: 0.08, d: 0.1, tileTop: AtlasTile.FoliageCherry, shade: 1.06 },
        { x: 0.1, y: 0.08, z: -0.08, w: 0.09, h: 0.08, d: 0.09, tileTop: AtlasTile.SailCanvas, shade: 1.05 },
      ])
    );

    // 7. Cattail Pond Reeds
    this.geometries.set(
      'reeds',
      buildCompositeBoxGeometry([
        { x: -0.08, y: -0.15, z: 0.05, w: 0.05, h: 0.52, d: 0.05, tileTop: AtlasTile.FoliagePine },
        { x: -0.08, y: 0.34, z: 0.05, w: 0.08, h: 0.14, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: 0.07, y: -0.15, z: -0.04, w: 0.05, h: 0.44, d: 0.05, tileTop: AtlasTile.FoliageOak },
        { x: 0.07, y: 0.26, z: -0.04, w: 0.08, h: 0.12, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: 0.02, y: -0.15, z: 0.09, w: 0.05, h: 0.36, d: 0.05, tileTop: AtlasTile.FoliagePine, shade: 0.94 },
      ])
    );

    // 8. Cozy Timber & Terracotta Cottage
    this.geometries.set(
      'cottage',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.35, z: 0, w: 1.12, h: 0.48, d: 1.0, tileTop: AtlasTile.CliffTop, tileSide: AtlasTile.CliffSide },
        { x: 0, y: -0.12, z: 0.56, w: 0.36, h: 0.22, d: 0.2, tileTop: AtlasTile.CobbleTop, tileSide: AtlasTile.CliffSide },
        {
          x: 0,
          y: 0.13,
          z: 0,
          w: 0.98,
          h: 0.64,
          d: 0.86,
          tileTop: AtlasTile.CottageWall,
          tileSide: AtlasTile.CottageWall,
          tileFront: AtlasTile.CottageWindow,
        },
        { x: -0.47, y: 0.13, z: 0.41, w: 0.08, h: 0.65, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: 0.47, y: 0.13, z: 0.41, w: 0.08, h: 0.65, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: -0.47, y: 0.13, z: -0.41, w: 0.08, h: 0.65, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: 0.47, y: 0.13, z: -0.41, w: 0.08, h: 0.65, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: 0, y: 0.75, z: 0, w: 1.18, h: 0.12, d: 1.04, tileTop: AtlasTile.RoofTerracotta, shade: 0.96 },
        { x: 0, y: 0.87, z: 0, w: 0.98, h: 0.12, d: 1.0, tileTop: AtlasTile.RoofTerracotta, shade: 0.99 },
        { x: 0, y: 0.99, z: 0, w: 0.76, h: 0.12, d: 0.96, tileTop: AtlasTile.RoofTerracotta, shade: 1.02 },
        { x: 0, y: 1.11, z: 0, w: 0.52, h: 0.11, d: 0.94, tileTop: AtlasTile.RoofTerracotta, shade: 1.05 },
        { x: 0, y: 1.22, z: 0, w: 0.26, h: 0.1, d: 0.92, tileTop: AtlasTile.RoofTerracotta, shade: 1.08 },
        { x: 0.3, y: 0.85, z: -0.22, w: 0.2, h: 0.52, d: 0.2, tileTop: AtlasTile.CliffTop, tileSide: AtlasTile.CliffSide },
        { x: 0.3, y: 1.37, z: -0.22, w: 0.25, h: 0.06, d: 0.25, tileTop: AtlasTile.CliffTop, shade: 1.04 },
      ])
    );

    // 9. Waterfront Cedar Pier / Dock
    this.geometries.set(
      'wooden_pier',
      buildCompositeBoxGeometry([
        { x: 0, y: 0.04, z: 0, w: 0.68, h: 0.1, d: 1.45, tileTop: AtlasTile.WoodDeck, tileSide: AtlasTile.TimberBeam },
        { x: -0.28, y: -0.85, z: 0.58, w: 0.11, h: 1.05, d: 0.11, tileTop: AtlasTile.TimberBeam },
        { x: 0.28, y: -0.85, z: 0.58, w: 0.11, h: 1.05, d: 0.11, tileTop: AtlasTile.TimberBeam },
        { x: -0.28, y: -0.85, z: -0.58, w: 0.11, h: 1.05, d: 0.11, tileTop: AtlasTile.TimberBeam },
        { x: 0.28, y: -0.85, z: -0.58, w: 0.11, h: 1.05, d: 0.11, tileTop: AtlasTile.TimberBeam },
      ])
    );

    // 10. Auto-Path Cedar Footbridge Segment (sits over water with pilings!)
    this.geometries.set(
      'wood_bridge',
      buildCompositeBoxGeometry([
        { x: 0, y: 0.02, z: 0, w: 0.56, h: 0.08, d: 0.56, tileTop: AtlasTile.WoodDeck, tileSide: AtlasTile.TimberBeam },
        { x: -0.24, y: 0.1, z: 0, w: 0.06, h: 0.09, d: 0.56, tileTop: AtlasTile.TimberBeam },
        { x: 0.24, y: 0.1, z: 0, w: 0.06, h: 0.09, d: 0.56, tileTop: AtlasTile.TimberBeam },
        { x: -0.22, y: -0.75, z: 0, w: 0.08, h: 0.8, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: 0.22, y: -0.75, z: 0, w: 0.08, h: 0.8, d: 0.08, tileTop: AtlasTile.TimberBeam },
      ])
    );

    // 11. Warm Path Lantern
    this.geometries.set(
      'lantern',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.1, z: 0, w: 0.16, h: 0.18, d: 0.16, tileTop: AtlasTile.CliffTop },
        { x: 0, y: 0.08, z: 0, w: 0.09, h: 0.52, d: 0.09, tileTop: AtlasTile.TimberBeam },
        { x: 0.08, y: 0.56, z: 0, w: 0.24, h: 0.07, d: 0.09, tileTop: AtlasTile.TimberBeam },
        { x: 0.15, y: 0.4, z: 0, w: 0.14, h: 0.16, d: 0.14, tileTop: AtlasTile.SailCanvas, shade: 1.1 },
      ])
    );

    // 12. Bobbing Wooden Rowboat
    this.geometries.set(
      'rowboat',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.04, z: 0, w: 0.44, h: 0.14, d: 0.86, tileTop: AtlasTile.WoodDeck, tileSide: AtlasTile.TimberBeam },
        { x: 0, y: 0.02, z: 0.48, w: 0.28, h: 0.14, d: 0.16, tileTop: AtlasTile.TimberBeam },
        { x: 0, y: 0.02, z: -0.46, w: 0.34, h: 0.13, d: 0.14, tileTop: AtlasTile.TimberBeam },
        { x: 0, y: 0.08, z: 0.02, w: 0.38, h: 0.05, d: 0.14, tileTop: AtlasTile.SailCanvas },
      ])
    );

    // 13. Hilltop Windmill Tower + Separate Spinning Rotor Sails
    this.geometries.set(
      'windmill',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.35, z: 0, w: 1.08, h: 0.48, d: 1.08, tileTop: AtlasTile.CliffTop, tileSide: AtlasTile.CliffSide },
        { x: 0, y: 0.13, z: 0, w: 0.88, h: 0.52, d: 0.88, tileTop: AtlasTile.CottageWall, tileFront: AtlasTile.CottageWindow },
        { x: 0, y: 0.65, z: 0, w: 0.74, h: 0.5, d: 0.74, tileTop: AtlasTile.CottageWall, shade: 1.02 },
        { x: 0, y: 1.15, z: 0, w: 0.64, h: 0.32, d: 0.64, tileTop: AtlasTile.TimberBeam },
        { x: 0, y: 1.47, z: 0, w: 0.72, h: 0.16, d: 0.72, tileTop: AtlasTile.RoofTerracotta },
        { x: 0, y: 1.63, z: 0, w: 0.46, h: 0.15, d: 0.46, tileTop: AtlasTile.RoofTerracotta, shade: 1.05 },
      ])
    );

    this.geometries.set(
      'windmill_rotor',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.07, z: 0, w: 0.14, h: 0.14, d: 0.22, tileTop: AtlasTile.TimberBeam },
        // 4 timber spars
        { x: 0, y: -0.85, z: 0.04, w: 0.07, h: 1.7, d: 0.06, tileTop: AtlasTile.TimberBeam },
        { x: 0, y: -0.035, z: 0.04, w: 1.7, h: 0.07, d: 0.06, tileTop: AtlasTile.TimberBeam },
        // 4 woven linen sails
        { x: 0.14, y: 0.16, z: 0.06, w: 0.22, h: 0.64, d: 0.03, tileTop: AtlasTile.SailCanvas },
        { x: -0.14, y: -0.8, z: 0.06, w: 0.22, h: 0.64, d: 0.03, tileTop: AtlasTile.SailCanvas },
        { x: 0.48, y: -0.18, z: 0.06, w: 0.64, h: 0.22, d: 0.03, tileTop: AtlasTile.SailCanvas },
        { x: -0.48, y: 0.04, z: 0.06, w: 0.64, h: 0.22, d: 0.03, tileTop: AtlasTile.SailCanvas },
      ])
    );

    // 14. Striped Coastal Lighthouse
    this.geometries.set(
      'lighthouse',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.35, z: 0, w: 0.78, h: 0.5, d: 0.78, tileTop: AtlasTile.CliffSide, tileSide: AtlasTile.CliffSide, shade: 0.78 },
        { x: 0, y: 0.15, z: 0, w: 0.76, h: 0.55, d: 0.76, tileTop: AtlasTile.LighthouseStripe },
        { x: 0, y: 0.7, z: 0, w: 0.64, h: 0.55, d: 0.64, tileTop: AtlasTile.LighthouseStripe, shade: 1.02 },
        { x: 0, y: 1.25, z: 0, w: 0.54, h: 0.48, d: 0.54, tileTop: AtlasTile.LighthouseStripe, shade: 1.04 },
        // Balcony gallery + lantern posts + red cupola (beacon core rendered via lighthouse_beacon!)
        { x: 0, y: 1.73, z: 0, w: 0.7, h: 0.09, d: 0.7, tileTop: AtlasTile.CliffTop, shade: 1.04 },
        { x: -0.2, y: 1.82, z: -0.2, w: 0.05, h: 0.3, d: 0.05, tileTop: AtlasTile.TimberBeam },
        { x: 0.2, y: 1.82, z: -0.2, w: 0.05, h: 0.3, d: 0.05, tileTop: AtlasTile.TimberBeam },
        { x: -0.2, y: 1.82, z: 0.2, w: 0.05, h: 0.3, d: 0.05, tileTop: AtlasTile.TimberBeam },
        { x: 0.2, y: 1.82, z: 0.2, w: 0.05, h: 0.3, d: 0.05, tileTop: AtlasTile.TimberBeam },
        { x: 0, y: 1.83, z: 0, w: 0.38, h: 0.28, d: 0.38, tileTop: AtlasTile.SailCanvas, shade: 1.1 },
        { x: 0, y: 2.12, z: 0, w: 0.56, h: 0.12, d: 0.56, tileTop: AtlasTile.RoofTerracotta },
        { x: 0, y: 2.24, z: 0, w: 0.28, h: 0.12, d: 0.28, tileTop: AtlasTile.RoofTerracotta, shade: 1.06 },
      ])
    );

    // Glowing top lantern room prism for lighthouses (shines warmly from the top at Sunset/Dusk!)
    this.geometries.set(
      'lighthouse_beacon',
      buildCompositeBoxGeometry([
        { x: 0, y: 1.83, z: 0, w: 0.43, h: 0.28, d: 0.43, tileTop: AtlasTile.SailCanvas, shade: 1.0 },
        { x: 0, y: 1.92, z: 0, w: 0.26, h: 0.14, d: 0.26, tileTop: AtlasTile.SailCanvas, shade: 1.0 },
      ])
    );

    // 15. Sanctuary Garden Gazebo
    this.geometries.set(
      'gazebo',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.3, z: 0, w: 1.06, h: 0.42, d: 1.06, tileTop: AtlasTile.CobbleTop, tileSide: AtlasTile.CliffSide },
        { x: -0.38, y: 0.12, z: -0.38, w: 0.09, h: 0.58, d: 0.09, tileTop: AtlasTile.SailCanvas },
        { x: 0.38, y: 0.12, z: -0.38, w: 0.09, h: 0.58, d: 0.09, tileTop: AtlasTile.SailCanvas },
        { x: -0.38, y: 0.12, z: 0.38, w: 0.09, h: 0.58, d: 0.09, tileTop: AtlasTile.SailCanvas },
        { x: 0.38, y: 0.12, z: 0.38, w: 0.09, h: 0.58, d: 0.09, tileTop: AtlasTile.SailCanvas },
        { x: 0, y: 0.7, z: 0, w: 1.14, h: 0.12, d: 1.14, tileTop: AtlasTile.RoofTerracotta },
        { x: 0, y: 0.82, z: 0, w: 0.82, h: 0.12, d: 0.82, tileTop: AtlasTile.RoofTerracotta, shade: 1.03 },
        { x: 0, y: 0.94, z: 0, w: 0.44, h: 0.12, d: 0.44, tileTop: AtlasTile.RoofTerracotta, shade: 1.07 },
      ])
    );

    // 16. Coastal Stone Boulder cluster
    this.geometries.set(
      'coastal_rock',
      buildCompositeBoxGeometry([
        { x: -0.06, y: -0.08, z: 0.04, w: 0.44, h: 0.32, d: 0.4, tileTop: AtlasTile.StoneBoulder },
        { x: 0.18, y: -0.08, z: -0.08, w: 0.3, h: 0.22, d: 0.28, tileTop: AtlasTile.StoneBoulder, shade: 0.93 },
        { x: -0.2, y: -0.08, z: -0.14, w: 0.22, h: 0.16, d: 0.22, tileTop: AtlasTile.StoneBoulder, shade: 0.89 },
      ])
    );

    // 17. Floating Pond Lily Pad + Blossom
    this.geometries.set(
      'lily_pad',
      buildCompositeBoxGeometry([
        { x: 0, y: 0.0, z: 0, w: 0.34, h: 0.03, d: 0.34, tileTop: AtlasTile.LilyPad },
        { x: 0, y: 0.03, z: 0, w: 0.09, h: 0.05, d: 0.09, tileTop: AtlasTile.LilyPad, shade: 1.08 },
      ])
    );

    // 18. Miniature Circling Seagull
    this.geometries.set(
      'seagull',
      buildCompositeBoxGeometry([
        { x: 0, y: 0, z: 0, w: 0.07, h: 0.05, d: 0.18, tileTop: AtlasTile.SailCanvas },
        { x: -0.11, y: 0.02, z: 0.01, w: 0.16, h: 0.03, d: 0.08, tileTop: AtlasTile.SailCanvas, shade: 0.98 },
        { x: 0.11, y: 0.02, z: 0.01, w: 0.16, h: 0.03, d: 0.08, tileTop: AtlasTile.SailCanvas, shade: 0.98 },
      ])
    );

    this.registerModularTimberBlocks();
    this.registerAquaticAndVillagerLife();
    this.registerSeasonalAndCostumeMeshes();
  }

  private registerModularTimberBlocks(): void {
    const defaultVisual = getMaterialPack(DEFAULT_MATERIAL_PACK_ID).visual;
    const baseKeys = [
      'timber_room',
      'timber_room_upper',
      'timber_door',
      'timber_door_upper',
      'timber_arch',
      'timber_arch_upper',
      'timber_stairs',
      'timber_roof_gable',
      'timber_roof_hip',
    ];
    for (const key of baseKeys) {
      const geo = this.buildModularBlockGeometry(key, defaultVisual);
      if (geo) this.geometries.set(key, geo);
    }
    for (const upper of [false, true]) {
      for (let openMask = 0; openMask < 16; openMask++) {
        const key = upper ? `timber_deck_upper_${openMask}` : `timber_deck_${openMask}`;
        const geo = this.buildModularBlockGeometry(key, defaultVisual);
        if (geo) this.geometries.set(key, geo);
      }
    }
    // Default preview geometry alias
    this.geometries.set('timber_deck', this.geometries.get('timber_deck_0')!);
  }

  private buildModularBlockGeometry(baseKey: string, v: PackVisualSpec): THREE.BufferGeometry | undefined {
    const trimTint = v.trimTint;
    const deckTint = v.deckTint;

    if (baseKey === 'timber_room' || baseKey === 'timber_room_upper') {
      const withGroundPilings = baseKey === 'timber_room';
      const boxes: VoxelBoxSpec[] = [
        {
          x: 0,
          y: 0.02,
          z: 0,
          w: 0.48,
          h: 0.46,
          d: 0.48,
          tileTop: v.deckTile,
          tileSide: v.wallTile,
          tileFront: v.windowTile,
        },
        { x: 0, y: 0.0, z: 0, w: 0.5, h: 0.04, d: 0.5, tileTop: v.deckTile, tileSide: v.trimTile, tint: trimTint },
        { x: 0, y: 0.46, z: 0, w: 0.5, h: 0.04, d: 0.5, tileTop: v.deckTile, tileSide: v.trimTile, tint: trimTint },
        { x: -0.225, y: 0.04, z: -0.225, w: 0.05, h: 0.42, d: 0.05, tileTop: v.trimTile, tint: trimTint },
        { x: 0.225, y: 0.04, z: -0.225, w: 0.05, h: 0.42, d: 0.05, tileTop: v.trimTile, tint: trimTint },
        { x: -0.225, y: 0.04, z: 0.225, w: 0.05, h: 0.42, d: 0.05, tileTop: v.trimTile, tint: trimTint },
        { x: 0.225, y: 0.04, z: 0.225, w: 0.05, h: 0.42, d: 0.05, tileTop: v.trimTile, tint: trimTint },
      ];
      if (withGroundPilings) {
        boxes.push(
          { x: -0.2, y: -0.45, z: -0.2, w: 0.08, h: 0.45, d: 0.08, tileTop: v.trimTile, shade: 0.88, tint: trimTint },
          { x: 0.2, y: -0.45, z: -0.2, w: 0.08, h: 0.45, d: 0.08, tileTop: v.trimTile, shade: 0.88, tint: trimTint },
          { x: -0.2, y: -0.45, z: 0.2, w: 0.08, h: 0.45, d: 0.08, tileTop: v.trimTile, shade: 0.88, tint: trimTint },
          { x: 0.2, y: -0.45, z: 0.2, w: 0.08, h: 0.45, d: 0.08, tileTop: v.trimTile, shade: 0.88, tint: trimTint }
        );
      }
      return buildCompositeBoxGeometry(boxes);
    }

    if (baseKey === 'timber_door' || baseKey === 'timber_door_upper') {
      const withGroundPilings = baseKey === 'timber_door';
      const boxes: VoxelBoxSpec[] = [
        {
          x: 0,
          y: 0.02,
          z: 0,
          w: 0.48,
          h: 0.46,
          d: 0.48,
          tileTop: v.deckTile,
          tileSide: v.wallTile,
          tileFront: v.doorTile,
        },
        { x: 0, y: 0.0, z: 0, w: 0.5, h: 0.04, d: 0.5, tileTop: v.deckTile, tileSide: v.trimTile, tint: trimTint },
        { x: 0, y: 0.46, z: 0, w: 0.5, h: 0.04, d: 0.5, tileTop: v.deckTile, tileSide: v.trimTile, tint: trimTint },
        { x: 0, y: 0.0, z: 0.27, w: 0.28, h: 0.05, d: 0.08, tileTop: v.deckTile, tileSide: v.trimTile, tint: deckTint },
        { x: 0, y: 0.39, z: 0.26, w: 0.32, h: 0.04, d: 0.07, tileTop: v.trimTile, tint: trimTint },
      ];
      if (withGroundPilings) {
        boxes.push(
          { x: -0.2, y: -0.45, z: -0.2, w: 0.08, h: 0.45, d: 0.08, tileTop: v.trimTile, shade: 0.88, tint: trimTint },
          { x: 0.2, y: -0.45, z: -0.2, w: 0.08, h: 0.45, d: 0.08, tileTop: v.trimTile, shade: 0.88, tint: trimTint },
          { x: -0.2, y: -0.45, z: 0.2, w: 0.08, h: 0.45, d: 0.08, tileTop: v.trimTile, shade: 0.88, tint: trimTint },
          { x: 0.2, y: -0.45, z: 0.2, w: 0.08, h: 0.45, d: 0.08, tileTop: v.trimTile, shade: 0.88, tint: trimTint }
        );
      }
      return buildCompositeBoxGeometry(boxes);
    }

    if (baseKey === 'timber_arch' || baseKey === 'timber_arch_upper') {
      const withDeepStilts = baseKey === 'timber_arch';
      const postBottom = withDeepStilts ? -0.75 : 0.0;
      const postHeight = 0.46 - postBottom;
      return buildCompositeBoxGeometry([
        { x: 0, y: 0.44, z: 0, w: 0.5, h: 0.06, d: 0.5, tileTop: v.deckTile, tileSide: v.trimTile, tint: deckTint },
        { x: -0.21, y: postBottom, z: -0.21, w: 0.08, h: postHeight, d: 0.08, tileTop: v.trimTile, tint: trimTint },
        { x: 0.21, y: postBottom, z: -0.21, w: 0.08, h: postHeight, d: 0.08, tileTop: v.trimTile, tint: trimTint },
        { x: -0.21, y: postBottom, z: 0.21, w: 0.08, h: postHeight, d: 0.08, tileTop: v.trimTile, tint: trimTint },
        { x: 0.21, y: postBottom, z: 0.21, w: 0.08, h: postHeight, d: 0.08, tileTop: v.trimTile, tint: trimTint },
        { x: -0.13, y: 0.36, z: 0.21, w: 0.1, h: 0.08, d: 0.06, tileTop: v.trimTile, shade: 0.94, tint: trimTint },
        { x: 0.13, y: 0.36, z: 0.21, w: 0.1, h: 0.08, d: 0.06, tileTop: v.trimTile, shade: 0.94, tint: trimTint },
        { x: -0.13, y: 0.36, z: -0.21, w: 0.1, h: 0.08, d: 0.06, tileTop: v.trimTile, shade: 0.94, tint: trimTint },
        { x: 0.13, y: 0.36, z: -0.21, w: 0.1, h: 0.08, d: 0.06, tileTop: v.trimTile, shade: 0.94, tint: trimTint },
      ]);
    }

    if (baseKey === 'timber_deck' || baseKey.startsWith('timber_deck_')) {
      let upper = false;
      let openMask = 0;
      if (baseKey.startsWith('timber_deck_upper_')) {
        upper = true;
        openMask = Number(baseKey.slice('timber_deck_upper_'.length));
      } else if (baseKey !== 'timber_deck') {
        openMask = Number(baseKey.slice('timber_deck_'.length));
      }
      if (!Number.isInteger(openMask) || openMask < 0 || openMask > 15) return undefined;

      const boxes: VoxelBoxSpec[] = [
        {
          x: 0,
          y: 0.04,
          z: 0,
          w: 0.5,
          h: 0.085,
          d: 0.5,
          tileTop: v.deckTile,
          tileSide: v.trimTile,
          tint: deckTint,
        },
      ];
      if (!upper) {
        boxes.push(
          { x: -0.2, y: -0.65, z: -0.2, w: 0.07, h: 0.69, d: 0.07, tileTop: v.trimTile, shade: 0.9, tint: trimTint },
          { x: 0.2, y: -0.65, z: -0.2, w: 0.07, h: 0.69, d: 0.07, tileTop: v.trimTile, shade: 0.9, tint: trimTint },
          { x: -0.2, y: -0.65, z: 0.2, w: 0.07, h: 0.69, d: 0.07, tileTop: v.trimTile, shade: 0.9, tint: trimTint },
          { x: 0.2, y: -0.65, z: 0.2, w: 0.07, h: 0.69, d: 0.07, tileTop: v.trimTile, shade: 0.9, tint: trimTint }
        );
      }
      const openN = (openMask & 1) !== 0;
      const openE = (openMask & 2) !== 0;
      const openS = (openMask & 4) !== 0;
      const openW = (openMask & 8) !== 0;

      if (!openN) {
        boxes.push(
          { x: 0, y: 0.24, z: -0.225, w: 0.48, h: 0.035, d: 0.035, tileTop: v.trimTile, tint: trimTint },
          { x: -0.18, y: 0.125, z: -0.225, w: 0.04, h: 0.12, d: 0.04, tileTop: v.trimTile, tint: trimTint },
          { x: 0.18, y: 0.125, z: -0.225, w: 0.04, h: 0.12, d: 0.04, tileTop: v.trimTile, tint: trimTint }
        );
      }
      if (!openS) {
        boxes.push(
          { x: 0, y: 0.24, z: 0.225, w: 0.48, h: 0.035, d: 0.035, tileTop: v.trimTile, tint: trimTint },
          { x: -0.18, y: 0.125, z: 0.225, w: 0.04, h: 0.12, d: 0.04, tileTop: v.trimTile, tint: trimTint },
          { x: 0.18, y: 0.125, z: 0.225, w: 0.04, h: 0.12, d: 0.04, tileTop: v.trimTile, tint: trimTint }
        );
      }
      if (!openE) {
        boxes.push(
          { x: 0.225, y: 0.24, z: 0, w: 0.035, h: 0.035, d: 0.48, tileTop: v.trimTile, tint: trimTint },
          { x: 0.225, y: 0.125, z: -0.18, w: 0.04, h: 0.12, d: 0.04, tileTop: v.trimTile, tint: trimTint },
          { x: 0.225, y: 0.125, z: 0.18, w: 0.04, h: 0.12, d: 0.04, tileTop: v.trimTile, tint: trimTint }
        );
      }
      if (!openW) {
        boxes.push(
          { x: -0.225, y: 0.24, z: 0, w: 0.035, h: 0.035, d: 0.48, tileTop: v.trimTile, tint: trimTint },
          { x: -0.225, y: 0.125, z: -0.18, w: 0.04, h: 0.12, d: 0.04, tileTop: v.trimTile, tint: trimTint },
          { x: -0.225, y: 0.125, z: 0.18, w: 0.04, h: 0.12, d: 0.04, tileTop: v.trimTile, tint: trimTint }
        );
      }
      return buildCompositeBoxGeometry(boxes);
    }

    if (baseKey === 'timber_stairs') {
      return buildCompositeBoxGeometry([
        { x: 0, y: 0.0, z: 0.1875, w: 0.46, h: 0.125, d: 0.125, tileTop: v.deckTile, tileSide: v.trimTile, tint: deckTint },
        { x: 0, y: 0.0, z: 0.0625, w: 0.46, h: 0.25, d: 0.125, tileTop: v.deckTile, tileSide: v.trimTile, tint: deckTint },
        { x: 0, y: 0.0, z: -0.0625, w: 0.46, h: 0.375, d: 0.125, tileTop: v.deckTile, tileSide: v.trimTile, tint: deckTint },
        { x: 0, y: 0.0, z: -0.1875, w: 0.46, h: 0.5, d: 0.125, tileTop: v.deckTile, tileSide: v.trimTile, tint: deckTint },
        { x: -0.23, y: 0.14, z: 0.0, w: 0.04, h: 0.28, d: 0.48, tileTop: v.trimTile, tint: trimTint },
        { x: 0.23, y: 0.14, z: 0.0, w: 0.04, h: 0.28, d: 0.48, tileTop: v.trimTile, tint: trimTint },
      ]);
    }

    if (baseKey === 'timber_roof_gable') {
      return buildCompositeBoxGeometry([
        { x: 0, y: 0.0, z: 0, w: 0.56, h: 0.09, d: 0.5, tileTop: v.roofTile, tileFront: v.wallTile, shade: 0.96 },
        { x: 0, y: 0.09, z: 0, w: 0.44, h: 0.09, d: 0.5, tileTop: v.roofTile, tileFront: v.wallTile, shade: 0.99 },
        { x: 0, y: 0.18, z: 0, w: 0.32, h: 0.09, d: 0.5, tileTop: v.roofTile, tileFront: v.wallTile, shade: 1.02 },
        { x: 0, y: 0.27, z: 0, w: 0.2, h: 0.09, d: 0.5, tileTop: v.roofTile, tileFront: v.wallTile, shade: 1.05 },
        { x: 0, y: 0.36, z: 0, w: 0.09, h: 0.08, d: 0.5, tileTop: v.trimTile, shade: 1.06, tint: trimTint },
      ]);
    }

    if (baseKey === 'timber_roof_hip') {
      return buildCompositeBoxGeometry([
        { x: 0, y: 0.0, z: 0, w: 0.56, h: 0.09, d: 0.56, tileTop: v.roofTile, shade: 0.96 },
        { x: 0, y: 0.09, z: 0, w: 0.43, h: 0.09, d: 0.43, tileTop: v.roofTile, shade: 0.99 },
        { x: 0, y: 0.18, z: 0, w: 0.3, h: 0.09, d: 0.3, tileTop: v.roofTile, shade: 1.03 },
        { x: 0, y: 0.27, z: 0, w: 0.17, h: 0.09, d: 0.17, tileTop: v.roofTile, shade: 1.06 },
        { x: 0, y: 0.36, z: 0, w: 0.07, h: 0.09, d: 0.07, tileTop: v.trimTile, shade: 1.08, tint: trimTint },
      ]);
    }

    return undefined;
  }

  private registerAquaticAndVillagerLife(): void {
    // Shimmering shallows tropical fish (faces +Z)
    this.geometries.set(
      'fish_tropical',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.015, z: 0.015, w: 0.045, h: 0.035, d: 0.1, tileTop: AtlasTile.CoralFish, shade: 1.05 },
        { x: 0, y: -0.01, z: -0.055, w: 0.02, h: 0.045, d: 0.045, tileTop: AtlasTile.CoralFish, shade: 0.95 },
      ])
    );

    // Leaping coastal dolphin (faces +Z)
    this.geometries.set(
      'dolphin',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.04, z: 0.02, w: 0.12, h: 0.11, d: 0.36, tileTop: AtlasTile.MarineSlate },
        { x: 0, y: -0.02, z: 0.24, w: 0.07, h: 0.06, d: 0.11, tileTop: AtlasTile.MarineSlate, shade: 1.03 },
        // Dorsal fin & tail flukes
        { x: 0, y: 0.06, z: -0.02, w: 0.03, h: 0.08, d: 0.09, tileTop: AtlasTile.MarineSlate, shade: 0.92 },
        { x: 0, y: -0.02, z: -0.2, w: 0.2, h: 0.03, d: 0.08, tileTop: AtlasTile.MarineSlate, shade: 0.94 },
      ])
    );

    // Patrolling dorsal shark fin (faces +Z)
    this.geometries.set(
      'shark_fin',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.02, z: 0.02, w: 0.04, h: 0.12, d: 0.15, tileTop: AtlasTile.MarineSlate, shade: 0.9 },
        { x: 0, y: 0.09, z: -0.01, w: 0.03, h: 0.09, d: 0.09, tileTop: AtlasTile.MarineSlate, shade: 0.85 },
      ])
    );

    // Deep-sea breaching humpback whale (faces +Z)
    this.geometries.set(
      'whale_humpback',
      buildCompositeBoxGeometry([
        // Slate upper body & head
        { x: 0, y: 0.04, z: 0.12, w: 0.52, h: 0.34, d: 1.05, tileTop: AtlasTile.MarineSlate },
        { x: 0, y: 0.06, z: 0.78, w: 0.42, h: 0.24, d: 0.34, tileTop: AtlasTile.MarineSlate, shade: 1.02 },
        // Pale pleated belly
        { x: 0, y: -0.08, z: 0.18, w: 0.46, h: 0.13, d: 0.98, tileTop: AtlasTile.SailCanvas, shade: 0.98 },
        // Tail peduncle & broad flukes
        { x: 0, y: 0.05, z: -0.58, w: 0.28, h: 0.22, d: 0.42, tileTop: AtlasTile.MarineSlate, shade: 0.95 },
        { x: 0, y: 0.08, z: -0.88, w: 0.78, h: 0.06, d: 0.24, tileTop: AtlasTile.MarineSlate, shade: 0.92 },
        // Long white-edged pectoral flippers
        { x: -0.44, y: -0.02, z: 0.22, w: 0.42, h: 0.05, d: 0.18, tileTop: AtlasTile.SailCanvas },
        { x: 0.44, y: -0.02, z: 0.22, w: 0.42, h: 0.05, d: 0.18, tileTop: AtlasTile.SailCanvas },
      ])
    );

    // Complex 15-Bone Articulated Human Skeleton:
    // Pelvis -> Waist -> Chest -> Neck/Head + 3-joint Arms (Shoulder/Elbow/Wrist) + 3-joint Legs (Hip/Knee/Ankle)
    this.geometries.set(
      'villager_pelvis',
      buildCompositeBoxGeometry([
        // Hip girdle & belt (origin at hip socket plane y = 0, waist pivot sits at y = +0.028)
        { x: 0, y: -0.012, z: 0, w: 0.058, h: 0.026, d: 0.038, tileTop: AtlasTile.TimberBeam, shade: 0.88 },
        { x: 0, y: 0.012, z: 0, w: 0.056, h: 0.018, d: 0.038, tileTop: AtlasTile.VillagerCloth, shade: 0.92 },
      ])
    );

    this.geometries.set(
      'villager_chest',
      buildCompositeBoxGeometry([
        // Pivots at waist (0, 0, 0) for 3D waist bend & twist; neck sits at y = +0.086, shoulders at (±0.044, +0.076, 0)
        { x: 0, y: -0.006, z: 0, w: 0.054, h: 0.038, d: 0.038, tileTop: AtlasTile.VillagerCloth, shade: 0.95 },
        { x: 0, y: 0.03, z: 0, w: 0.068, h: 0.056, d: 0.043, tileTop: AtlasTile.VillagerCloth, shade: 1.0 },
      ])
    );

    this.geometries.set(
      'villager_head',
      buildCompositeBoxGeometry([
        // Sculpted, less-blocky rounded head (pivots at neck base 0,0,0; front face plane at z = +0.025)
        // Neutral VillagerCloth base so instanceColor tints cleanly across all skin tones!
        // Neck
        { x: 0, y: -0.003, z: 0, w: 0.022, h: 0.018, d: 0.022, tileTop: AtlasTile.VillagerCloth, shade: 0.9 },
        // Soft tapered jaw & chin
        { x: 0, y: 0.013, z: 0.001, w: 0.042, h: 0.012, d: 0.044, tileTop: AtlasTile.VillagerCloth, shade: 0.96 },
        // Core face volume
        { x: 0, y: 0.02, z: 0, w: 0.05, h: 0.04, d: 0.05, tileTop: AtlasTile.VillagerCloth, shade: 1.0 },
        // Rounded cheek/temple swell (softens box silhouette)
        { x: 0, y: 0.025, z: 0, w: 0.054, h: 0.028, d: 0.046, tileTop: AtlasTile.VillagerCloth, shade: 0.99 },
        // Rounded crown cap
        { x: 0, y: 0.056, z: -0.001, w: 0.044, h: 0.009, d: 0.044, tileTop: AtlasTile.VillagerCloth, shade: 0.98 },
        // Subtle 3D voxel nose
        { x: 0, y: 0.032, z: 0.0265, w: 0.007, h: 0.007, d: 0.006, tileTop: AtlasTile.VillagerCloth, shade: 0.93 },
        // Subtle left & right ears
        { x: -0.0275, y: 0.032, z: -0.001, w: 0.006, h: 0.012, d: 0.01, tileTop: AtlasTile.VillagerCloth, shade: 0.94 },
        { x: 0.0275, y: 0.032, z: -0.001, w: 0.006, h: 0.012, d: 0.01, tileTop: AtlasTile.VillagerCloth, shade: 0.94 },
      ])
    );

    this.geometries.set(
      'villager_hair',
      buildCompositeBoxGeometry([
        // Neutral light-base short hair with rounded crown & textured forehead bangs
        { x: 0, y: 0.056, z: -0.002, w: 0.054, h: 0.014, d: 0.054, tileTop: AtlasTile.VillagerCloth, shade: 1.0 },
        { x: 0, y: 0.068, z: -0.003, w: 0.044, h: 0.006, d: 0.044, tileTop: AtlasTile.VillagerCloth, shade: 1.02 },
        { x: 0, y: 0.032, z: -0.022, w: 0.052, h: 0.028, d: 0.014, tileTop: AtlasTile.VillagerCloth, shade: 0.93 },
        { x: -0.026, y: 0.042, z: -0.004, w: 0.007, h: 0.018, d: 0.026, tileTop: AtlasTile.VillagerCloth, shade: 0.95 },
        { x: 0.026, y: 0.042, z: -0.004, w: 0.007, h: 0.018, d: 0.026, tileTop: AtlasTile.VillagerCloth, shade: 0.95 },
        // Soft asymmetric bangs so hairline isn't a hard straight cutoff
        { x: -0.01, y: 0.051, z: 0.023, w: 0.024, h: 0.009, d: 0.009, tileTop: AtlasTile.VillagerCloth, shade: 0.97 },
        { x: 0.014, y: 0.053, z: 0.023, w: 0.018, h: 0.007, d: 0.008, tileTop: AtlasTile.VillagerCloth, shade: 0.99 },
      ])
    );

    this.geometries.set(
      'villager_hair_long',
      buildCompositeBoxGeometry([
        // Longer shoulder-framing hair with soft back cascade & side-parted fringe for female residents
        { x: 0, y: 0.056, z: -0.003, w: 0.056, h: 0.015, d: 0.056, tileTop: AtlasTile.VillagerCloth, shade: 1.0 },
        { x: 0, y: 0.069, z: -0.003, w: 0.046, h: 0.006, d: 0.046, tileTop: AtlasTile.VillagerCloth, shade: 1.02 },
        { x: 0, y: 0.012, z: -0.023, w: 0.056, h: 0.052, d: 0.017, tileTop: AtlasTile.VillagerCloth, shade: 0.94 },
        { x: 0, y: 0.004, z: -0.022, w: 0.046, h: 0.012, d: 0.014, tileTop: AtlasTile.VillagerCloth, shade: 0.91 },
        { x: -0.027, y: 0.02, z: 0.003, w: 0.011, h: 0.042, d: 0.026, tileTop: AtlasTile.VillagerCloth, shade: 0.96 },
        { x: 0.027, y: 0.02, z: 0.003, w: 0.011, h: 0.042, d: 0.026, tileTop: AtlasTile.VillagerCloth, shade: 0.96 },
        // Soft parted bangs
        { x: -0.012, y: 0.051, z: 0.023, w: 0.022, h: 0.009, d: 0.009, tileTop: AtlasTile.VillagerCloth, shade: 0.98 },
        { x: 0.014, y: 0.052, z: 0.023, w: 0.018, h: 0.008, d: 0.008, tileTop: AtlasTile.VillagerCloth, shade: 0.99 },
      ])
    );

    this.geometries.set(
      'villager_hair_tuft',
      buildCompositeBoxGeometry([
        // Cute little curl tuft on top of baby/toddler heads
        { x: 0, y: 0.062, z: 0.004, w: 0.014, h: 0.01, d: 0.012, tileTop: AtlasTile.VillagerCloth, shade: 1.02 },
        { x: 0.005, y: 0.069, z: 0.006, w: 0.009, h: 0.007, d: 0.009, tileTop: AtlasTile.VillagerCloth, shade: 1.05 },
      ])
    );

    this.geometries.set(
      'villager_beard',
      buildCompositeBoxGeometry([
        // Soft mustache & chin beard for elderly males and bearded adult males (tinted to hairColorHex)
        { x: 0, y: 0.025, z: 0.026, w: 0.024, h: 0.006, d: 0.006, tileTop: AtlasTile.VillagerCloth, shade: 0.98 },
        { x: 0, y: 0.012, z: 0.023, w: 0.028, h: 0.014, d: 0.01, tileTop: AtlasTile.VillagerCloth, shade: 0.93 },
        { x: 0, y: 0.007, z: 0.022, w: 0.018, h: 0.006, d: 0.008, tileTop: AtlasTile.VillagerCloth, shade: 0.9 },
      ])
    );

    this.geometries.set(
      'villager_glasses',
      buildCompositeBoxGeometry([
        // Delicate warm-bronze spectacles for elders
        { x: 0, y: 0.042, z: 0.0275, w: 0.008, h: 0.0024, d: 0.0028, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        // Left rim
        { x: -0.0115, y: 0.0462, z: 0.0275, w: 0.015, h: 0.0022, d: 0.0028, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        { x: -0.0115, y: 0.0365, z: 0.0275, w: 0.015, h: 0.0022, d: 0.0028, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        { x: -0.0185, y: 0.037, z: 0.0275, w: 0.0022, h: 0.0108, d: 0.0028, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        { x: -0.0045, y: 0.037, z: 0.0275, w: 0.0022, h: 0.0108, d: 0.0028, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        // Right rim
        { x: 0.0115, y: 0.0462, z: 0.0275, w: 0.015, h: 0.0022, d: 0.0028, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        { x: 0.0115, y: 0.0365, z: 0.0275, w: 0.015, h: 0.0022, d: 0.0028, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        { x: 0.0185, y: 0.037, z: 0.0275, w: 0.0022, h: 0.0108, d: 0.0028, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        { x: 0.0045, y: 0.037, z: 0.0275, w: 0.0022, h: 0.0108, d: 0.0028, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        // Temple arms
        { x: -0.026, y: 0.042, z: 0.012, w: 0.0022, h: 0.0024, d: 0.027, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
        { x: 0.026, y: 0.042, z: 0.012, w: 0.0022, h: 0.0024, d: 0.027, tileTop: AtlasTile.SailCanvas, tint: [0.42, 0.34, 0.24] },
      ])
    );

    this.geometries.set(
      'villager_pacifier',
      buildCompositeBoxGeometry([
        // Cute pastel pacifier for babies
        { x: 0, y: 0.02, z: 0.0272, w: 0.014, h: 0.009, d: 0.004, tileTop: AtlasTile.SailCanvas, tint: [0.96, 0.84, 0.42] },
        { x: 0, y: 0.0215, z: 0.0302, w: 0.007, h: 0.006, d: 0.005, tileTop: AtlasTile.SailCanvas, tint: [1.0, 0.96, 0.88] },
      ])
    );

    this.geometries.set(
      'villager_belly',
      buildHalfSphereGeometry(0.032, 0.03, 0.044, 0.024, AtlasTile.VillagerCloth)
    );

    this.geometries.set(
      'villager_spirit',
      buildCompositeBoxGeometry([
        // Subtle luminous floating spirit wisp when an elder peacefully passes away
        { x: 0, y: 0.0, z: 0, w: 0.042, h: 0.042, d: 0.042, tileTop: AtlasTile.SailCanvas, shade: 1.0 },
        { x: 0, y: -0.026, z: 0, w: 0.024, h: 0.026, d: 0.024, tileTop: AtlasTile.SailCanvas, shade: 0.92 },
        { x: 0, y: 0.038, z: 0, w: 0.018, h: 0.018, d: 0.018, tileTop: AtlasTile.SailCanvas, shade: 1.0 },
      ])
    );

    this.geometries.set(
      'villager_cane',
      buildCompositeBoxGeometry([
        // Pivots at elderly right-hand grip (0, 0, 0); hooked handle + slim oak shaft reaching down to ground
        { x: 0, y: 0.002, z: -0.006, w: 0.01, h: 0.01, d: 0.024, tileTop: AtlasTile.TimberBeam, shade: 0.82 },
        { x: 0, y: -0.006, z: -0.016, w: 0.009, h: 0.014, d: 0.009, tileTop: AtlasTile.TimberBeam, shade: 0.78 },
        { x: 0, y: -0.145, z: 0.003, w: 0.009, h: 0.152, d: 0.009, tileTop: AtlasTile.TimberBeam, shade: 0.86 },
      ])
    );

    // 3-Joint Leg Segments: Hip -> Thigh (len 0.056) -> Knee -> Shin (len 0.052) -> Ankle -> Foot (sole -0.016)
    this.geometries.set(
      'villager_thigh',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.03, z: 0, w: 0.024, h: 0.036, d: 0.026, tileTop: AtlasTile.TimberBeam, shade: 0.94 },
        { x: 0, y: -0.058, z: 0, w: 0.021, h: 0.032, d: 0.023, tileTop: AtlasTile.TimberBeam, shade: 0.9 },
      ])
    );

    this.geometries.set(
      'villager_shin',
      buildCompositeBoxGeometry([
        // Knee joint overlap cap + slender calf down to ankle at y = -0.052 (tinted to skinToneHex)
        { x: 0, y: -0.026, z: 0, w: 0.02, h: 0.032, d: 0.021, tileTop: AtlasTile.VillagerCloth, shade: 0.96 },
        { x: 0, y: -0.052, z: 0, w: 0.017, h: 0.028, d: 0.018, tileTop: AtlasTile.VillagerCloth, shade: 0.93 },
      ])
    );

    this.geometries.set(
      'villager_foot',
      buildCompositeBoxGeometry([
        // Pivots at ankle (0, 0, 0); shoe extends forward (+Z) with sole at y = -0.016
        { x: 0, y: -0.016, z: 0.008, w: 0.022, h: 0.019, d: 0.038, tileTop: AtlasTile.TimberBeam, shade: 0.72 },
      ])
    );

    // 3-Joint Arm Segments: Shoulder -> UpperArm (len 0.046) -> Elbow -> Forearm (len 0.042) -> Wrist -> Hand (len 0.020)
    this.geometries.set(
      'villager_upper_arm',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.046, z: 0, w: 0.021, h: 0.052, d: 0.022, tileTop: AtlasTile.VillagerCloth, shade: 0.96 },
      ])
    );

    this.geometries.set(
      'villager_forearm',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.022, z: 0, w: 0.018, h: 0.026, d: 0.019, tileTop: AtlasTile.VillagerCloth, shade: 0.92 },
        { x: 0, y: -0.043, z: 0, w: 0.016, h: 0.024, d: 0.017, tileTop: AtlasTile.VillagerSkin, shade: 0.96 },
      ])
    );

    this.geometries.set(
      'villager_hand',
      buildCompositeBoxGeometry([
        // Pivots at wrist (0, 0, 0), tinted to skinToneHex
        { x: 0, y: -0.019, z: 0.002, w: 0.016, h: 0.021, d: 0.019, tileTop: AtlasTile.VillagerCloth, shade: 1.0 },
      ])
    );
  }

  private registerSeasonalAndCostumeMeshes(): void {
    const W = AtlasTile.SailCanvas;

    // --- VILLAGER SEASONAL HATS (parented to headMat; sculpted head crown sits at y ~ 0.065) ---
    this.geometries.set(
      'villager_hat_santa',
      buildCompositeBoxGeometry([
        // Fluffy snow-white fur brim
        { x: 0, y: 0.06, z: -0.002, w: 0.064, h: 0.016, d: 0.064, tileTop: W, tint: [1.02, 1.02, 1.04] },
        // Crimson tapered Santa cap tilting jauntily to the side & back
        { x: 0.004, y: 0.075, z: -0.004, w: 0.048, h: 0.022, d: 0.048, tileTop: W, tint: [0.92, 0.16, 0.2] },
        { x: 0.013, y: 0.094, z: -0.009, w: 0.034, h: 0.02, d: 0.034, tileTop: W, tint: [0.95, 0.18, 0.22] },
        { x: 0.023, y: 0.105, z: -0.016, w: 0.022, h: 0.016, d: 0.022, tileTop: W, tint: [0.88, 0.14, 0.18] },
        // Fluffy white pom-pom
        { x: 0.033, y: 0.1, z: -0.022, w: 0.021, h: 0.021, d: 0.021, tileTop: W, tint: [1.05, 1.05, 1.06] },
      ])
    );

    this.geometries.set(
      'villager_hat_witch',
      buildCompositeBoxGeometry([
        // Wide dark midnight brim
        { x: 0, y: 0.062, z: -0.002, w: 0.098, h: 0.009, d: 0.098, tileTop: W, tint: [0.16, 0.13, 0.24] },
        // Orange/gold harvest hatband
        { x: 0, y: 0.07, z: -0.002, w: 0.054, h: 0.013, d: 0.054, tileTop: W, tint: [0.98, 0.52, 0.12] },
        // Crooked pointed witch cone
        { x: -0.004, y: 0.082, z: -0.005, w: 0.042, h: 0.026, d: 0.042, tileTop: W, tint: [0.18, 0.14, 0.28] },
        { x: -0.011, y: 0.106, z: -0.011, w: 0.028, h: 0.026, d: 0.028, tileTop: W, tint: [0.2, 0.15, 0.32] },
        { x: -0.02, y: 0.128, z: -0.018, w: 0.016, h: 0.02, d: 0.016, tileTop: W, tint: [0.15, 0.11, 0.24] },
      ])
    );

    this.geometries.set(
      'villager_hat_pumpkin',
      buildCompositeBoxGeometry([
        // Cute ribbed pumpkin cap + green stem for trick-or-treating children & toddlers
        { x: 0, y: 0.06, z: -0.002, w: 0.062, h: 0.028, d: 0.062, tileTop: W, tint: [0.98, 0.46, 0.1] },
        { x: 0, y: 0.086, z: -0.002, w: 0.046, h: 0.013, d: 0.046, tileTop: W, tint: [1.0, 0.54, 0.14] },
        { x: 0.004, y: 0.098, z: -0.002, w: 0.012, h: 0.016, d: 0.012, tileTop: AtlasTile.FoliagePine, shade: 1.0 },
      ])
    );

    // --- CHRISTMAS ISLAND PROPS ---
    this.geometries.set(
      'xmas_star_topper',
      buildCompositeBoxGeometry([
        // Multi-ray 3D Bethlehem star
        { x: 0, y: 0, z: 0, w: 0.11, h: 0.11, d: 0.07, tileTop: W, tint: [1.08, 0.94, 0.42] },
        { x: 0, y: -0.07, z: 0, w: 0.045, h: 0.25, d: 0.045, tileTop: W, tint: [1.08, 0.88, 0.32] },
        { x: 0, y: 0.035, z: 0, w: 0.25, h: 0.045, d: 0.045, tileTop: W, tint: [1.08, 0.88, 0.32] },
        { x: 0, y: 0.035, z: 0, w: 0.045, h: 0.045, d: 0.21, tileTop: W, tint: [1.05, 0.84, 0.28] },
      ])
    );

    this.geometries.set(
      'xmas_wreath',
      buildCompositeBoxGeometry([
        // Lush 8-segment evergreen ring (faces +Z) + crimson ribbon bow & holly berries
        { x: 0, y: 0.09, z: 0, w: 0.15, h: 0.055, d: 0.055, tileTop: AtlasTile.FoliagePine, shade: 1.02 },
        { x: 0, y: -0.09, z: 0, w: 0.15, h: 0.055, d: 0.055, tileTop: AtlasTile.FoliagePine, shade: 0.94 },
        { x: -0.09, y: -0.04, z: 0, w: 0.055, h: 0.14, d: 0.055, tileTop: AtlasTile.FoliagePine, shade: 0.98 },
        { x: 0.09, y: -0.04, z: 0, w: 0.055, h: 0.14, d: 0.055, tileTop: AtlasTile.FoliagePine, shade: 0.98 },
        // Bright red bow & hanging ribbons at top/bottom
        { x: -0.045, y: 0.105, z: 0.032, w: 0.055, h: 0.042, d: 0.03, tileTop: W, tint: [0.95, 0.16, 0.2] },
        { x: 0.045, y: 0.105, z: 0.032, w: 0.055, h: 0.042, d: 0.03, tileTop: W, tint: [0.95, 0.16, 0.2] },
        { x: 0, y: 0.11, z: 0.038, w: 0.032, h: 0.032, d: 0.032, tileTop: W, tint: [1.0, 0.82, 0.28] },
        { x: -0.025, y: 0.04, z: 0.03, w: 0.024, h: 0.065, d: 0.02, tileTop: W, tint: [0.88, 0.14, 0.18] },
        { x: 0.025, y: 0.04, z: 0.03, w: 0.024, h: 0.065, d: 0.02, tileTop: W, tint: [0.88, 0.14, 0.18] },
        // Holly berries
        { x: -0.09, y: 0.02, z: 0.03, w: 0.026, h: 0.026, d: 0.026, tileTop: W, tint: [0.98, 0.2, 0.24] },
        { x: 0.09, y: 0.02, z: 0.03, w: 0.026, h: 0.026, d: 0.026, tileTop: W, tint: [0.98, 0.2, 0.24] },
        { x: 0, y: -0.08, z: 0.03, w: 0.026, h: 0.026, d: 0.026, tileTop: W, tint: [1.0, 0.84, 0.28] },
      ])
    );

    this.geometries.set(
      'xmas_gift_cluster',
      buildCompositeBoxGeometry([
        // Gift 1: Large crimson box with golden crossed ribbon & bow
        { x: -0.08, y: 0, z: 0.02, w: 0.19, h: 0.17, d: 0.19, tileTop: W, tint: [0.92, 0.17, 0.22] },
        { x: -0.08, y: 0.002, z: 0.02, w: 0.198, h: 0.172, d: 0.042, tileTop: W, tint: [1.0, 0.84, 0.28] },
        { x: -0.08, y: 0.002, z: 0.02, w: 0.042, h: 0.172, d: 0.198, tileTop: W, tint: [1.0, 0.84, 0.28] },
        { x: -0.08, y: 0.17, z: 0.02, w: 0.09, h: 0.038, d: 0.09, tileTop: W, tint: [1.02, 0.88, 0.34] },
        // Gift 2: Medium emerald box with crisp snow-white ribbon
        { x: 0.11, y: 0, z: -0.04, w: 0.15, h: 0.13, d: 0.15, tileTop: W, tint: [0.18, 0.68, 0.36] },
        { x: 0.11, y: 0.002, z: -0.04, w: 0.158, h: 0.132, d: 0.034, tileTop: W, tint: [1.02, 1.02, 1.04] },
        { x: 0.11, y: 0.002, z: -0.04, w: 0.034, h: 0.132, d: 0.158, tileTop: W, tint: [1.02, 1.02, 1.04] },
        { x: 0.11, y: 0.13, z: -0.04, w: 0.07, h: 0.03, d: 0.07, tileTop: W, tint: [0.95, 0.2, 0.25] },
        // Gift 3: Petite royal-blue box tucked in front
        { x: 0.06, y: 0, z: 0.11, w: 0.12, h: 0.1, d: 0.12, tileTop: W, tint: [0.24, 0.56, 0.92] },
        { x: 0.06, y: 0.1, z: 0.11, w: 0.06, h: 0.028, d: 0.06, tileTop: W, tint: [1.0, 0.86, 0.32] },
      ])
    );

    const snowmanBoxes: VoxelBoxSpec[] = [
      // 3 stacked snowballs
      { x: 0, y: 0, z: 0, w: 0.3, h: 0.23, d: 0.3, tileTop: W, tint: [1.02, 1.04, 1.08] },
      { x: 0, y: 0.21, z: 0, w: 0.23, h: 0.18, d: 0.23, tileTop: W, tint: [1.03, 1.05, 1.09] },
      { x: 0, y: 0.38, z: 0, w: 0.17, h: 0.15, d: 0.17, tileTop: W, tint: [1.04, 1.06, 1.1] },
      // Cozy crimson scarf + hanging tail
      { x: 0, y: 0.365, z: 0, w: 0.195, h: 0.036, d: 0.195, tileTop: W, tint: [0.92, 0.16, 0.2] },
      { x: 0.055, y: 0.26, z: 0.105, w: 0.042, h: 0.11, d: 0.028, tileTop: W, tint: [0.92, 0.16, 0.2] },
      // Carrot nose (+Z) + coal eyes + coal buttons
      { x: 0, y: 0.44, z: 0.115, w: 0.032, h: 0.032, d: 0.08, tileTop: W, tint: [1.0, 0.5, 0.12] },
      { x: -0.038, y: 0.47, z: 0.086, w: 0.022, h: 0.022, d: 0.015, tileTop: W, tint: [0.14, 0.14, 0.16] },
      { x: 0.038, y: 0.47, z: 0.086, w: 0.022, h: 0.022, d: 0.015, tileTop: W, tint: [0.14, 0.14, 0.16] },
      { x: 0, y: 0.3, z: 0.118, w: 0.024, h: 0.024, d: 0.015, tileTop: W, tint: [0.15, 0.15, 0.18] },
      { x: 0, y: 0.24, z: 0.118, w: 0.024, h: 0.024, d: 0.015, tileTop: W, tint: [0.15, 0.15, 0.18] },
      // Twig arms
      { x: -0.17, y: 0.31, z: 0, w: 0.14, h: 0.024, d: 0.024, tileTop: AtlasTile.TimberBeam },
      { x: 0.17, y: 0.31, z: 0, w: 0.14, h: 0.024, d: 0.024, tileTop: AtlasTile.TimberBeam },
      // Dapper charcoal top hat with holly band
      { x: 0, y: 0.525, z: 0, w: 0.22, h: 0.022, d: 0.22, tileTop: W, tint: [0.18, 0.19, 0.23] },
      { x: 0, y: 0.545, z: 0, w: 0.14, h: 0.024, d: 0.14, tileTop: W, tint: [0.9, 0.16, 0.2] },
      { x: 0, y: 0.568, z: 0, w: 0.136, h: 0.1, d: 0.136, tileTop: W, tint: [0.18, 0.19, 0.23] },
    ];
    this.geometries.set('xmas_snowman', buildCompositeBoxGeometry(snowmanBoxes));
    this.geometries.set('snowman', buildCompositeBoxGeometry(snowmanBoxes));

    this.geometries.set(
      'xmas_candy_cane',
      buildCompositeBoxGeometry([
        // Alternating red & white striped vertical shaft + curved hook
        { x: 0, y: 0.0, z: 0, w: 0.048, h: 0.08, d: 0.048, tileTop: W, tint: [0.94, 0.16, 0.2] },
        { x: 0, y: 0.08, z: 0, w: 0.048, h: 0.08, d: 0.048, tileTop: W, tint: [1.03, 1.03, 1.05] },
        { x: 0, y: 0.16, z: 0, w: 0.048, h: 0.08, d: 0.048, tileTop: W, tint: [0.94, 0.16, 0.2] },
        { x: 0, y: 0.24, z: 0, w: 0.048, h: 0.08, d: 0.048, tileTop: W, tint: [1.03, 1.03, 1.05] },
        { x: 0.035, y: 0.32, z: 0, w: 0.118, h: 0.046, d: 0.048, tileTop: W, tint: [0.94, 0.16, 0.2] },
        { x: 0.075, y: 0.25, z: 0, w: 0.046, h: 0.072, d: 0.048, tileTop: W, tint: [1.03, 1.03, 1.05] },
      ])
    );

    this.geometries.set(
      'xmas_roof_snow_cottage',
      buildCompositeBoxGeometry([
        // Fluffy snow drift along cottage ridge & eaves + sparkling icicles
        { x: 0, y: 1.31, z: 0, w: 0.3, h: 0.055, d: 0.95, tileTop: W, tint: [1.04, 1.06, 1.1] },
        { x: -0.53, y: 0.86, z: 0, w: 0.16, h: 0.048, d: 1.06, tileTop: W, tint: [1.02, 1.05, 1.1] },
        { x: 0.53, y: 0.86, z: 0, w: 0.16, h: 0.048, d: 1.06, tileTop: W, tint: [1.02, 1.05, 1.1] },
        // Hanging icicle teeth on left & right eaves
        { x: -0.59, y: 0.68, z: -0.34, w: 0.032, h: 0.14, d: 0.032, tileTop: W, tint: [0.86, 0.96, 1.08] },
        { x: -0.59, y: 0.71, z: 0.0, w: 0.032, h: 0.11, d: 0.032, tileTop: W, tint: [0.86, 0.96, 1.08] },
        { x: -0.59, y: 0.67, z: 0.34, w: 0.032, h: 0.15, d: 0.032, tileTop: W, tint: [0.86, 0.96, 1.08] },
        { x: 0.59, y: 0.69, z: -0.32, w: 0.032, h: 0.13, d: 0.032, tileTop: W, tint: [0.86, 0.96, 1.08] },
        { x: 0.59, y: 0.71, z: 0.04, w: 0.032, h: 0.11, d: 0.032, tileTop: W, tint: [0.86, 0.96, 1.08] },
        { x: 0.59, y: 0.67, z: 0.35, w: 0.032, h: 0.15, d: 0.032, tileTop: W, tint: [0.86, 0.96, 1.08] },
      ])
    );

    this.geometries.set(
      'xmas_roof_snow_modular',
      buildCompositeBoxGeometry([
        { x: 0, y: 0.43, z: 0, w: 0.14, h: 0.045, d: 0.52, tileTop: W, tint: [1.04, 1.06, 1.1] },
        { x: -0.25, y: 0.08, z: 0, w: 0.1, h: 0.04, d: 0.52, tileTop: W, tint: [1.02, 1.05, 1.1] },
        { x: 0.25, y: 0.08, z: 0, w: 0.1, h: 0.04, d: 0.52, tileTop: W, tint: [1.02, 1.05, 1.1] },
        { x: -0.28, y: -0.02, z: -0.14, w: 0.026, h: 0.1, d: 0.026, tileTop: W, tint: [0.86, 0.96, 1.08] },
        { x: -0.28, y: -0.01, z: 0.14, w: 0.026, h: 0.09, d: 0.026, tileTop: W, tint: [0.86, 0.96, 1.08] },
        { x: 0.28, y: -0.02, z: -0.14, w: 0.026, h: 0.1, d: 0.026, tileTop: W, tint: [0.86, 0.96, 1.08] },
        { x: 0.28, y: -0.01, z: 0.14, w: 0.026, h: 0.09, d: 0.026, tileTop: W, tint: [0.86, 0.96, 1.08] },
      ])
    );

    this.geometries.set(
      'xmas_sleigh_reindeer',
      buildCompositeBoxGeometry([
        // Golden runners & crimson sleigh carriage (faces +Z)
        { x: -0.22, y: -0.12, z: -0.55, w: 0.05, h: 0.05, d: 1.05, tileTop: W, tint: [1.0, 0.84, 0.28] },
        { x: 0.22, y: -0.12, z: -0.55, w: 0.05, h: 0.05, d: 1.05, tileTop: W, tint: [1.0, 0.84, 0.28] },
        { x: 0, y: -0.05, z: -0.58, w: 0.52, h: 0.24, d: 0.82, tileTop: W, tint: [0.9, 0.15, 0.19] },
        { x: 0, y: 0.18, z: -0.92, w: 0.52, h: 0.18, d: 0.14, tileTop: W, tint: [0.85, 0.13, 0.17] },
        // Santa in crimson coat + white beard + bulging gift sack!
        { x: 0, y: 0.19, z: -0.45, w: 0.24, h: 0.22, d: 0.22, tileTop: W, tint: [0.95, 0.18, 0.22] },
        { x: 0, y: 0.4, z: -0.45, w: 0.16, h: 0.16, d: 0.16, tileTop: W, tint: [1.04, 1.04, 1.06] },
        { x: 0, y: 0.18, z: -0.76, w: 0.36, h: 0.3, d: 0.3, tileTop: W, tint: [0.76, 0.58, 0.38] },
        // Golden harness reins
        { x: -0.14, y: 0.1, z: 0.25, w: 0.025, h: 0.025, d: 0.95, tileTop: W, tint: [1.0, 0.86, 0.34] },
        { x: 0.14, y: 0.1, z: 0.25, w: 0.025, h: 0.025, d: 0.95, tileTop: W, tint: [1.0, 0.86, 0.34] },
        // Pair of bounding reindeer + glowing Rudolph nose at +Z lead!
        { x: -0.18, y: 0.02, z: 0.55, w: 0.16, h: 0.16, d: 0.42, tileTop: AtlasTile.TrunkBark },
        { x: -0.18, y: 0.16, z: 0.74, w: 0.12, h: 0.16, d: 0.14, tileTop: AtlasTile.TrunkBark },
        { x: 0.18, y: 0.04, z: 0.62, w: 0.16, h: 0.16, d: 0.42, tileTop: AtlasTile.TrunkBark },
        { x: 0.18, y: 0.18, z: 0.81, w: 0.12, h: 0.16, d: 0.14, tileTop: AtlasTile.TrunkBark },
        // Antlers + bright red Rudolph nose
        { x: -0.18, y: 0.32, z: 0.74, w: 0.22, h: 0.09, d: 0.04, tileTop: W, tint: [0.88, 0.76, 0.58] },
        { x: 0.18, y: 0.34, z: 0.81, w: 0.22, h: 0.09, d: 0.04, tileTop: W, tint: [0.88, 0.76, 0.58] },
        { x: 0.18, y: 0.22, z: 0.91, w: 0.065, h: 0.065, d: 0.065, tileTop: W, tint: [1.1, 0.2, 0.2] },
      ])
    );

    // --- HALLOWEEN ISLAND PROPS ---
    this.geometries.set(
      'hw_jack_o_lantern',
      buildCompositeBoxGeometry([
        // Plump ribbed pumpkin body + twisted green stem (faces +Z)
        { x: 0, y: 0.0, z: 0, w: 0.22, h: 0.18, d: 0.2, tileTop: W, tint: [0.96, 0.45, 0.09] },
        { x: 0, y: 0.015, z: 0, w: 0.16, h: 0.185, d: 0.225, tileTop: W, tint: [1.0, 0.52, 0.12] },
        { x: 0, y: 0.015, z: 0, w: 0.24, h: 0.16, d: 0.15, tileTop: W, tint: [0.92, 0.4, 0.08] },
        { x: 0.01, y: 0.18, z: -0.01, w: 0.042, h: 0.055, d: 0.042, tileTop: AtlasTile.FoliagePine, shade: 0.95 },
        { x: 0.028, y: 0.225, z: -0.01, w: 0.036, h: 0.028, d: 0.032, tileTop: AtlasTile.FoliagePine, shade: 0.88 },
      ])
    );

    this.geometries.set(
      'hw_jack_o_lantern_glow',
      buildCompositeBoxGeometry([
        // Unlit glowing eyes & jagged grin on +Z face of hw_jack_o_lantern
        { x: -0.046, y: 0.11, z: 0.115, w: 0.038, h: 0.036, d: 0.012, tileTop: W, tint: [1.08, 0.86, 0.22] },
        { x: 0.046, y: 0.11, z: 0.115, w: 0.038, h: 0.036, d: 0.012, tileTop: W, tint: [1.08, 0.86, 0.22] },
        { x: 0, y: 0.048, z: 0.115, w: 0.115, h: 0.028, d: 0.012, tileTop: W, tint: [1.08, 0.76, 0.16] },
        { x: -0.048, y: 0.062, z: 0.115, w: 0.026, h: 0.024, d: 0.012, tileTop: W, tint: [1.08, 0.76, 0.16] },
        { x: 0.048, y: 0.062, z: 0.115, w: 0.026, h: 0.024, d: 0.012, tileTop: W, tint: [1.08, 0.76, 0.16] },
      ])
    );

    this.geometries.set(
      'hw_hanging_ghost',
      buildCompositeBoxGeometry([
        // Cute floating sheet-ghost with wavy hem & dark hollow eyes (origin near top cord y = 0)
        { x: 0, y: -0.14, z: 0, w: 0.13, h: 0.14, d: 0.13, tileTop: W, tint: [0.98, 1.0, 1.05] },
        { x: 0, y: -0.22, z: 0, w: 0.16, h: 0.09, d: 0.16, tileTop: W, tint: [0.94, 0.97, 1.04] },
        { x: -0.05, y: -0.27, z: 0.04, w: 0.045, h: 0.055, d: 0.045, tileTop: W, tint: [0.92, 0.96, 1.04] },
        { x: 0.05, y: -0.27, z: -0.04, w: 0.045, h: 0.055, d: 0.045, tileTop: W, tint: [0.92, 0.96, 1.04] },
        // Spooky eyes on +Z & -Z
        { x: -0.028, y: -0.09, z: 0.067, w: 0.022, h: 0.028, d: 0.01, tileTop: W, tint: [0.1, 0.1, 0.16] },
        { x: 0.028, y: -0.09, z: 0.067, w: 0.022, h: 0.028, d: 0.01, tileTop: W, tint: [0.1, 0.1, 0.16] },
      ])
    );

    this.geometries.set(
      'hw_cobweb',
      buildCompositeBoxGeometry([
        // Delicate criss-crossed white cobweb strands in XY plane
        { x: 0, y: 0, z: 0, w: 0.28, h: 0.014, d: 0.014, tileTop: W, tint: [0.94, 0.96, 1.0] },
        { x: 0, y: -0.14, z: 0, w: 0.014, h: 0.28, d: 0.014, tileTop: W, tint: [0.94, 0.96, 1.0] },
        { x: 0.06, y: -0.06, z: 0, w: 0.2, h: 0.012, d: 0.012, tileTop: W, tint: [0.9, 0.92, 0.98] },
        { x: -0.06, y: -0.06, z: 0, w: 0.2, h: 0.012, d: 0.012, tileTop: W, tint: [0.9, 0.92, 0.98] },
        { x: 0, y: -0.1, z: 0, w: 0.18, h: 0.012, d: 0.012, tileTop: W, tint: [0.88, 0.9, 0.96] },
      ])
    );

    this.geometries.set(
      'hw_gravestone',
      buildCompositeBoxGeometry([
        // Weathered stone plinth + stepped rounded headstone + cross relief + wax candle
        { x: 0, y: 0, z: 0, w: 0.24, h: 0.05, d: 0.14, tileTop: AtlasTile.CliffSide, shade: 0.82 },
        { x: 0, y: 0.05, z: 0, w: 0.19, h: 0.22, d: 0.08, tileTop: AtlasTile.CliffTop, shade: 0.88 },
        { x: 0, y: 0.27, z: 0, w: 0.13, h: 0.05, d: 0.08, tileTop: AtlasTile.CliffTop, shade: 0.92 },
        // Wax candle & glowing amber flame at base
        { x: 0.08, y: 0.05, z: 0.06, w: 0.032, h: 0.055, d: 0.032, tileTop: W, tint: [0.98, 0.94, 0.82] },
        { x: 0.08, y: 0.105, z: 0.06, w: 0.022, h: 0.032, d: 0.022, tileTop: W, tint: [1.1, 0.78, 0.2] },
      ])
    );

    this.geometries.set(
      'hw_bat',
      buildCompositeBoxGeometry([
        // Dark velvet bat body + scalloped outstretched wings + tiny ears
        { x: 0, y: 0, z: 0, w: 0.06, h: 0.05, d: 0.1, tileTop: W, tint: [0.16, 0.12, 0.22] },
        { x: -0.02, y: 0.035, z: 0.03, w: 0.018, h: 0.028, d: 0.018, tileTop: W, tint: [0.16, 0.12, 0.22] },
        { x: 0.02, y: 0.035, z: 0.03, w: 0.018, h: 0.028, d: 0.018, tileTop: W, tint: [0.16, 0.12, 0.22] },
        { x: -0.11, y: 0.01, z: 0, w: 0.17, h: 0.018, d: 0.09, tileTop: W, tint: [0.22, 0.15, 0.3] },
        { x: 0.11, y: 0.01, z: 0, w: 0.17, h: 0.018, d: 0.09, tileTop: W, tint: [0.22, 0.15, 0.3] },
      ])
    );

    this.geometries.set(
      'hw_flying_witch',
      buildCompositeBoxGeometry([
        // Wooden broomstick + golden bristle bundle + cloaked witch + tall pointed hat (faces +Z)
        { x: 0, y: 0, z: 0, w: 0.05, h: 0.05, d: 1.15, tileTop: AtlasTile.TimberBeam },
        { x: 0, y: -0.02, z: -0.62, w: 0.18, h: 0.14, d: 0.32, tileTop: W, tint: [0.9, 0.72, 0.32] },
        { x: 0, y: 0.05, z: 0.05, w: 0.2, h: 0.28, d: 0.24, tileTop: W, tint: [0.16, 0.12, 0.26] },
        { x: 0, y: 0.32, z: 0.08, w: 0.13, h: 0.13, d: 0.13, tileTop: W, tint: [0.68, 0.88, 0.58] },
        { x: 0, y: 0.44, z: 0.08, w: 0.28, h: 0.03, d: 0.28, tileTop: W, tint: [0.14, 0.1, 0.22] },
        { x: 0, y: 0.47, z: 0.08, w: 0.14, h: 0.18, d: 0.14, tileTop: W, tint: [0.18, 0.12, 0.28] },
        { x: 0, y: 0.64, z: 0.04, w: 0.07, h: 0.12, d: 0.07, tileTop: W, tint: [0.18, 0.12, 0.28] },
      ])
    );
  }
}
