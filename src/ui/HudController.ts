import { SculptToolId } from '../core/tools/TerrainSculptor';
import { TIME_PRESETS } from '../render/lighting/TimeOfDayPresets';

export interface HudCallbacks {
  onSelectTool: (tool: SculptToolId) => void;
  onSelectRadius: (radius: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleMute: () => boolean;
  onTimeOfDayChange: (t: number) => void;
  onResetIsland: () => void;
}

interface ToolButtonSpec {
  id: SculptToolId;
  label: string;
  icon: string;
  hint: string;
}

const PHASE1_TOOLS: ToolButtonSpec[] = [
  { id: 'raise', label: 'Add Land', icon: '🏝️', hint: 'Raise sandbars & stepped hills' },
  { id: 'smooth', label: 'Smooth', icon: '〰️', hint: 'Soften cliffs into half-step terraces' },
  { id: 'lower', label: 'Carve', icon: '⛏️', hint: 'Lower hills or dig ocean coves' },
  { id: 'pond', label: 'Pond', icon: '💧', hint: 'Carve & fill calm freshwater ponds' },
  { id: 'paint_grass', label: 'Meadow', icon: '🌿', hint: 'Paint lush grass & wildflowers' },
  { id: 'camera', label: 'Orbit', icon: '🧭', hint: '1-finger camera orbit (2 fingers work anytime)' },
];

export class HudController {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;
  private activeTool: SculptToolId = 'raise';
  private activeRadius = 6;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private timeSlider!: HTMLInputElement;
  private hintBanner!: HTMLElement;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
    this.render();
  }

  private render(): void {
    this.root.innerHTML = `
      <header class="hud-topbar">
        <div class="brand-pill">
          <span class="brand-dot"></span>
          <span class="brand-title">Pocket Atoll</span>
        </div>

        <div class="lighting-bar" role="group" aria-label="Time of day lighting">
          <div class="time-presets">
            ${TIME_PRESETS.map(
              (p) =>
                `<button class="preset-chip" data-time="${p.t}" title="${p.label}">${p.label}</button>`
            ).join('')}
          </div>
          <input
            type="range"
            class="time-slider"
            min="0"
            max="1"
            step="0.01"
            value="0.33"
            aria-label="Sun position scrubber"
          />
        </div>

        <div class="action-cluster">
          <button class="icon-btn" id="btn-undo" title="Undo" aria-label="Undo" disabled>↶</button>
          <button class="icon-btn" id="btn-redo" title="Redo" aria-label="Redo" disabled>↷</button>
          <button class="icon-btn" id="btn-audio" title="Toggle cozy soundscape" aria-label="Toggle audio">🔊</button>
          <button class="icon-btn" id="btn-new-island" title="Generate fresh island" aria-label="New island">✨</button>
        </div>
      </header>

      <footer class="hud-bottom">
        <div class="dock-meta-row">
          <span class="tool-hint" id="tool-hint-text">Raise sandbars &amp; stepped hills</span>
          <div class="size-selector" role="group" aria-label="Brush size">
            <button class="size-chip" data-radius="3" title="Small brush">S</button>
            <button class="size-chip active" data-radius="6" title="Medium brush">M</button>
            <button class="size-chip" data-radius="10" title="Large brush">L</button>
          </div>
        </div>

        <nav class="tool-dock" aria-label="Island sculpting tools">
          ${PHASE1_TOOLS.map(
            (t) => `
              <button
                class="tool-btn ${t.id === this.activeTool ? 'active' : ''}"
                data-tool="${t.id}"
                title="${t.hint}"
              >
                <span class="tool-icon" aria-hidden="true">${t.icon}</span>
                <span class="tool-label">${t.label}</span>
              </button>
            `
          ).join('')}
        </nav>
      </footer>
    `;

    this.undoBtn = this.root.querySelector('#btn-undo') as HTMLButtonElement;
    this.redoBtn = this.root.querySelector('#btn-redo') as HTMLButtonElement;
    this.muteBtn = this.root.querySelector('#btn-audio') as HTMLButtonElement;
    this.timeSlider = this.root.querySelector('.time-slider') as HTMLInputElement;
    this.hintBanner = this.root.querySelector('#tool-hint-text') as HTMLElement;

    this.root.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tool = btn.dataset.tool as SculptToolId;
        this.activeTool = tool;
        this.root.querySelectorAll('.tool-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const spec = PHASE1_TOOLS.find((s) => s.id === tool);
        if (spec) this.hintBanner.textContent = spec.hint;
        this.callbacks.onSelectTool(tool);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('.size-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const r = Number(chip.dataset.radius ?? 1);
        this.activeRadius = r;
        this.root.querySelectorAll('.size-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        this.callbacks.onSelectRadius(this.activeRadius);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('.preset-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const t = Number(chip.dataset.time ?? 0.33);
        this.timeSlider.value = String(t);
        this.updateActiveTimeChip(t);
        this.callbacks.onTimeOfDayChange(t);
      });
    });

    this.timeSlider.addEventListener('input', () => {
      const t = Number(this.timeSlider.value);
      this.updateActiveTimeChip(t);
      this.callbacks.onTimeOfDayChange(t);
    });
    this.updateActiveTimeChip(0.33);

    this.undoBtn.addEventListener('click', () => this.callbacks.onUndo());
    this.redoBtn.addEventListener('click', () => this.callbacks.onRedo());

    this.muteBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? '🔇' : '🔊';
    });

    const resetBtn = this.root.querySelector('#btn-new-island') as HTMLButtonElement;
    resetBtn.addEventListener('click', () => this.callbacks.onResetIsland());
  }

  private updateActiveTimeChip(t: number): void {
    this.root.querySelectorAll<HTMLButtonElement>('.preset-chip').forEach((chip) => {
      const ct = Number(chip.dataset.time ?? 0);
      chip.classList.toggle('active', Math.abs(ct - t) < 0.08);
    });
  }

  public syncHistoryState(canUndo: boolean, canRedo: boolean): void {
    this.undoBtn.disabled = !canUndo;
    this.redoBtn.disabled = !canRedo;
  }
}
