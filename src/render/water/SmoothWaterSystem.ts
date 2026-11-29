import * as THREE from 'three';
import { ChunkedWorld } from '../../core/world/ChunkedWorld';
import {
  BLOCK_WORLD_SIZE,
  CHUNK_SIZE,
  MAX_HEIGHT_STEPS,
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  waterStepsToWorldY,
} from '../../core/world/types';
import { LightingState } from '../lighting/TimeOfDayPresets';

const TERRAIN_TEX_SIZE = 256;
const HALF_TEX_CELLS = TERRAIN_TEX_SIZE / 2; // 128 cells
const TEX_WORLD_SPAN = TERRAIN_TEX_SIZE * BLOCK_WORLD_SIZE; // 64.0 world units
const HALF_TEX_WORLD = TEX_WORLD_SPAN * 0.5; // 32.0 world units
const MAX_WORLD_Y = stepsToWorldY(MAX_HEIGHT_STEPS); // 12.0 world units
const MAX_SWELL_DIST_CELLS = 20.0;

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uTerrainData;
  attribute float aCalmFactor;

  varying vec3 vWorldPos;
  varying float vBaseWaterY;
  varying float vCalmFactor;
  varying float vSwellCrest;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vBaseWaterY = worldPos.y;
    vCalmFactor = aCalmFactor;

    vec2 rawUv = (worldPos.xz + ${HALF_TEX_WORLD.toFixed(1)}) / ${TEX_WORLD_SPAN.toFixed(1)};
    bool inTex = rawUv.x > 0.005 && rawUv.x < 0.995 && rawUv.y > 0.005 && rawUv.y < 0.995;

    float shoreDist = 1.0;
    if (inTex) {
      shoreDist = texture2D(uTerrainData, rawUv).g;
    }

    float openRipple = (
      sin(worldPos.x * 0.45 + uTime * 1.15) * cos(worldPos.z * 0.38 - uTime * 0.95) * 0.022 +
      sin((worldPos.x - worldPos.z) * 0.72 + uTime * 1.55) * 0.01
    ) * aCalmFactor;

    float coastalEnvelope = smoothstep(0.95, 0.32, shoreDist) * smoothstep(0.0, 0.06, shoreDist + 0.03);
    float angleJitter = sin(worldPos.x * 0.52 + worldPos.z * 0.47) * 0.55;
    float swellPhase = shoreDist * 16.5 - uTime * 1.65 + angleJitter;
    float asymmetricWave = pow(0.5 + 0.5 * sin(swellPhase), 1.75);

    float shoreRunup = (0.5 + 0.5 * sin(uTime * 1.65 - angleJitter)) * smoothstep(0.22, 0.0, shoreDist) * 0.048;
    float coastalSwellY = (asymmetricWave * 0.072 * coastalEnvelope + shoreRunup) * step(0.5, aCalmFactor);

    worldPos.y += openRipple * mix(0.35, 1.0, shoreDist) + coastalSwellY;

    vSwellCrest = asymmetricWave * coastalEnvelope * step(0.5, aCalmFactor);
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
  varying float vBaseWaterY;
  varying float vCalmFactor;
  varying float vSwellCrest;

  vec3 computeAmbientRippleNormal(vec2 xz, float t, float calm) {
    float amp = mix(0.03, 0.085, calm);
    float dx = cos(xz.x * 1.45 + t * 1.5 + sin(xz.y * 0.95)) * amp
             + cos(xz.x * 2.9 - t * 2.0 + xz.y * 1.35) * (amp * 0.42);
    float dz = sin(xz.y * 1.35 - t * 1.35 + cos(xz.x * 0.9)) * amp
             + sin(xz.y * 2.7 + t * 1.85 - xz.x * 1.25) * (amp * 0.42);
    return normalize(vec3(-dx, 1.0, -dz));
  }

  void main() {
    vec2 rawUv = (vWorldPos.xz + ${HALF_TEX_WORLD.toFixed(1)}) / ${TEX_WORLD_SPAN.toFixed(1)};
    vec2 edgeDist = min(rawUv, 1.0 - rawUv);
    float texMask = smoothstep(0.01, 0.06, min(edgeDist.x, edgeDist.y));

    float terrainH = 0.0;
    float shoreDist = 1.0;
    vec2 bakedGradDir = vec2(0.0);

    // SINGLE texture2D lookup fetches height (R), shoreDist (G), and pre-baked swell gradient (BA)!
    if (texMask > 0.001) {
      vec2 clampedUv = clamp(rawUv, 0.002, 0.998);
      vec4 tSample = texture2D(uTerrainData, clampedUv);
      terrainH = mix(0.0, tSample.r * ${MAX_WORLD_Y.toFixed(1)}, texMask);
      shoreDist = mix(1.0, tSample.g, texMask);
      bakedGradDir = (tSample.ba * 2.0 - 1.0) * texMask;
    }

    float depth = max(0.0, vWorldPos.y - terrainH);

    float shallowFactor = exp(-depth * 3.2);
    vec3 waterCol = mix(uDeepColor, uShallowColor, clamp(shallowFactor, 0.0, 1.0));
    waterCol = mix(waterCol, uShallowColor * 1.12, vSwellCrest * 0.42);

    vec3 N = computeAmbientRippleNormal(vWorldPos.xz, uTime, vCalmFactor);
    if (texMask > 0.01 && shoreDist < 0.92 && vCalmFactor > 0.5) {
      float gradLen = length(bakedGradDir);
      if (gradLen > 0.05) {
        vec2 gradDir = bakedGradDir / gradLen;
        float angleJitter = sin(vWorldPos.x * 0.52 + vWorldPos.z * 0.47) * 0.55;
        float swellSlope = cos(shoreDist * 16.5 - uTime * 1.65 + angleJitter) * 0.22 * smoothstep(0.92, 0.2, shoreDist);
        N = normalize(N + vec3(-gradDir.x * swellSlope, 0.0, -gradDir.y * swellSlope));
      }
    }

    vec3 V = normalize(uCameraPos - vWorldPos);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
    vec3 skyReflect = mix(uSkyHorizon, uSkyZenith, clamp(V.y * 0.6 + 0.3, 0.0, 1.0));
    waterCol = mix(waterCol, skyReflect, fresnel * 0.38);

    vec3 H = normalize(uSunDir + V);
    float spec = pow(max(dot(N, H), 0.0), 92.0);
    waterCol += uSunColor * spec * 0.85 * mix(0.45, 1.0, vCalmFactor);

    float foam = 0.0;
    if (texMask > 0.01 && depth < 0.24) {
      float shoreProx = 1.0 - smoothstep(0.0, 0.22, depth);
      float lap = sin(shoreDist * 22.0 - uTime * 1.65 + sin(vWorldPos.x * 2.4 + vWorldPos.z * 2.2) * 0.7) * 0.5 + 0.5;
      float edgeWash = smoothstep(0.68, 0.95, shoreProx) * 0.72;
      float swellWash = smoothstep(0.5, 0.82, shoreProx * lap) * 0.45;
      foam = clamp(max(edgeWash, swellWash), 0.0, 1.0);
    }
    foam = max(foam, smoothstep(0.68, 0.96, vSwellCrest) * 0.22);

    vec3 finalCol = mix(waterCol, uFoamColor, foam * 0.82);

    float distFromOrigin = length(vWorldPos.xz);
    float horizonFade = smoothstep(75.0, 210.0, distFromOrigin);
    finalCol = mix(finalCol, uSkyHorizon, horizonFade * 0.88);

    float alpha = mix(0.55, 1.0, smoothstep(0.01, 0.72, depth));
    alpha = max(alpha, foam * 0.85);

    gl_FragColor = vec4(finalCol, alpha);
  }
`;

export class SmoothWaterSystem {
  public readonly group = new THREE.Group();
  private readonly terrainDataArray = new Uint8Array(TERRAIN_TEX_SIZE * TERRAIN_TEX_SIZE * 4);
  private readonly heightGrid = new Uint8Array(TERRAIN_TEX_SIZE * TERRAIN_TEX_SIZE);
  private readonly waterGrid = new Uint8Array(TERRAIN_TEX_SIZE * TERRAIN_TEX_SIZE);
  private readonly distGrid = new Float32Array(TERRAIN_TEX_SIZE * TERRAIN_TEX_SIZE);
  private readonly smoothDistGrid = new Float32Array(TERRAIN_TEX_SIZE * TERRAIN_TEX_SIZE);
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
    // 176x176 continuous radial-concentrated ocean mesh (~0.22u spacing at coastline, 36% fewer ocean vertices!)
    const geo = new THREE.PlaneGeometry(440, 440, 176, 176);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const calmAttr = new Float32Array(pos.count);
    const seaY = waterStepsToWorldY(SEA_LEVEL_STEPS);

    for (let i = 0; i < pos.count; i++) {
      const nx = pos.getX(i) / 220;
      const nz = pos.getZ(i) / 220;
      const ax = Math.abs(nx);
      const az = Math.abs(nz);
      const mappedX = Math.sign(nx) * (ax * 26.0 + Math.pow(ax, 2.6) * 194.0);
      const mappedZ = Math.sign(nz) * (az * 26.0 + Math.pow(az, 2.6) * 194.0);
      pos.setXYZ(i, mappedX, seaY, mappedZ);
      calmAttr[i] = 1.0;
    }
    geo.setAttribute('aCalmFactor', new THREE.BufferAttribute(calmAttr, 1));
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, this.material);
    mesh.renderOrder = 2;
    return mesh;
  }

  public syncFromWorld(world: ChunkedWorld): void {
    const INF = 9999;

    // 1. Zero-allocation chunk-direct copy into flat 256x256 typed arrays (~30x faster than per-cell Map lookups!)
    this.heightGrid.fill(0);
    this.waterGrid.fill(SEA_LEVEL_STEPS);

    for (const chunk of world.getAllChunks()) {
      const baseTx = chunk.cx * CHUNK_SIZE + HALF_TEX_CELLS;
      const baseTz = chunk.cz * CHUNK_SIZE + HALF_TEX_CELLS;
      if (
        baseTx + CHUNK_SIZE <= 0 ||
        baseTx >= TERRAIN_TEX_SIZE ||
        baseTz + CHUNK_SIZE <= 0 ||
        baseTz >= TERRAIN_TEX_SIZE
      ) {
        continue;
      }
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const tz = baseTz + lz;
        if (tz < 0 || tz >= TERRAIN_TEX_SIZE) continue;
        const dstRow = tz * TERRAIN_TEX_SIZE;
        const srcRow = lz * CHUNK_SIZE;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const tx = baseTx + lx;
          if (tx < 0 || tx >= TERRAIN_TEX_SIZE) continue;
          this.heightGrid[dstRow + tx] = chunk.heights[srcRow + lx];
          this.waterGrid[dstRow + tx] = chunk.waterLevels[srcRow + lx];
        }
      }
    }

    const stepToNormByte = 255 / MAX_HEIGHT_STEPS;
    const totalTexels = TERRAIN_TEX_SIZE * TERRAIN_TEX_SIZE;
    for (let i = 0; i < totalTexels; i++) {
      const hSteps = this.heightGrid[i];
      this.distGrid[i] = hSteps >= SEA_LEVEL_STEPS ? 0 : INF;
      this.terrainDataArray[i * 4] = Math.min(255, Math.round(hSteps * stepToNormByte));
    }

    // 2. Fast 2-pass Chamfer Euclidean distance transform
    for (let z = 0; z < TERRAIN_TEX_SIZE; z++) {
      const row = z * TERRAIN_TEX_SIZE;
      for (let x = 0; x < TERRAIN_TEX_SIZE; x++) {
        const idx = row + x;
        let d = this.distGrid[idx];
        if (d === 0) continue;
        if (x > 0) d = Math.min(d, this.distGrid[idx - 1] + 1.0);
        if (z > 0) {
          const prevRow = idx - TERRAIN_TEX_SIZE;
          d = Math.min(d, this.distGrid[prevRow] + 1.0);
          if (x > 0) d = Math.min(d, this.distGrid[prevRow - 1] + 1.414);
          if (x < TERRAIN_TEX_SIZE - 1) d = Math.min(d, this.distGrid[prevRow + 1] + 1.414);
        }
        this.distGrid[idx] = d;
      }
    }

    for (let z = TERRAIN_TEX_SIZE - 1; z >= 0; z--) {
      const row = z * TERRAIN_TEX_SIZE;
      for (let x = TERRAIN_TEX_SIZE - 1; x >= 0; x--) {
        const idx = row + x;
        let d = this.distGrid[idx];
        if (d === 0) continue;
        if (x < TERRAIN_TEX_SIZE - 1) d = Math.min(d, this.distGrid[idx + 1] + 1.0);
        if (z < TERRAIN_TEX_SIZE - 1) {
          const nextRow = idx + TERRAIN_TEX_SIZE;
          d = Math.min(d, this.distGrid[nextRow] + 1.0);
          if (x < TERRAIN_TEX_SIZE - 1) d = Math.min(d, this.distGrid[nextRow + 1] + 1.414);
          if (x > 0) d = Math.min(d, this.distGrid[nextRow - 1] + 1.414);
        }
        this.distGrid[idx] = d;
      }
    }

    // 3. Smooth normalized shore distance
    const invMaxDist = 1 / MAX_SWELL_DIST_CELLS;
    for (let z = 0; z < TERRAIN_TEX_SIZE; z++) {
      for (let x = 0; x < TERRAIN_TEX_SIZE; x++) {
        let sum = 0;
        let count = 0;
        for (let dz = -1; dz <= 1; dz++) {
          const nz = z + dz;
          if (nz < 0 || nz >= TERRAIN_TEX_SIZE) continue;
          const rOff = nz * TERRAIN_TEX_SIZE;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= TERRAIN_TEX_SIZE) continue;
            const rawD = this.distGrid[rOff + nx] * invMaxDist;
            sum += rawD < 1 ? rawD : 1;
            count++;
          }
        }
        const idx = z * TERRAIN_TEX_SIZE + x;
        const val = sum / count;
        this.smoothDistGrid[idx] = val;
        this.terrainDataArray[idx * 4 + 1] = Math.round(val * 255);
      }
    }

    // 4. Pre-bake normalized 2D swell gradient into B & A channels (eliminates 4 fragment texture fetches per pixel!)
    for (let z = 0; z < TERRAIN_TEX_SIZE; z++) {
      const z0 = Math.max(0, z - 1) * TERRAIN_TEX_SIZE;
      const z1 = Math.min(TERRAIN_TEX_SIZE - 1, z + 1) * TERRAIN_TEX_SIZE;
      const row = z * TERRAIN_TEX_SIZE;
      for (let x = 0; x < TERRAIN_TEX_SIZE; x++) {
        const x0 = Math.max(0, x - 1);
        const x1 = Math.min(TERRAIN_TEX_SIZE - 1, x + 1);
        const gx = this.smoothDistGrid[row + x1] - this.smoothDistGrid[row + x0];
        const gz = this.smoothDistGrid[z1 + x] - this.smoothDistGrid[z0 + x];
        const len = Math.hypot(gx, gz);
        const rgba = (row + x) * 4;
        if (len > 0.0005) {
          this.terrainDataArray[rgba + 2] = Math.round(((gx / len) * 0.5 + 0.5) * 255);
          this.terrainDataArray[rgba + 3] = Math.round(((gz / len) * 0.5 + 0.5) * 255);
        } else {
          this.terrainDataArray[rgba + 2] = 128;
          this.terrainDataArray[rgba + 3] = 128;
        }
      }
    }

    this.terrainDataTexture.needsUpdate = true;
    this.rebuildPerchedPondMeshFast();
  }

  private rebuildPerchedPondMeshFast(): void {
    if (this.pondMesh) {
      this.group.remove(this.pondMesh);
      this.pondMesh.geometry.dispose();
      this.pondMesh = null;
    }

    const positions: number[] = [];
    const calmFactors: number[] = [];
    const indices: number[] = [];
    const tuck = BLOCK_WORLD_SIZE * 0.45;

    for (let tz = 1; tz < TERRAIN_TEX_SIZE - 1; tz++) {
      const row = tz * TERRAIN_TEX_SIZE;
      const wz = tz - HALF_TEX_CELLS;
      for (let tx = 1; tx < TERRAIN_TEX_SIZE - 1; tx++) {
        const idx = row + tx;
        const w = this.waterGrid[idx];
        if (w <= SEA_LEVEL_STEPS) continue;
        const h = this.heightGrid[idx];
        if (w <= h) continue;

        const wx = tx - HALF_TEX_CELLS;
        const y = waterStepsToWorldY(w);

        const padW = this.heightGrid[idx - 1] >= w ? tuck : 0.0;
        const padE = this.heightGrid[idx + 1] >= w ? tuck : 0.0;
        const padN = this.heightGrid[idx - TERRAIN_TEX_SIZE] >= w ? tuck : 0.0;
        const padS = this.heightGrid[idx + TERRAIN_TEX_SIZE] >= w ? tuck : 0.0;

        const x0 = wx * BLOCK_WORLD_SIZE - padW;
        const x1 = (wx + 1) * BLOCK_WORLD_SIZE + padE;
        const z0 = wz * BLOCK_WORLD_SIZE - padN;
        const z1 = (wz + 1) * BLOCK_WORLD_SIZE + padS;

        const base = positions.length / 3;
        positions.push(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0);
        calmFactors.push(0.22, 0.22, 0.22, 0.22);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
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
    u.uSunColor.value.copy(lighting.sunColor);
    u.uSkyHorizon.value.copy(lighting.skyHorizonColor);
    u.uSkyZenith.value.copy(lighting.skyZenithColor);
    u.uShallowColor.value.copy(lighting.waterShallowColor);
    u.uDeepColor.value.copy(lighting.waterDeepColor);
    u.uFoamColor.value.copy(lighting.foamColor);
  }

  /**
   * O(1) water depth query in 0.125u height-steps below SEA_LEVEL_STEPS.
   * Positive = underwater ocean/shoal depth; <= 0 = dry land at or above sea level.
   */
  public sampleOceanDepthStepsAtWorld(worldX: number, worldZ: number): number {
    const tx = Math.floor(worldX / BLOCK_WORLD_SIZE) + HALF_TEX_CELLS;
    const tz = Math.floor(worldZ / BLOCK_WORLD_SIZE) + HALF_TEX_CELLS;
    if (tx < 0 || tx >= TERRAIN_TEX_SIZE || tz < 0 || tz >= TERRAIN_TEX_SIZE) {
      return SEA_LEVEL_STEPS;
    }
    return SEA_LEVEL_STEPS - this.heightGrid[tz * TERRAIN_TEX_SIZE + tx];
  }

  public dispose(): void {
    this.oceanMesh.geometry.dispose();
    this.pondMesh?.geometry.dispose();
    this.terrainDataTexture.dispose();
    this.material.dispose();
  }
}
