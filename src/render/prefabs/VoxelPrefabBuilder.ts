import * as THREE from 'three';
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
        topShade, topShade, topShade,
        botShade, botShade, botShade,
        botShade, botShade, botShade,
        topShade, topShade, topShade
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

export class VoxelPrefabCatalog {
  private geometries = new Map<string, THREE.BufferGeometry>();

  constructor() {
    this.registerDefaults();
  }

  public getGeometry(prefabId: string): THREE.BufferGeometry | undefined {
    return this.geometries.get(prefabId);
  }

  public dispose(): void {
    for (const g of this.geometries.values()) {
      g.dispose();
    }
    this.geometries.clear();
  }

  private registerDefaults(): void {
    // 1. High-detail Coastal Palm Tree (segmented curved trunk + drooping layered fronds)
    this.geometries.set(
      'palm_tree',
      buildCompositeBoxGeometry([
        { x: 0, y: -0.1, z: 0, w: 0.24, h: 0.24, d: 0.24, tileTop: AtlasTile.TrunkBark, shade: 0.88 },
        { x: 0.02, y: 0.14, z: 0, w: 0.19, h: 0.34, d: 0.19, tileTop: AtlasTile.TrunkBark },
        { x: 0.06, y: 0.46, z: 0.02, w: 0.17, h: 0.34, d: 0.17, tileTop: AtlasTile.TrunkBark, shade: 0.96 },
        { x: 0.11, y: 0.78, z: 0.04, w: 0.15, h: 0.32, d: 0.15, tileTop: AtlasTile.TrunkBark, shade: 0.98 },
        { x: 0.15, y: 1.08, z: 0.05, w: 0.14, h: 0.24, d: 0.14, tileTop: AtlasTile.TrunkBark },
        // Crown & arching multi-segment fronds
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

    // 2. High-detail Lush Oak Tree (flared roots + multi-cluster rounded voxel canopy)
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

    // 3. High-detail Layered Highland Pine Tree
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

    // 4. High-detail Multi-Block Cottage (spans ~4.5 x 4 fine blocks, grounded stone foundation skirt)
    this.geometries.set(
      'cottage',
      buildCompositeBoxGeometry([
        // Deep stone foundation skirt so cottage stays grounded even on 1-3 step slopes
        { x: 0, y: -0.35, z: 0, w: 1.12, h: 0.48, d: 1.0, tileTop: AtlasTile.CliffTop, tileSide: AtlasTile.CliffSide },
        // Stone front doorstep
        { x: 0, y: -0.12, z: 0.56, w: 0.36, h: 0.22, d: 0.2, tileTop: AtlasTile.CobbleTop, tileSide: AtlasTile.CliffSide },
        // Cream plaster & timber walls with paned glowing windows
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
        // Timber corner pillars
        { x: -0.47, y: 0.13, z: 0.41, w: 0.08, h: 0.65, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: 0.47, y: 0.13, z: 0.41, w: 0.08, h: 0.65, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: -0.47, y: 0.13, z: -0.41, w: 0.08, h: 0.65, d: 0.08, tileTop: AtlasTile.TimberBeam },
        { x: 0.47, y: 0.13, z: -0.41, w: 0.08, h: 0.65, d: 0.08, tileTop: AtlasTile.TimberBeam },
        // 5-tier fine stepped pitched terracotta roof
        { x: 0, y: 0.75, z: 0, w: 1.18, h: 0.12, d: 1.04, tileTop: AtlasTile.RoofTerracotta, shade: 0.96 },
        { x: 0, y: 0.87, z: 0, w: 0.98, h: 0.12, d: 1.0, tileTop: AtlasTile.RoofTerracotta, shade: 0.99 },
        { x: 0, y: 0.99, z: 0, w: 0.76, h: 0.12, d: 0.96, tileTop: AtlasTile.RoofTerracotta, shade: 1.02 },
        { x: 0, y: 1.11, z: 0, w: 0.52, h: 0.11, d: 0.94, tileTop: AtlasTile.RoofTerracotta, shade: 1.05 },
        { x: 0, y: 1.22, z: 0, w: 0.26, h: 0.1, d: 0.92, tileTop: AtlasTile.RoofTerracotta, shade: 1.08 },
        // Stone chimney with cap
        { x: 0.3, y: 0.85, z: -0.22, w: 0.2, h: 0.52, d: 0.2, tileTop: AtlasTile.CliffTop, tileSide: AtlasTile.CliffSide },
        { x: 0.3, y: 1.37, z: -0.22, w: 0.25, h: 0.06, d: 0.25, tileTop: AtlasTile.CliffTop, shade: 1.04 },
      ])
    );

    // 5. Multi-stone Coastal Boulder cluster
    this.geometries.set(
      'coastal_rock',
      buildCompositeBoxGeometry([
        { x: -0.06, y: -0.08, z: 0.04, w: 0.44, h: 0.32, d: 0.4, tileTop: AtlasTile.StoneBoulder },
        { x: 0.18, y: -0.08, z: -0.08, w: 0.3, h: 0.22, d: 0.28, tileTop: AtlasTile.StoneBoulder, shade: 0.93 },
        { x: -0.2, y: -0.08, z: -0.14, w: 0.22, h: 0.16, d: 0.22, tileTop: AtlasTile.StoneBoulder, shade: 0.89 },
      ])
    );

    // 6. Detailed Floating Pond Lily Pad + Blossom
    this.geometries.set(
      'lily_pad',
      buildCompositeBoxGeometry([
        { x: 0, y: 0.0, z: 0, w: 0.34, h: 0.03, d: 0.34, tileTop: AtlasTile.LilyPad },
        { x: 0, y: 0.03, z: 0, w: 0.09, h: 0.05, d: 0.09, tileTop: AtlasTile.LilyPad, shade: 1.08 },
      ])
    );
  }
}
