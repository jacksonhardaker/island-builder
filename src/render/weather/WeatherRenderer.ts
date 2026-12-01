import * as THREE from 'three';
import { WeatherState } from '../../core/weather/WeatherController';

const RAIN_COUNT = 260;
const SNOW_COUNT = 220;
const FIELD_RADIUS = 17;
const FIELD_HEIGHT = 15;

interface ParticleSeed {
  x: number;
  y: number;
  z: number;
  speed: number;
  phase: number;
  scale: number;
}

function makeSeeds(count: number, seedOffset: number): ParticleSeed[] {
  const out: ParticleSeed[] = [];
  let s = 12345 + seedOffset * 997;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    out.push({
      x: (rand() * 2 - 1) * FIELD_RADIUS,
      y: rand() * FIELD_HEIGHT,
      z: (rand() * 2 - 1) * FIELD_RADIUS,
      speed: 0.8 + rand() * 0.45,
      phase: rand() * Math.PI * 2,
      scale: 0.75 + rand() * 0.55,
    });
  }
  return out;
}

/**
 * Pooled instanced precipitation renderer for Rain & Snow.
 * Centered dynamically around the camera target with zero per-frame allocations.
 */
export class WeatherRenderer {
  public readonly group = new THREE.Group();

  private readonly rainGeo: THREE.BoxGeometry;
  private readonly rainMat: THREE.MeshBasicMaterial;
  private readonly rainBatch: THREE.InstancedMesh;
  private readonly rainSeeds: ParticleSeed[];

  private readonly snowGeo: THREE.BoxGeometry;
  private readonly snowMat: THREE.MeshBasicMaterial;
  private readonly snowBatch: THREE.InstancedMesh;
  private readonly snowSeeds: ParticleSeed[];

  private readonly posScratch = new THREE.Vector3();
  private readonly quatScratch = new THREE.Quaternion();
  private readonly eulerScratch = new THREE.Euler();
  private readonly scaleScratch = new THREE.Vector3();
  private readonly matScratch = new THREE.Matrix4();
  private readonly hiddenMat = new THREE.Matrix4();

  constructor() {
    this.hiddenMat.makeScale(0.0001, 0.0001, 0.0001);
    this.hiddenMat.setPosition(0, -100, 0);

    this.rainGeo = new THREE.BoxGeometry(0.022, 0.36, 0.022);
    this.rainMat = new THREE.MeshBasicMaterial({
      color: '#cfe7ff',
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.rainBatch = new THREE.InstancedMesh(this.rainGeo, this.rainMat, RAIN_COUNT);
    this.rainBatch.frustumCulled = false;
    this.rainBatch.visible = false;
    this.rainSeeds = makeSeeds(RAIN_COUNT, 1);

    this.snowGeo = new THREE.BoxGeometry(0.068, 0.068, 0.068);
    this.snowMat = new THREE.MeshBasicMaterial({
      color: '#f5faff',
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });
    this.snowBatch = new THREE.InstancedMesh(this.snowGeo, this.snowMat, SNOW_COUNT);
    this.snowBatch.frustumCulled = false;
    this.snowBatch.visible = false;
    this.snowSeeds = makeSeeds(SNOW_COUNT, 2);

    this.group.add(this.rainBatch, this.snowBatch);
  }

  public update(dt: number, elapsedSec: number, center: THREE.Vector3, weather: WeatherState): void {
    const clampedDt = Math.min(dt, 0.1);
    const wind = weather.windStrength;

    // 1. Rain streaks
    if (weather.rainIntensity > 0.02) {
      this.rainBatch.visible = true;
      this.rainMat.opacity = 0.22 + weather.rainIntensity * 0.34;
      const activeCount = Math.max(1, Math.round(RAIN_COUNT * weather.rainIntensity));
      const fallSpeed = 12.5 + weather.rainIntensity * 4.5;
      const slantX = wind * 1.45;
      this.eulerScratch.set(0, 0, Math.atan2(slantX, fallSpeed));
      this.quatScratch.setFromEuler(this.eulerScratch);

      for (let i = 0; i < RAIN_COUNT; i++) {
        if (i >= activeCount) {
          this.rainBatch.setMatrixAt(i, this.hiddenMat);
          continue;
        }
        const p = this.rainSeeds[i];
        p.y -= fallSpeed * p.speed * clampedDt;
        p.x += slantX * p.speed * clampedDt;
        if (p.y < 0.5) p.y += FIELD_HEIGHT;
        if (p.x > FIELD_RADIUS) p.x -= FIELD_RADIUS * 2;
        if (p.x < -FIELD_RADIUS) p.x += FIELD_RADIUS * 2;

        this.posScratch.set(center.x + p.x, center.y - 1.5 + p.y, center.z + p.z);
        this.scaleScratch.set(1, p.scale, 1);
        this.matScratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);
        this.rainBatch.setMatrixAt(i, this.matScratch);
      }
      this.rainBatch.instanceMatrix.needsUpdate = true;
    } else if (this.rainBatch.visible) {
      this.rainBatch.visible = false;
    }

    // 2. Gently tumbling snowflakes
    if (weather.snowIntensity > 0.02) {
      this.snowBatch.visible = true;
      this.snowMat.opacity = 0.35 + weather.snowIntensity * 0.52;
      const activeCount = Math.max(1, Math.round(SNOW_COUNT * weather.snowIntensity));
      const fallSpeed = 1.65 + weather.snowIntensity * 0.45;

      for (let i = 0; i < SNOW_COUNT; i++) {
        if (i >= activeCount) {
          this.snowBatch.setMatrixAt(i, this.hiddenMat);
          continue;
        }
        const p = this.snowSeeds[i];
        p.y -= fallSpeed * p.speed * clampedDt;
        p.x += (wind * 0.55 + Math.sin(elapsedSec * 1.4 + p.phase) * 0.45) * clampedDt;
        p.z += Math.cos(elapsedSec * 1.1 + p.phase) * 0.35 * clampedDt;

        if (p.y < 0.2) p.y += FIELD_HEIGHT;
        if (p.x > FIELD_RADIUS) p.x -= FIELD_RADIUS * 2;
        if (p.x < -FIELD_RADIUS) p.x += FIELD_RADIUS * 2;
        if (p.z > FIELD_RADIUS) p.z -= FIELD_RADIUS * 2;
        if (p.z < -FIELD_RADIUS) p.z += FIELD_RADIUS * 2;

        this.posScratch.set(center.x + p.x, center.y - 1.5 + p.y, center.z + p.z);
        this.eulerScratch.set(
          elapsedSec * 0.9 + p.phase,
          elapsedSec * 1.1 + p.phase,
          0
        );
        this.quatScratch.setFromEuler(this.eulerScratch);
        this.scaleScratch.setScalar(p.scale);
        this.matScratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);
        this.snowBatch.setMatrixAt(i, this.matScratch);
      }
      this.snowBatch.instanceMatrix.needsUpdate = true;
    } else if (this.snowBatch.visible) {
      this.snowBatch.visible = false;
    }
  }

  public dispose(): void {
    this.rainBatch.dispose();
    this.snowBatch.dispose();
    this.rainGeo.dispose();
    this.rainMat.dispose();
    this.snowGeo.dispose();
    this.snowMat.dispose();
  }
}
