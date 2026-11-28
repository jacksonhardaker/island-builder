import * as THREE from 'three';

const FULLSCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const BLUR_H_FRAGMENT = /* glsl */ `
  uniform sampler2D uInputTex;
  uniform vec2 uTexelSize;
  varying vec2 vUv;

  void main() {
    vec3 sum = texture2D(uInputTex, vUv).rgb * 0.227027;
    sum += texture2D(uInputTex, vUv + vec2(uTexelSize.x * 1.384615, 0.0)).rgb * 0.316216;
    sum += texture2D(uInputTex, vUv - vec2(uTexelSize.x * 1.384615, 0.0)).rgb * 0.316216;
    sum += texture2D(uInputTex, vUv + vec2(uTexelSize.x * 3.230769, 0.0)).rgb * 0.070270;
    sum += texture2D(uInputTex, vUv - vec2(uTexelSize.x * 3.230769, 0.0)).rgb * 0.070270;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

const COMPOSITE_TILT_SHIFT_FRAGMENT = /* glsl */ `
  uniform sampler2D uSharpTex;
  uniform sampler2D uBlurHTex;
  uniform vec2 uBlurTexelSize;
  uniform float uFocusCenterY;
  uniform float uBlurStrength;
  varying vec2 vUv;

  vec3 acesFilm(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  vec3 linearToSRGB(vec3 linearRGB) {
    vec3 higher = pow(max(linearRGB, vec3(0.0)), vec3(1.0 / 2.4)) * 1.055 - 0.055;
    vec3 lower = linearRGB * 12.92;
    return mix(higher, lower, lessThanEqual(linearRGB, vec3(0.0031308)));
  }

  void main() {
    vec3 sharpCol = texture2D(uSharpTex, vUv).rgb;

    // Complete 2nd separable vertical blur pass on half-res target
    vec3 blurredCol = texture2D(uBlurHTex, vUv).rgb * 0.227027;
    blurredCol += texture2D(uBlurHTex, vUv + vec2(0.0, uBlurTexelSize.y * 1.384615)).rgb * 0.316216;
    blurredCol += texture2D(uBlurHTex, vUv - vec2(0.0, uBlurTexelSize.y * 1.384615)).rgb * 0.316216;
    blurredCol += texture2D(uBlurHTex, vUv + vec2(0.0, uBlurTexelSize.y * 3.230769)).rgb * 0.070270;
    blurredCol += texture2D(uBlurHTex, vUv - vec2(0.0, uBlurTexelSize.y * 3.230769)).rgb * 0.070270;

    // Asymmetric miniature tilt-shift band: crisp diorama center, dreamy foreground & distant horizon blur
    float distY = vUv.y - uFocusCenterY;
    float bandMetric = distY > 0.0 ? distY * 1.15 : abs(distY) * 1.35;
    float tiltMask = smoothstep(0.11, 0.44, bandMetric) * uBlurStrength;

    vec3 col = mix(sharpCol, blurredCol, clamp(tiltMask, 0.0, 0.92));

    // Gentle miniature color boost & warm diorama vignette in linear space
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(luma), col, 1.12); // tactile toy saturation

    float vigDist = length((vUv - 0.5) * vec2(1.05, 0.95));
    float vignette = 1.0 - smoothstep(0.38, 0.88, vigDist) * 0.18;
    col *= vignette;

    // ACES Filmic tone mapping + exact sRGB output encoding
    vec3 mapped = acesFilm(col * 1.04);
    gl_FragColor = vec4(linearToSRGB(mapped), 1.0);
  }
`;

export class TiltShiftComposer {
  private readonly renderer: THREE.WebGLRenderer;
  private sceneTarget: THREE.WebGLRenderTarget;
  private blurTargetH: THREE.WebGLRenderTarget;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadMesh: THREE.Mesh;
  private readonly blurHMaterial: THREE.ShaderMaterial;
  private readonly compositeMaterial: THREE.ShaderMaterial;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.renderer = renderer;

    const targetOptions: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    };

    this.sceneTarget = new THREE.WebGLRenderTarget(width, height, targetOptions);
    this.blurTargetH = new THREE.WebGLRenderTarget(
      Math.max(2, Math.floor(width * 0.5)),
      Math.max(2, Math.floor(height * 0.5)),
      { ...targetOptions, depthBuffer: false }
    );

    this.blurHMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: BLUR_H_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uInputTex: { value: this.sceneTarget.texture },
        uTexelSize: { value: new THREE.Vector2(1 / this.blurTargetH.width, 1 / this.blurTargetH.height) },
      },
    });

    this.compositeMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: COMPOSITE_TILT_SHIFT_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uSharpTex: { value: this.sceneTarget.texture },
        uBlurHTex: { value: this.blurTargetH.texture },
        uBlurTexelSize: { value: new THREE.Vector2(1 / this.blurTargetH.width, 1 / this.blurTargetH.height) },
        uFocusCenterY: { value: 0.48 },
        uBlurStrength: { value: 0.88 },
      },
    });

    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadMesh = new THREE.Mesh(quadGeo, this.blurHMaterial);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
  }

  public setSize(pixelWidth: number, pixelHeight: number): void {
    const w = Math.max(2, Math.floor(pixelWidth));
    const h = Math.max(2, Math.floor(pixelHeight));
    const halfW = Math.max(2, Math.floor(w * 0.5));
    const halfH = Math.max(2, Math.floor(h * 0.5));

    this.sceneTarget.setSize(w, h);
    this.blurTargetH.setSize(halfW, halfH);

    this.blurHMaterial.uniforms.uTexelSize.value.set(1 / halfW, 1 / halfH);
    this.compositeMaterial.uniforms.uBlurTexelSize.value.set(1 / halfW, 1 / halfH);
  }

  public setTiltShiftParams(focusCenterY: number, blurStrength: number): void {
    this.compositeMaterial.uniforms.uFocusCenterY.value = focusCenterY;
    this.compositeMaterial.uniforms.uBlurStrength.value = blurStrength;
  }

  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    // Pass 1: Render 3D miniature world into crisp HDR linear target
    this.renderer.setRenderTarget(this.sceneTarget);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    // Pass 2: Horizontal Gaussian blur at half resolution
    this.quadMesh.material = this.blurHMaterial;
    this.renderer.setRenderTarget(this.blurTargetH);
    this.renderer.render(this.quadScene, this.quadCamera);

    // Pass 3: Vertical blur + Tilt-Shift blend + Warm Miniature Grade + ACES + sRGB to Screen
    this.quadMesh.material = this.compositeMaterial;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  public dispose(): void {
    this.sceneTarget.dispose();
    this.blurTargetH.dispose();
    this.quadMesh.geometry.dispose();
    this.blurHMaterial.dispose();
    this.compositeMaterial.dispose();
  }
}
