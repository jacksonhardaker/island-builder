import * as THREE from 'three';
import { ChunkedWorld } from '../../core/world/ChunkedWorld';
import {
  MAX_HEIGHT_STEPS,
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  waterStepsToWorldY,
} from '../../core/world/types';
import { LightingState } from '../lighting/TimeOfDayPresets';

const TERRAIN_TEX_SIZE = 128; // Covers world [-64..+64] with exact 1-cell texel resolution
const HALF_TEX_WORLD = TERRAIN_TEX_SIZE / 2; // 64
const MAX_WORLD_Y = stepsToWorldY(MAX_HEIGHT_STEPS); // 12.0

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uTerrainData;
  attribute float aCalmFactor;

  varying vec3 vWorldPos;
  varying float vWaterSurfaceY;
  varying float vCalmFactor;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWaterSurfaceY = worldPos.y;
    vCalmFactor = aCalmFactor;

    vec2 terrainUv = clamp((worldPos.xz + ${HALF_TEX_WORLD.toFixed(1)}) / ${TERRAIN_TEX_SIZE.toFixed(1)}, 0.004, 0.996);
    float terrainH = texture2D(uTerrainData, terrainUv).r * ${MAX_WORLD_Y.toFixed(1)};
    float waterDepth = max(0.0, worldPos.y - terrainH);

    // Gentle smooth ocean swell that calms down near shallow beaches & inside perched ponds
    float swellMask = smoothstep(0.05, 0.9, waterDepth) * aCalmFactor;
    float wave = sin(worldPos.x * 0.42 + uTime * 1.35) * cos(worldPos.z * 0.36 - uTime * 1.05) * 0.045
               + sin((worldPos.x + worldPos.z) * 0.75 + uTime * 1.9) * 0.018;
    worldPos.y += wave * swellMask;

    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uTerrainData;
  uniform vec3 uCameraPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyZenith;
  uniform vec3 uShallowColor;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;

  varying vec3 vWorldPos;
  varying float vWaterSurfaceY;
  varying float vCalmFactor;

  // Smooth procedural ripple normal (zero blocky artifacts!)
  vec3 computeSmoothRippleNormal(vec2 xz, float t, float calm) {
    float amp = mix(0.035, 0.11, calm);
    float dx = cos(xz.x * 1.35 + t * 1.6 + sin(xz.y * 0.9)) * amp
             + cos(xz.x * 2.7 - t * 2.1 + xz.y * 1.4) * (amp * 0.45);
    float dz = sin(xz.y * 1.25 - t * 1.45 + cos(xz.x * 0.85)) * amp
             + sin(xz.y * 2.5 + t * 1.9 - xz.x * 1.3) * (amp * 0.45);
    return normalize(vec3(-dx, 1.0, -dz));
  }

  void main() {
    vec2 rawUv = (vWorldPos.xz + ${HALF_TEX_WORLD.toFixed(1)}) / ${TERRAIN_TEX_SIZE.toFixed(1)};
    bool insideGrid = rawUv.x >= 0.01 && rawUv.x <= 0.99 && rawUv.y >= 0.01 && rawUv.y <= 0.99;

    float terrainH = 0.5;
    if (insideGrid) {
      terrainH = texture2D(uTerrainData, rawUv).r * ${MAX_WORLD_Y.toFixed(1)};
    }

    float depth = max(0.0, vWaterSurfaceY - terrainH);

    // Beer-Lambert smooth turquoise -> deep sapphire absorption
    float absorption = 1.0 - exp(-depth * 1.35);
    vec3 waterCol = mix(uShallowColor, uDeepColor, clamp(absorption, 0.0, 1.0));

    // Smooth wave normals, sky Fresnel reflection, and sunlit sparkles
    vec3 N = computeSmoothRippleNormal(vWorldPos.xz, uTime, vCalmFactor);
    vec3 V = normalize(uCameraPos - vWorldPos);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
    vec3 skyReflect = mix(uSkyHorizon, uSkyZenith, clamp(V.y * 0.6 + 0.3, 0.0, 1.0));
    waterCol = mix(waterCol, skyReflect, fresnel * 0.38);

    vec3 H = normalize(uSunDir + V);
    float spec = pow(max(dot(N, H), 0.0), 96.0);
    waterCol += uSunColor * spec * 0.85 * mix(0.45, 1.0, vCalmFactor);

    // Delicate, silky lapping shoreline foam hugging the stepped voxel island
    float foam = 0.0;
    if (insideGrid && depth < 0.28) {
      float shoreProximity = 1.0 - smoothstep(0.0, 0.26, depth);
      float lapWave = sin(depth * 28.0 - uTime * 2.4 + sin(vWorldPos.x * 1.9 + vWorldPos.z * 1.8) * 0.9) * 0.5 + 0.5;
      float contactLine = smoothstep(0.72, 0.96, shoreProximity) * 0.72;
      float gentleRipple = smoothstep(0.52, 0.82, shoreProximity * lapWave) * 0.42;
      foam = clamp(max(contactLine, gentleRipple), 0.0, 1.0);
    }

    vec3 finalCol = mix(waterCol, uFoamColor, foam * 0.78);

    // Smooth horizon blend far out at sea so ocean melts into the tilt-shift horizon sky
    float distFromOrigin = length(vWorldPos.xz);
    float horizonFade = smoothstep(75.0, 210.0, distFromOrigin);
    finalCol = mix(finalCol, uSkyHorizon, horizonFade * 0.88);

    // Crystal translucent shallows that gradually deepen into rich opaque sea
    float alpha = mix(0.62, 0.95, smoothstep(0.02, 0.65, depth));
    alpha = max(alpha, foam * 0.82);

    gl_FragColor = vec4(finalCol, alpha);
  }
`;

export class SmoothWaterSystem {
  public readonly group = new THREE.Group();
  private readonly terrainDataArray = new Uint8Array(TERRAIN_TEX_SIZE * TERRAIN_TEX_SIZE * 4);
  private readonly terrainDataTexture: THREE.DataTexture;
  private readonly material: THREE.ShaderMaterial;
  private readonly oceanMesh: THREE.Mesh;
  private pondMesh: THREE.Mesh | null = null;

  constructor() {
    this.terrainDataTexture = new THREE.DataTexture(
      this.terrainDataArray,
      TERRAIN_TEX_SIZE,
      TERRAIN_TEX_SIZE,
      THREE.RGBAFormat
    );
    // LinearFilter is the secret to silky curved shoreline foam around blocky voxel tiles!
    this.terrainDataTexture.magFilter = THREE.LinearFilter;
    this.terrainDataTexture.minFilter = THREE.LinearFilter;
    this.terrainDataTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.terrainDataTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.terrainDataTexture.flipY = false;

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: true,
      uniforms: {
        uTime: { value: 0 },
        uTerrainData: { value: this.terrainDataTexture },
        uCameraPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4) },
        uSunColor: { value: new THREE.Color('#ffffff') },
        uSkyHorizon: { value: new THREE.Color('#bce8ff') },
        uSkyZenith: { value: new THREE.Color('#3f9be0') },
        uShallowColor: { value: new THREE.Color('#3ce0d6') },
        uDeepColor: { value: new THREE.Color('#135c85') },
        uFoamColor: { value: new THREE.Color('#ffffff') },
      },
    });

    this.oceanMesh = this.createEndlessOceanMesh();
    this.group.add(this.oceanMesh);
  }

  private createEndlessOceanMesh(): THREE.Mesh {
    // Dense inner grid around the island + wide smooth horizon skirt
    const geo = new THREE.PlaneGeometry(440, 440, 180, 180);
    geo.rotateX(-Math.PI / 2);

    // Non-linear radial vertex concentration so [-36..36] has high density and outer horizon stays lightweight
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const calmAttr = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const nx = pos.getX(i) / 220; // -1..1
      const nz = pos.getZ(i) / 220;
      const signX = Math.sign(nx);
      const signZ = Math.sign(nz);
      const mappedX = signX * Math.pow(Math.abs(nx), 1.85) * 220;
      const mappedZ = signZ * Math.pow(Math.abs(nz), 1.85) * 220;
      pos.setXYZ(i, mappedX, waterStepsToWorldY(SEA_LEVEL_STEPS), mappedZ);
      calmAttr[i] = 1.0;
    }
    geo.setAttribute('aCalmFactor', new THREE.BufferAttribute(calmAttr, 1));
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, this.material);
    mesh.renderOrder = 2;
    return mesh;
  }

  public syncFromWorld(world: ChunkedWorld): void {
    // 1. Update bilinear terrain height DataTexture
    for (let tz = 0; tz < TERRAIN_TEX_SIZE; tz++) {
      const wz = tz - HALF_TEX_WORLD;
      for (let tx = 0; tx < TERRAIN_TEX_SIZE; tx++) {
        const wx = tx - HALF_TEX_WORLD;
        const hSteps = world.getHeight(wx, wz);
        const wSteps = world.getWaterLevel(wx, wz);
        const normH = Math.min(1, stepsToWorldY(hSteps) / MAX_WORLD_Y);
        const normW = Math.min(1, waterStepsToWorldY(wSteps) / MAX_WORLD_Y);

        const idx = (tz * TERRAIN_TEX_SIZE + tx) * 4;
        this.terrainDataArray[idx] = Math.round(normH * 255);
        this.terrainDataArray[idx + 1] = Math.round(Math.max(0, normW) * 255);
        this.terrainDataArray[idx + 2] = 0;
        this.terrainDataArray[idx + 3] = 255;
      }
    }
    this.terrainDataTexture.needsUpdate = true;

    // 2. Rebuild smooth perched inland pond surface patches (where waterLevel > SEA_LEVEL_STEPS && waterLevel > height)
    this.rebuildPerchedPondMesh(world);
  }

  private rebuildPerchedPondMesh(world: ChunkedWorld): void {
    if (this.pondMesh) {
      this.group.remove(this.pondMesh);
      this.pondMesh.geometry.dispose();
      this.pondMesh = null;
    }

    const bounds = world.getPlayableBounds();
    const positions: number[] = [];
    const calmFactors: number[] = [];
    const indices: number[] = [];

    for (let wz = bounds.minZ; wz <= bounds.maxZ; wz++) {
      for (let wx = bounds.minX; wx <= bounds.maxX; wx++) {
        const h = world.getHeight(wx, wz);
        const w = world.getWaterLevel(wx, wz);
        if (w > SEA_LEVEL_STEPS && w > h) {
          const y = waterStepsToWorldY(w);
          // Extend pond quad slightly (0.35 units) into surrounding higher bank walls so smooth water tucks seamlessly into banks!
          const padW = world.getHeight(wx - 1, wz) >= w ? 0.35 : 0.0;
          const padE = world.getHeight(wx + 1, wz) >= w ? 0.35 : 0.0;
          const padN = world.getHeight(wx, wz - 1) >= w ? 0.35 : 0.0;
          const padS = world.getHeight(wx, wz + 1) >= w ? 0.35 : 0.0;

          const x0 = wx - padW;
          const x1 = wx + 1 + padE;
          const z0 = wz - padN;
          const z1 = wz + 1 + padS;
          const xm = (x0 + x1) * 0.5;
          const zm = (z0 + z1) * 0.5;

          // Subdivide 2x2 per cell for smooth gentle pond surface ripples
          const base = positions.length / 3;
          positions.push(
            x0, y, z0,  xm, y, z0,  x1, y, z0,
            x0, y, zm,  xm, y, zm,  x1, y, zm,
            x0, y, z1,  xm, y, z1,  x1, y, z1
          );
          for (let k = 0; k < 9; k++) calmFactors.push(0.28);

          const quads = [
            [0, 3, 4, 1],
            [1, 4, 5, 2],
            [3, 6, 7, 4],
            [4, 7, 8, 5],
          ];
          for (const [a, b, c, d] of quads) {
            indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
          }
        }
      }
    }

    if (positions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('aCalmFactor', new THREE.Float32BufferAttribute(calmFactors, 1));
      geo.setIndex(indices);
      geo.computeBoundingSphere();

      this.pondMesh = new THREE.Mesh(geo, this.material);
      this.pondMesh.renderOrder = 3;
      this.group.add(this.pondMesh);
    }
  }

  public update(elapsedSeconds: number, camera: THREE.Camera, lighting: LightingState): void {
    const u = this.material.uniforms;
    u.uTime.value = elapsedSeconds;
    u.uCameraPos.value.copy(camera.position);
    u.uSunDir.value.copy(lighting.sunDirection);
    // Convert Three.js Color (stored in linear working space) directly to shader vec3
    u.uSunColor.value.copy(lighting.sunColor);
    u.uSkyHorizon.value.copy(lighting.skyHorizonColor);
    u.uSkyZenith.value.copy(lighting.skyZenithColor);
    u.uShallowColor.value.copy(lighting.waterShallowColor);
    u.uDeepColor.value.copy(lighting.waterDeepColor);
    u.uFoamColor.value.copy(lighting.foamColor);
  }

  public dispose(): void {
    this.oceanMesh.geometry.dispose();
    this.pondMesh?.geometry.dispose();
    this.terrainDataTexture.dispose();
    this.material.dispose();
  }
}
