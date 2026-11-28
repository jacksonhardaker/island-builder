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

    // +Y Top
    pushFace([x0, y1, z0, x0, y1, z1, x1, y1, z1, x1, y1, z0], 0, 1, 0, uvTop, s, s);
    // +Z Front
    pushFace([x0, y1, z1, x0, y0, z1, x1, y0, z1, x1, y1, z1], 0, 0, 1, uvSide, s * 0.96, s * 0.82);
    // -Z Back
    pushFace([x1, y1, z0, x1, y0, z0, x0, y0, z0, x0, y1, z0], 0, 0, -1, uvSide, s * 0.94, s * 0.8);
    // +X Right
    pushFace([x1, y1, z1, x1, y0, z1, x1, y0, z0, x1, y1, z0], 1, 0, 0, uvSide, s * 0.95, s * 0.81);
    // -X Left
    pushFace([x0, y1, z0, x0, y0, z0, x0, y0, z1, x0, y1, z1], -1, 0, 0, uvSide, s * 0.92, s * 0.78);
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
    // 1. Coastal Palm Tree (curved blocky trunk + 4 tropical voxel fronds)
    this.geometries.set(
      'palm_tree',
      buildCompositeBoxGeometry([
        { x: 0, y: 0.0, z: 0, w: 0.24, h: 0.45, d: 0.24, tileTop: AtlasTile.TrunkBark },
        { x: 0.05, y: 0.42, z: 0.02, w: 0.22, h: 0.45, d: 0.22, tileTop: AtlasTile.TrunkBark, shade: 0.96 },
        { x: 0.12, y: 0.84, z: 0.04, w: 0.2, h: 0.42, d: 0.2, tileTop: AtlasTile.TrunkBark, shade: 0.98 },
        { x: 0.14, y: 1.22, z: 0.04, w: 0.44, h: 0.22, d: 0.44, tileTop: AtlasTile.FoliagePalm },
        { x: 0.56, y: 1.14, z: 0.04, w: 0.52, h: 0.16, d: 0.3, tileTop: AtlasTile.FoliagePalm, shade: 0.97 },
        { x: -0.28, y: 1.14, z: 0.04, w: 0.52, h: 0.16, d: 0.3, tileTop: AtlasTile.FoliagePalm, shade: 0.95 },
        { x: 0.14, y: 1.14, z: 0.46, w: 0.3, h: 0.16, d: 0.52, tileTop: AtlasTile.FoliagePalm, shade: 0.96 },
        { x: 0.14, y: 1.14, z: -0.38, w: 0.3, h: 0.16, d: 0.52, tileTop: AtlasTile.FoliagePalm, shade: 0.94 },
      ])
    );

    // 2. Cozy Rounded Oak Tree
    this.geometries.set(
      'oak_tree',
      buildCompositeBoxGeometry([
        { x: 0, y: 0.0, z: 0, w: 0.26, h: 0.55, d: 0.26, tileTop: AtlasTile.TrunkBark },
        { x: 0, y: 0.5, z: 0, w: 0.86, h: 0.52, d: 0.86, tileTop: AtlasTile.FoliageOak },
        { x: 0.06, y: 0.95, z: -0.04, w: 0.62, h: 0.36, d: 0.62, tileTop: AtlasTile.FoliageOak, shade: 1.04 },
      ])
    );

    // 3. Layered Highland Pine Tree
    this.geometries.set(
      'pine_tree',
      buildCompositeBoxGeometry([
        { x: 0, y: 0.0, z: 0, w: 0.22, h: 0.42, d: 0.22, tileTop: AtlasTile.TrunkBark },
        { x: 0, y: 0.38, z: 0, w: 0.84, h: 0.36, d: 0.84, tileTop: AtlasTile.FoliagePine, shade: 0.94 },
        { x: 0, y: 0.7, z: 0, w: 0.64, h: 0.36, d: 0.64, tileTop: AtlasTile.FoliagePine, shade: 0.99 },
        { x: 0, y: 1.02, z: 0, w: 0.4, h: 0.34, d: 0.4, tileTop: AtlasTile.FoliagePine, shade: 1.04 },
      ])
    );

    // 4. Cozy Timber & Terracotta Cottage
    this.geometries.set(
      'cottage',
      buildCompositeBoxGeometry([
        // Stone plinth
        { x: 0, y: 0.0, z: 0, w: 0.92, h: 0.14, d: 0.84, tileTop: AtlasTile.CliffTop, tileSide: AtlasTile.CliffSide },
        // Cream plaster body with windows
        { x: 0, y: 0.14, z: 0, w: 0.84, h: 0.56, d: 0.76, tileTop: AtlasTile.CottageWall, tileSide: AtlasTile.CottageWindow },
        // Stepped blocky pitched roof
        { x: 0, y: 0.7, z: 0, w: 0.98, h: 0.2, d: 0.9, tileTop: AtlasTile.RoofTerracotta },
        { x: 0, y: 0.9, z: 0, w: 0.72, h: 0.18, d: 0.86, tileTop: AtlasTile.RoofTerracotta, shade: 1.03 },
        { x: 0, y: 1.08, z: 0, w: 0.42, h: 0.14, d: 0.82, tileTop: AtlasTile.RoofTerracotta, shade: 1.06 },
        // Tiny stone chimney
        { x: 0.24, y: 0.95, z: -0.18, w: 0.18, h: 0.36, d: 0.18, tileTop: AtlasTile.CliffTop, tileSide: AtlasTile.CliffSide },
      ])
    );

    // 5. Coastal Stone Boulder cluster
    this.geometries.set(
      'coastal_rock',
      buildCompositeBoxGeometry([
        { x: -0.08, y: 0.0, z: 0.04, w: 0.52, h: 0.34, d: 0.48, tileTop: AtlasTile.StoneBoulder },
        { x: 0.18, y: 0.0, z: -0.1, w: 0.34, h: 0.22, d: 0.34, tileTop: AtlasTile.StoneBoulder, shade: 0.92 },
      ])
    );

    // 6. Floating Pond Lily Pad
    this.geometries.set(
      'lily_pad',
      buildCompositeBoxGeometry([
        { x: 0, y: 0.0, z: 0, w: 0.48, h: 0.05, d: 0.48, tileTop: AtlasTile.LilyPad },
      ])
    );
  }
}
