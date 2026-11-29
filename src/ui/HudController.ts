import { MilestoneTier } from '../core/progression/MilestoneDefinitions';
import { ProgressionEngine, ProgressionStatus } from '../core/progression/ProgressionEngine';
import { SculptToolId } from '../core/tools/TerrainSculptor';
import { ViewportControlMode } from '../input/GestureController';
import { TIME_PRESETS } from '../render/lighting/TimeOfDayPresets';
import { PREFAB_CATALOG, PrefabMetadata } from '../render/prefabs/PrefabCatalog';
import { GraphicsQuality } from '../render/SceneManager';
import { DEFAULT_SLOTS } from '../storage/IslandSaveStore';
import { GameIconName, renderGameIcon } from './GameIcons';

export type DockCategory = 'sculpt' | 'paint' | 'flora' | 'buildings';

export interface HudCallbacks {
  onSelectViewportControl: (mode: ViewportControlMode) => void;
  onSelectBrushTool: (tool: SculptToolId) => void;
  onSelectPrefab: (prefabId: string) => void;
  onSelectRadius: (radius: number) => void;
  onRotatePlacement: () => number;
  onToggleSandbox: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleMute: () => boolean;
  onTimeOfDayChange: (t: number) => void;
  onSelectGraphicsQuality: (quality: GraphicsQuality) => void;
  onSelectSaveSlot: (slotId: string) => void;
  onResetCurrentSlot: () => void;
  onExportIsland: () => void;
  onImportIslandFile: (file: File) => void;
}

interface BrushButtonSpec {
  id: SculptToolId;
  label: string;
  icon: GameIconName;
  hint: string;
  category: 'sculpt' | 'paint';
}

const BRUSH_BUTTONS: ReadonlyArray<BrushButtonSpec> = [
  { id: 'raise', label: 'Add Land', icon: 'island', hint: 'Raise sandbars & soft rolling hills', category: 'sculpt' },
  { id: 'smooth', label: 'Smooth', icon: 'waves', hint: 'Soften cliffs into gradual slopes', category: 'sculpt' },
  { id: 'lower', label: 'Carve', icon: 'dig-dug', hint: 'Lower terrain or dig ocean coves', category: 'sculpt' },
  { id: 'pond', label: 'Pond', icon: 'water-drop', hint: 'Carve & fill calm freshwater ponds', category: 'sculpt' },

  { id: 'paint_grass', label: 'Meadow', icon: 'high-grass', hint: 'Paint lush clover grass & wildflowers', category: 'paint' },
  { id: 'paint_sand', label: 'Beach', icon: 'sand-castle', hint: 'Paint sunlit sandy shores & dunes', category: 'paint' },
  { id: 'paint_stone', label: 'Stone', icon: 'stone-block', hint: 'Paint highland limestone terraces', category: 'paint' },
  { id: 'paint_path', label: 'Path & Bridge', icon: 'stone-path', hint: 'Cobblestone paths + auto wooden bridges over water!', category: 'paint' },
];

const VIEWPORT_CONTROLS: ReadonlyArray<{
  id: ViewportControlMode;
  label: string;
  icon: GameIconName;
  hint: string;
}> = [
  { id: 'orbit', label: 'Orbit', icon: 'compass', hint: '1-touch Orbit: Drag to rotate camera' },
  { id: 'pan', label: 'Pan', icon: 'move', hint: '1-touch Pan: Drag to move camera' },
  { id: 'zoom', label: 'Zoom', icon: 'magnifying-glass', hint: '1-touch Zoom: Drag up/down to zoom' },
];

const CATEGORY_TABS: ReadonlyArray<{ id: DockCategory; label: string; icon: GameIconName }> = [
  { id: 'sculpt', label: 'Sculpt', icon: 'hills' },
  { id: 'paint', label: 'Paint', icon: 'paint-brush' },
  { id: 'flora', label: 'Flora', icon: 'pine-tree' },
  { id: 'buildings', label: 'Build', icon: 'hammer-nails' },
];

export class HudController {
  private readonly root: HTMLElement;
  private readonly progression: ProgressionEngine;
  private readonly callbacks: HudCallbacks;

  private activeCategory: DockCategory = 'sculpt';
  private activeMode: 'viewport' | 'brush' | 'prefab' = 'viewport';
  private activeViewportMode: ViewportControlMode | null = 'orbit';
  private activeBrushTool: SculptToolId = 'raise';
  private activePrefabId: string | null = null;
  private activeRadius = 6;
  private activeSlotId = DEFAULT_SLOTS[0].slotId;
  private graphicsQuality: GraphicsQuality = 'performance';
  private rotationQuarter = 0;
  private milestonePopoverOpen = false;
  private saveModalOpen = false;
  private toastTimer: number | null = null;

  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private sandboxBtn!: HTMLButtonElement;
  private milestoneBtn!: HTMLButtonElement;
  private milestonePopover!: HTMLElement;
  private saveModal!: HTMLElement;
  private toastEl!: HTMLElement;
  private timeSlider!: HTMLInputElement;
  private hintBanner!: HTMLElement;
  private sizeGroup!: HTMLElement;
  private rotateBtn!: HTMLButtonElement;
  private dockItemsRow!: HTMLElement;

  constructor(root: HTMLElement, progression: ProgressionEngine, callbacks: HudCallbacks) {
    this.root = root;
    this.progression = progression;
    this.callbacks = callbacks;
    this.renderShell();
    this.renderDockItems();
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <header class="hud-topbar">
        <div class="left-cluster">
          <button class="brand-pill" id="btn-islands" title="Switch or Export Island Slots">
            <span class="brand-dot"></span>
            <span class="brand-title">Pocket Atoll</span>
            <span class="slot-caret">▾</span>
          </button>

          <button class="milestone-pill" id="btn-milestone" title="View Cozy Ecosystem Progress">
            <span class="pill-icon-slot" id="milestone-icon">${renderGameIcon('island', 'gi-icon gi-sm')}</span>
            <span id="milestone-title">Sunlit Sandbar</span>
            <span class="mini-progress-track"><span class="mini-progress-fill" id="milestone-bar"></span></span>
          </button>

          <button class="sandbox-pill" id="btn-sandbox" title="Toggle Free-Build Creative Sandbox Mode">
            ${renderGameIcon('sparkles', 'gi-icon gi-sm')}
            <span>Sandbox</span>
          </button>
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
          <button class="icon-btn" id="btn-undo" title="Undo (Ctrl+Z)" aria-label="Undo" disabled>
            ${renderGameIcon('anticlockwise-rotation', 'gi-icon gi-md')}
          </button>
          <button class="icon-btn" id="btn-redo" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled>
            ${renderGameIcon('clockwise-rotation', 'gi-icon gi-md')}
          </button>
          <button class="icon-btn" id="btn-audio" title="Toggle cozy soundscape" aria-label="Toggle audio">
            ${renderGameIcon('speaker', 'gi-icon gi-md')}
          </button>
        </div>
      </header>

      <div class="milestone-popover hidden" id="milestone-popover"></div>

      <div class="milestone-toast hidden" id="milestone-toast" role="status" aria-live="polite"></div>

      <aside class="viewport-rail" role="group" aria-label="1-touch viewport controls">
        ${VIEWPORT_CONTROLS.map(
          (v) => `
            <button
              class="viewport-btn ${this.activeMode === 'viewport' && this.activeViewportMode === v.id ? 'active' : ''}"
              data-viewport="${v.id}"
              title="${v.hint}"
              aria-label="${v.label}"
            >
              ${renderGameIcon(v.icon, 'gi-icon gi-md')}
              <span>${v.label}</span>
            </button>
          `
        ).join('')}
      </aside>

      <div class="modal-backdrop hidden" id="save-modal">
        <div class="modal-card">
          <div class="modal-header">
            <h3>Islands &amp; Settings</h3>
            <button class="close-btn" id="btn-close-modal" aria-label="Close">
              ${renderGameIcon('cancel', 'gi-icon gi-sm')}
            </button>
          </div>

          <div class="quality-section">
            <div class="quality-label-row">
              <span class="quality-heading">${renderGameIcon('sun', 'gi-icon gi-xs')} <span>Graphics &amp; Lighting</span></span>
              <span class="quality-sub" id="quality-desc">60fps iPad mode (baked lightmap &amp; static shadows)</span>
            </div>
            <div class="quality-toggle" role="group" aria-label="Graphics quality">
              <button class="quality-btn ${this.graphicsQuality === 'high' ? 'active' : ''}" data-quality="high">High Quality</button>
              <button class="quality-btn ${this.graphicsQuality === 'performance' ? 'active' : ''}" data-quality="performance">Performance</button>
            </div>
          </div>

          <p class="modal-sub">Your islands save automatically offline to your device.</p>
          <div class="slot-list" id="slot-list"></div>
          <div class="modal-actions">
            <button class="secondary-btn" id="btn-fresh-seed">
              ${renderGameIcon('sprout', 'gi-icon gi-sm')}
              <span>New Seed</span>
            </button>
            <button class="secondary-btn" id="btn-export-json">
              ${renderGameIcon('cloud-download', 'gi-icon gi-sm')}
              <span>Export</span>
            </button>
            <label class="secondary-btn file-label">
              ${renderGameIcon('cloud-upload', 'gi-icon gi-sm')}
              <span>Import</span>
              <input type="file" id="input-import-json" accept="application/json,.json" hidden />
            </label>
          </div>
        </div>
      </div>

      <footer class="hud-bottom">
        <div class="dock-meta-row">
          <span class="tool-hint" id="tool-hint-text">1-touch Orbit: Drag to rotate camera</span>
          <div class="size-selector" id="size-group" role="group" aria-label="Brush size">
            <button class="size-chip" data-radius="3" title="Small brush">S</button>
            <button class="size-chip active" data-radius="6" title="Medium brush">M</button>
            <button class="size-chip" data-radius="10" title="Large brush">L</button>
          </div>
          <button class="rotate-chip hidden" id="btn-rotate" title="Rotate 90° (R)">
            ${renderGameIcon('clockwise-rotation', 'gi-icon gi-xs')}
            <span id="rotate-deg-label">0°</span>
          </button>
        </div>

        <div class="dock-shell">
          <div class="category-tabs" role="tablist" aria-label="Tool categories">
            ${CATEGORY_TABS.map(
              (c) => `
                <button class="cat-tab ${c.id === this.activeCategory ? 'active' : ''}" data-cat="${c.id}">
                  ${renderGameIcon(c.icon, 'gi-icon gi-xs')}
                  <span>${c.label}</span>
                </button>
              `
            ).join('')}
          </div>
          <nav class="tool-dock" id="dock-items-row" aria-label="Active category tools"></nav>
        </div>
      </footer>
    `;

    this.undoBtn = this.root.querySelector('#btn-undo')!;
    this.redoBtn = this.root.querySelector('#btn-redo')!;
    this.muteBtn = this.root.querySelector('#btn-audio')!;
    this.sandboxBtn = this.root.querySelector('#btn-sandbox')!;
    this.milestoneBtn = this.root.querySelector('#btn-milestone')!;
    this.milestonePopover = this.root.querySelector('#milestone-popover')!;
    this.saveModal = this.root.querySelector('#save-modal')!;
    this.toastEl = this.root.querySelector('#milestone-toast')!;
    this.timeSlider = this.root.querySelector('.time-slider')!;
    this.hintBanner = this.root.querySelector('#tool-hint-text')!;
    this.sizeGroup = this.root.querySelector('#size-group')!;
    this.rotateBtn = this.root.querySelector('#btn-rotate')!;
    this.dockItemsRow = this.root.querySelector('#dock-items-row')!;

    this.root.querySelectorAll<HTMLButtonElement>('.viewport-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.viewport as ViewportControlMode;
        this.selectViewportControl(mode);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('.cat-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        this.activeCategory = tab.dataset.cat as DockCategory;
        this.root.querySelectorAll('.cat-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        this.renderDockItems();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('.size-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.activeRadius = Number(chip.dataset.radius ?? 6);
        this.root.querySelectorAll('.size-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        this.callbacks.onSelectRadius(this.activeRadius);
      });
    });

    this.rotateBtn.addEventListener('click', () => {
      this.rotationQuarter = this.callbacks.onRotatePlacement();
      this.syncRotationAngle(this.rotationQuarter);
    });

    this.sandboxBtn.addEventListener('click', () => {
      this.callbacks.onToggleSandbox();
    });

    this.milestoneBtn.addEventListener('click', () => {
      this.milestonePopoverOpen = !this.milestonePopoverOpen;
      this.milestonePopover.classList.toggle('hidden', !this.milestonePopoverOpen);
    });

    this.root.querySelector('#btn-islands')!.addEventListener('click', () => {
      this.saveModalOpen = !this.saveModalOpen;
      this.renderSlotList();
      this.saveModal.classList.toggle('hidden', !this.saveModalOpen);
    });

    this.root.querySelector('#btn-close-modal')!.addEventListener('click', () => {
      this.saveModalOpen = false;
      this.saveModal.classList.add('hidden');
    });

    this.saveModal.addEventListener('click', (e) => {
      if (e.target === this.saveModal) {
        this.saveModalOpen = false;
        this.saveModal.classList.add('hidden');
      }
    });

    this.root.querySelector('#btn-fresh-seed')!.addEventListener('click', () => {
      this.callbacks.onResetCurrentSlot();
      this.saveModalOpen = false;
      this.saveModal.classList.add('hidden');
    });

    this.root.querySelector('#btn-export-json')!.addEventListener('click', () => {
      this.callbacks.onExportIsland();
    });

    this.root.querySelectorAll<HTMLButtonElement>('.quality-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = (btn.dataset.quality as GraphicsQuality) || 'high';
        this.setGraphicsQualityVisual(q);
        this.callbacks.onSelectGraphicsQuality(q);
      });
    });

    const importInput = this.root.querySelector('#input-import-json') as HTMLInputElement;
    importInput.addEventListener('change', () => {
      const file = importInput.files?.[0];
      if (file) {
        this.callbacks.onImportIslandFile(file);
        importInput.value = '';
        this.saveModalOpen = false;
        this.saveModal.classList.add('hidden');
      }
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
      this.muteBtn.innerHTML = renderGameIcon(muted ? 'speaker-off' : 'speaker', 'gi-icon gi-md');
    });
  }

  private renderSlotList(): void {
    const listEl = this.root.querySelector('#slot-list')!;
    listEl.innerHTML = DEFAULT_SLOTS.map(
      (s) => `
        <button class="slot-item ${s.slotId === this.activeSlotId ? 'active' : ''}" data-slot="${s.slotId}">
          <span class="slot-name">${renderGameIcon('island', 'gi-icon gi-sm')} <span>${s.name}</span></span>
          <span class="slot-badge">${s.slotId === this.activeSlotId ? 'Active' : 'Load'}</span>
        </button>
      `
    ).join('');

    listEl.querySelectorAll<HTMLButtonElement>('.slot-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slotId = btn.dataset.slot!;
        if (slotId !== this.activeSlotId) {
          this.activeSlotId = slotId;
          this.callbacks.onSelectSaveSlot(slotId);
        }
        this.saveModalOpen = false;
        this.saveModal.classList.add('hidden');
      });
    });
  }

  public setActiveSlotVisual(slotId: string, timeOfDay: number): void {
    this.activeSlotId = slotId;
    this.timeSlider.value = String(timeOfDay);
    this.updateActiveTimeChip(timeOfDay);
  }

  public setGraphicsQualityVisual(quality: GraphicsQuality): void {
    this.graphicsQuality = quality;
    this.root.querySelectorAll<HTMLButtonElement>('.quality-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.quality === quality);
    });
    const descEl = this.root.querySelector('#quality-desc');
    if (descEl) {
      descEl.textContent =
        quality === 'high'
          ? '3D PointLights & crisp dynamic shadows'
          : 'Baked Dusk lighting & battery saver for large islands';
    }
  }

  public syncRotationAngle(quarterTurns: number): void {
    this.rotationQuarter = quarterTurns;
    const degEl = this.root.querySelector('#rotate-deg-label');
    if (degEl) degEl.textContent = `${quarterTurns * 90}°`;
  }

  public renderDockItems(): void {
    if (this.activeCategory === 'sculpt' || this.activeCategory === 'paint') {
      const items = BRUSH_BUTTONS.filter((b) => b.category === this.activeCategory);
      this.dockItemsRow.innerHTML = items
        .map((b) => {
          const unlocked = this.progression.isToolUnlocked(b.id);
          const isActive = this.activeMode === 'brush' && this.activeBrushTool === b.id;
          const lockTier = unlocked ? '' : this.progression.getToolUnlockTierTitle(b.id) ?? '';
          return `
            <button
              class="tool-btn ${isActive ? 'active' : ''} ${unlocked ? '' : 'locked'}"
              data-brush="${b.id}"
              data-unlocked="${unlocked}"
              data-locktier="${lockTier}"
              title="${unlocked ? b.hint : `Unlocks at ${lockTier} (or enable Sandbox)`}"
            >
              <span class="tool-icon">
                ${renderGameIcon(b.icon, 'gi-icon gi-lg')}
                ${unlocked ? '' : `<span class="lock-tag">${renderGameIcon('padlock', 'gi-icon gi-lock')}</span>`}
              </span>
              <span class="tool-label">${b.label}</span>
            </button>
          `;
        })
        .join('');

      this.dockItemsRow.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tool = btn.dataset.brush as SculptToolId;
          const unlocked = btn.dataset.unlocked === 'true';
          if (!unlocked) {
            this.hintBanner.textContent = `Unlocks at "${btn.dataset.locktier}" — or tap Sandbox!`;
            return;
          }
          this.selectBrushTool(tool);
        });
      });
    } else {
      const prefabs = PREFAB_CATALOG.filter((p) => p.category === this.activeCategory);
      const eraseActive = this.activeMode === 'brush' && this.activeBrushTool === 'erase_prop';

      this.dockItemsRow.innerHTML =
        prefabs
          .map((p) => {
            const unlocked = this.progression.isPrefabUnlocked(p.id);
            const isActive = this.activeMode === 'prefab' && this.activePrefabId === p.id;
            const lockTier = unlocked ? '' : this.progression.getPrefabUnlockTierTitle(p.id);
            return `
              <button
                class="tool-btn ${isActive ? 'active' : ''} ${unlocked ? '' : 'locked'}"
                data-prefab="${p.id}"
                data-unlocked="${unlocked}"
                data-locktier="${lockTier}"
                title="${unlocked ? p.hint : `Unlocks at ${lockTier} (or enable Sandbox)`}"
              >
                <span class="tool-icon">
                  ${renderGameIcon(p.icon, 'gi-icon gi-lg')}
                  ${unlocked ? '' : `<span class="lock-tag">${renderGameIcon('padlock', 'gi-icon gi-lock')}</span>`}
                </span>
                <span class="tool-label">${p.label}</span>
              </button>
            `;
          })
          .join('') +
        `
          <button class="tool-btn ${eraseActive ? 'active' : ''}" data-brush="erase_prop" title="Clear trees, props, or bridges">
            <span class="tool-icon">${renderGameIcon('broom', 'gi-icon gi-lg')}</span>
            <span class="tool-label">Clear</span>
          </button>
        `;

      this.dockItemsRow.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.dataset.brush === 'erase_prop') {
            this.selectBrushTool('erase_prop');
            return;
          }
          const prefabId = btn.dataset.prefab!;
          const unlocked = btn.dataset.unlocked === 'true';
          if (!unlocked) {
            this.hintBanner.textContent = `Unlocks at "${btn.dataset.locktier}" — or tap Sandbox!`;
            return;
          }
          const meta = PREFAB_CATALOG.find((p) => p.id === prefabId)!;
          this.selectPrefabItem(meta);
        });
      });
    }

    this.syncMetaRowControls();
  }

  private selectViewportControl(mode: ViewportControlMode): void {
    this.activeMode = 'viewport';
    this.activeViewportMode = mode;
    this.activePrefabId = null;

    const spec = VIEWPORT_CONTROLS.find((v) => v.id === mode);
    if (spec) this.hintBanner.textContent = spec.hint;

    this.syncViewportRail();
    this.renderDockItems();
    this.callbacks.onSelectViewportControl(mode);
  }

  private syncViewportRail(): void {
    this.root.querySelectorAll<HTMLButtonElement>('.viewport-btn').forEach((btn) => {
      const isMatch = this.activeMode === 'viewport' && btn.dataset.viewport === this.activeViewportMode;
      btn.classList.toggle('active', isMatch);
    });
  }

  private selectBrushTool(tool: SculptToolId): void {
    this.activeMode = 'brush';
    this.activeViewportMode = null;
    this.activeBrushTool = tool;
    this.activePrefabId = null;

    if (tool === 'erase_prop') {
      this.hintBanner.textContent = 'Drag to clear placed trees, buildings, or bridges';
    } else {
      const spec = BRUSH_BUTTONS.find((b) => b.id === tool);
      if (spec) this.hintBanner.textContent = spec.hint;
    }

    this.syncViewportRail();
    this.renderDockItems();
    this.callbacks.onSelectBrushTool(tool);
  }

  private selectPrefabItem(meta: PrefabMetadata): void {
    this.activeMode = 'prefab';
    this.activeViewportMode = null;
    this.activePrefabId = meta.id;
    const actionVerb = meta.category === 'flora' ? 'Tap or drag to scatter' : 'Tap to place';
    this.hintBanner.textContent = `${actionVerb}: ${meta.hint}`;

    this.syncViewportRail();
    this.renderDockItems();
    this.callbacks.onSelectPrefab(meta.id);
  }

  private syncMetaRowControls(): void {
    const showSize = this.activeMode === 'brush';
    const prefabMeta = this.activePrefabId ? PREFAB_CATALOG.find((p) => p.id === this.activePrefabId) : undefined;
    const showRotate = this.activeMode === 'prefab' && Boolean(prefabMeta?.rotatable);

    this.sizeGroup.classList.toggle('hidden', !showSize);
    this.rotateBtn.classList.toggle('hidden', !showRotate);
  }

  public syncProgression(status: ProgressionStatus, newlyUnlocked: MilestoneTier[]): void {
    this.sandboxBtn.classList.toggle('active', status.sandboxMode);

    const iconEl = this.root.querySelector('#milestone-icon')!;
    const titleEl = this.root.querySelector('#milestone-title')!;
    const barEl = this.root.querySelector('#milestone-bar') as HTMLElement;

    const topBadgeIcon: GameIconName = status.sandboxMode ? 'sparkles' : status.currentMilestone.badgeIcon;
    iconEl.innerHTML = renderGameIcon(topBadgeIcon, 'gi-icon gi-sm');
    titleEl.textContent = status.sandboxMode ? 'Creative Sandbox' : status.currentMilestone.title;
    barEl.style.width = `${Math.round((status.sandboxMode ? 1 : status.overallNextFraction) * 100)}%`;

    if (status.sandboxMode) {
      this.milestonePopover.innerHTML = `
        <div class="pop-title">${renderGameIcon('sparkles', 'gi-icon gi-sm')} <span>Creative Sandbox Active</span></div>
        <p class="pop-desc">All tools, flora, landmarks, and the full 256×256 sanctuary sea are unlocked for free customization.</p>
        <div class="pop-stats">
          <span>${renderGameIcon('island', 'gi-icon gi-xs')} Land: ${status.metrics.landAreaUnits}</span>
          <span>${renderGameIcon('pine-tree', 'gi-icon gi-xs')} Flora: ${status.metrics.natureCount}</span>
          <span>${renderGameIcon('house', 'gi-icon gi-xs')} Built: ${status.metrics.buildingCount}</span>
        </div>
      `;
    } else if (status.nextMilestone) {
      this.milestonePopover.innerHTML = `
        <div class="pop-title">Next: ${renderGameIcon(status.nextMilestone.badgeIcon, 'gi-icon gi-sm')} <span>${status.nextMilestone.title}</span></div>
        <ul class="pop-checklist">
          ${status.nextConditions
            .map(
              (c) => `
                <li class="${c.met ? 'met' : ''}">
                  <span class="cond-row">
                    <span class="cond-check">${c.met ? renderGameIcon('check-mark', 'gi-icon gi-xs') : '<span class="cond-dot"></span>'}</span>
                    <span>${c.description}</span>
                  </span>
                  <strong>${c.current}/${c.target}</strong>
                </li>
              `
            )
            .join('')}
        </ul>
      `;
    } else {
      this.milestonePopover.innerHTML = `
        <div class="pop-title">${renderGameIcon('lotus-flower', 'gi-icon gi-sm')} <span>Flourishing Sanctuary Reached!</span></div>
        <p class="pop-desc">Every ecosystem tier and island tool is unlocked. Enjoy shaping your sanctuary!</p>
      `;
    }

    this.renderDockItems();

    if (newlyUnlocked.length > 0) {
      const latest = newlyUnlocked[newlyUnlocked.length - 1];
      this.showMilestoneToast(latest);
    }
  }

  private showMilestoneToast(tier: MilestoneTier): void {
    this.toastEl.innerHTML = `
      <span class="toast-badge">${renderGameIcon(tier.badgeIcon, 'gi-icon gi-toast')}</span>
      <div>
        <div class="toast-heading">${tier.title} Unlocked!</div>
        <div class="toast-body">${tier.celebrationText}</div>
      </div>
    `;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, 4600);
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
