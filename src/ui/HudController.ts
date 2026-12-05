import {
  DEFAULT_MATERIAL_PACK_ID,
  getMaterialPack,
  MATERIAL_PACKS,
  MaterialPackId,
  MaterialPackSpec,
} from '../core/packs/MaterialPackCatalog';
import { PackEntitlementManager } from '../core/packs/PackEntitlementManager';
import { MilestoneTier } from '../core/progression/MilestoneDefinitions';
import { ProgressionEngine, ProgressionStatus } from '../core/progression/ProgressionEngine';
import { SeasonPreference, SeasonThemeId } from '../core/seasons/SeasonalEventManager';
import { SculptToolId } from '../core/tools/TerrainSculptor';
import { getWeatherLabel } from '../core/weather/WeatherController';
import { BIOME_CATALOG, DEFAULT_BIOME_ID, IslandBiomeId, WeatherType } from '../core/world/BiomeDefinitions';
import { ViewportControlMode } from '../input/GestureController';
import {
  DEFAULT_MIDDAY_TIME,
  dialAngleRadToTime,
  TIME_PRESETS,
  timeToDialAngleDeg,
  wrapTimeOfDay,
} from '../render/lighting/TimeOfDayPresets';
import {
  BuildSubCategory,
  getPrefabMetadata,
  isPrefabAvailableInSeason,
  PREFAB_CATALOG,
  PrefabMetadata,
} from '../render/prefabs/PrefabCatalog';
import { GraphicsQuality } from '../render/SceneManager';
import { SavedIslandRecord } from '../storage/IslandSaveStore';
import { renderBiomeIcon } from './BiomeIcons';
import { GameIconName, renderGameIcon } from './GameIcons';
import { renderMaterialPackIcon } from './MaterialPackIcons';
import { renderWeatherIcon } from './WeatherIcons';

export type DockCategory = 'sculpt' | 'paint' | 'flora' | 'buildings';
export type AppViewMode = 'archipelago' | 'island';

export interface ArchipelagoLabelSpec {
  slotId: string;
  name: string;
  highestUnlockedTier: number;
  xPx: number;
  yPx: number;
  visible: boolean;
}

export interface HudCallbacks {
  onSelectViewportControl: (mode: ViewportControlMode) => void;
  onSelectEntityMode: () => void;
  onSelectBrushTool: (tool: SculptToolId) => void;
  onSelectPrefab: (prefabId: string) => void;
  onSelectMaterialPack: (packId: MaterialPackId) => void;
  onSelectRadius: (radius: number) => void;
  onToggleSandbox: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleMute: () => boolean;
  onTimeOfDayChange: (t: number) => void;
  onSelectGraphicsQuality: (quality: GraphicsQuality) => void;
  onSelectSeasonPreference: (pref: SeasonPreference) => void;
  onEnterArchipelagoView: () => void;
  onHoverArchipelagoIsland?: (slotId: string | null) => void;
  onSelectSaveSlot: (slotId: string) => void;
  onCreateNewIsland: (biomeId: IslandBiomeId, customName?: string) => void;
  onDeleteIsland: (slotId: string) => void;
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
  private readonly packEntitlements: PackEntitlementManager;
  private readonly callbacks: HudCallbacks;

  private viewMode: AppViewMode = 'archipelago';
  private activeCategory: DockCategory = 'sculpt';
  private activeBuildSubCategory: BuildSubCategory = 'structures';
  private activeMode: 'viewport' | 'select' | 'brush' | 'prefab' = 'viewport';
  private activeViewportMode: ViewportControlMode | null = 'orbit';
  private activeBrushTool: SculptToolId = 'raise';
  private activePrefabId: string | null = null;
  private activeMaterialPackId: MaterialPackId = DEFAULT_MATERIAL_PACK_ID;
  private activeRadius = 6;
  private activeSlotId = '';
  private islandsList: SavedIslandRecord[] = [];
  private pendingDeleteSlotId: string | null = null;
  private graphicsQuality: GraphicsQuality = 'performance';
  private seasonPreference: SeasonPreference = 'auto';
  private activeSeason: SeasonThemeId = 'none';
  private selectedNewBiomeId: IslandBiomeId = DEFAULT_BIOME_ID;
  private milestonePopoverOpen = false;
  private saveModalOpen = false;
  private toastTimer: number | null = null;

  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private archipelagoBtn!: HTMLButtonElement;
  private sandboxBtn!: HTMLButtonElement;
  private milestoneBtn!: HTMLButtonElement;
  private milestonePopover!: HTMLElement;
  private saveModal!: HTMLElement;
  private biomeModal!: HTMLElement;
  private biomeNameInput!: HTMLInputElement;
  private weatherBadge!: HTMLElement;
  private toastEl!: HTMLElement;
  private pwaUpdateToast!: HTMLElement;
  private pwaReloadBtn!: HTMLButtonElement;
  private pwaDismissBtn!: HTMLButtonElement;
  private pwaReloadAction: (() => Promise<void>) | null = null;
  private timeDial!: HTMLElement;
  private timeDialHighlightArc!: SVGCircleElement;
  private timeDialCenterLabel!: HTMLElement;
  private currentTimeOfDay = DEFAULT_MIDDAY_TIME;
  private timeDialDragging = false;
  private hintBanner!: HTMLElement;
  private sizeGroup!: HTMLElement;
  private buildSubRow!: HTMLElement;
  private materialPackStrip!: HTMLElement;
  private dockItemsRow!: HTMLElement;
  private viewportRail!: HTMLElement;
  private hudBottom!: HTMLElement;
  private archipelagoLabelsLayer!: HTMLElement;
  private archipelagoFooter!: HTMLElement;

  constructor(
    root: HTMLElement,
    progression: ProgressionEngine,
    packEntitlements: PackEntitlementManager,
    callbacks: HudCallbacks
  ) {
    this.root = root;
    this.progression = progression;
    this.packEntitlements = packEntitlements;
    this.callbacks = callbacks;
    this.renderShell();
    this.renderDockItems();
    this.applyViewModeVisibility();
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <header class="hud-topbar">
        <div class="left-cluster">
          <button class="favicon-menu-btn" id="btn-islands" title="Archipelago &amp; Settings" aria-label="Archipelago and Settings">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges" class="favicon-menu-img" aria-hidden="true">
              <rect width="16" height="16" rx="3" fill="#2e88a8"/>
              <rect x="2" y="11" width="12" height="3" fill="#48c4c0"/>
              <rect x="3" y="10" width="10" height="2" fill="#f3d58d"/>
              <rect x="4" y="8" width="8" height="2" fill="#7ac74f"/>
              <rect x="6" y="7" width="4" height="1" fill="#5da63b"/>
              <rect x="7" y="4" width="2" height="3" fill="#9c6639"/>
              <rect x="5" y="3" width="6" height="1" fill="#63b845"/>
              <rect x="6" y="2" width="4" height="1" fill="#82d65c"/>
              <rect x="4" y="4" width="2" height="1" fill="#4f9e36"/>
              <rect x="10" y="4" width="2" height="1" fill="#4f9e36"/>
            </svg>
          </button>

          <button class="arch-nav-pill hidden" id="btn-archipelago-nav" title="Return to Archipelago Overview">
            ${renderGameIcon('treasure-map', 'gi-icon gi-sm')}
            <span>Archipelago</span>
          </button>

          <button class="milestone-pill" id="btn-milestone" title="View Shared Archipelago Progress">
            <span class="pill-icon-slot" id="milestone-icon">${renderGameIcon('island', 'gi-icon gi-sm')}</span>
            <span id="milestone-title">Sunlit Sandbar</span>
            <span class="mini-progress-track"><span class="mini-progress-fill" id="milestone-bar"></span></span>
          </button>

          <button class="sandbox-pill" id="btn-sandbox" title="Toggle Free-Build Creative Sandbox Mode">
            ${renderGameIcon('sparkles', 'gi-icon gi-sm')}
            <span>Sandbox</span>
          </button>
        </div>

        <div class="time-weather-stack">
          <div
            class="time-dial"
            id="time-dial"
            role="slider"
            aria-label="Time of day cycle"
            aria-valuemin="0"
            aria-valuemax="1"
            aria-valuenow="${DEFAULT_MIDDAY_TIME.toFixed(3)}"
            aria-valuetext="Midday"
            tabindex="0"
          >
            <svg class="time-dial-svg" viewBox="0 0 112 112" aria-hidden="true">
              <circle class="time-dial-track" cx="56" cy="56" r="37" />
              <circle class="time-dial-highlight-arc" id="time-dial-highlight-arc" cx="56" cy="56" r="37" />
            </svg>
            <span class="time-dial-center-label" id="time-dial-center-label">Midday</span>
            ${TIME_PRESETS.map((p, idx) => {
              const rad = (p.dialAngleDeg * Math.PI) / 180;
              const leftPct = (50 + Math.cos(rad) * 33.04).toFixed(2);
              const topPct = (50 + Math.sin(rad) * 33.04).toFixed(2);
              return `
                <button
                  type="button"
                  class="time-dial-station"
                  data-time="${p.t}"
                  data-index="${idx}"
                  data-angle="${p.dialAngleDeg}"
                  style="left:${leftPct}%;top:${topPct}%;"
                  title="${p.label}"
                  aria-label="${p.label}"
                >
                  ${renderWeatherIcon(p.icon, 'wi-icon')}
                </button>
              `;
            }).join('')}
          </div>
          <div class="weather-status-pill hidden" id="weather-status-pill" aria-live="polite">Clear</div>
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

      <div class="pwa-update-toast hidden" id="pwa-update-toast" role="status" aria-live="polite">
        <span class="pwa-toast-icon">${renderGameIcon('sparkles', 'gi-icon gi-sm')}</span>
        <span class="pwa-toast-text">Update available</span>
        <button class="pwa-reload-btn" id="btn-pwa-reload" type="button">Reload</button>
        <button class="pwa-dismiss-btn" id="btn-pwa-dismiss" type="button" title="Dismiss" aria-label="Dismiss update notice">
          ${renderGameIcon('cancel', 'gi-icon gi-xs')}
        </button>
      </div>

      <div class="archipelago-labels-layer" id="archipelago-labels-layer"></div>

      <aside class="viewport-rail" id="viewport-rail" role="group" aria-label="1-touch viewport and selection controls">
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
        <button
          class="viewport-btn ${this.activeMode === 'select' ? 'active' : ''}"
          data-rail-select="true"
          title="Select a placed tree or building to move or rotate it"
          aria-label="Select"
        >
          <svg class="gi-icon gi-md" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M5 3l14 9.5-6.2 1.2L9.6 20 5 3z"/>
          </svg>
          <span>Select</span>
        </button>
      </aside>

      <div class="modal-backdrop hidden" id="save-modal">
        <div class="modal-card">
          <div class="modal-header">
            <h3>Archipelago &amp; Settings</h3>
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

          <div class="quality-section">
            <div class="quality-label-row">
              <span class="quality-heading">${renderGameIcon('sparkles', 'gi-icon gi-xs')} <span>Seasonal Decorations</span></span>
              <span class="quality-sub" id="season-desc">Auto matches calendar (Dec Xmas, Oct Halloween)</span>
            </div>
            <div class="quality-toggle season-toggle" role="group" aria-label="Seasonal decorations">
              <button class="season-btn ${this.seasonPreference === 'auto' ? 'active' : ''}" data-season="auto">Auto</button>
              <button class="season-btn ${this.seasonPreference === 'christmas' ? 'active' : ''}" data-season="christmas">Xmas</button>
              <button class="season-btn ${this.seasonPreference === 'halloween' ? 'active' : ''}" data-season="halloween">Halloween</button>
              <button class="season-btn ${this.seasonPreference === 'off' ? 'active' : ''}" data-season="off">Off</button>
            </div>
          </div>

          <p class="modal-sub">Ecosystem milestones are shared across your archipelago. Select an island or create a new one:</p>
          <div class="slot-list" id="slot-list"></div>
          <div class="modal-actions">
            <button class="secondary-btn" id="btn-modal-archipelago" title="Return to Archipelago View">
              ${renderGameIcon('treasure-map', 'gi-icon gi-sm')}
              <span>Archipelago</span>
            </button>
            <button class="secondary-btn primary-accent-btn" id="btn-new-island">
              ${renderGameIcon('sprout', 'gi-icon gi-sm')}
              <span>New Island</span>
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

      <div class="modal-backdrop hidden" id="biome-modal">
        <div class="modal-card biome-modal-card">
          <div class="modal-header">
            <h3>Choose Island Biome</h3>
            <button class="close-btn" id="btn-close-biome-modal" aria-label="Close">
              ${renderGameIcon('cancel', 'gi-icon gi-sm')}
            </button>
          </div>
          <p class="modal-sub">Pick a biome to shape your new island's terrain, palette, flora, and dynamic weather:</p>
          <div class="biome-grid" id="biome-grid">
            ${BIOME_CATALOG.map((b) => `
                <button
                  type="button"
                  class="biome-card ${b.id === this.selectedNewBiomeId ? 'active' : ''}"
                  data-biome="${b.id}"
                >
                  <span class="biome-icon-frame" aria-hidden="true">
                    ${renderBiomeIcon(b.id)}
                  </span>
                  <span class="biome-card-body">
                    <span class="biome-card-title">${b.name}</span>
                    <span class="biome-card-desc">${b.tagline}</span>
                  </span>
                </button>
              `).join('')}
          </div>
          <div class="biome-name-row">
            <label for="biome-island-name">Island Name</label>
            <input type="text" id="biome-island-name" class="biome-name-input" maxlength="28" placeholder="Auto-generated name" />
          </div>
          <div class="modal-actions">
            <button class="secondary-btn" id="btn-cancel-biome">Cancel</button>
            <button class="secondary-btn primary-accent-btn" id="btn-confirm-create-island">
              ${renderGameIcon('sprout', 'gi-icon gi-sm')}
              <span>Create Island</span>
            </button>
          </div>
        </div>
      </div>

      <div class="archipelago-footer" id="archipelago-footer">
        <span class="arch-prompt">Tap an island in your archipelago to build</span>
        <div class="arch-footer-actions">
          <button class="arch-action-btn primary" id="btn-arch-new-island">
            ${renderGameIcon('sprout', 'gi-icon gi-sm')}
            <span>New Island</span>
          </button>
          <button class="arch-action-btn" id="btn-arch-manage">
            ${renderGameIcon('island', 'gi-icon gi-sm')}
            <span>Manage Islands</span>
          </button>
        </div>
      </div>

      <footer class="hud-bottom hidden" id="hud-bottom">
        <div class="dock-meta-row">
          <span class="tool-hint" id="tool-hint-text">1-touch Orbit: Drag to rotate camera</span>
          <div class="size-selector" id="size-group" role="group" aria-label="Brush size">
            <button class="size-chip" data-radius="3" title="Small brush">S</button>
            <button class="size-chip active" data-radius="6" title="Medium brush">M</button>
            <button class="size-chip" data-radius="10" title="Large brush">L</button>
          </div>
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
          <div class="build-subtabs hidden" id="build-subtabs" role="tablist" aria-label="Build sub-categories">
            <button class="sub-tab active" data-subcat="structures">
              ${renderGameIcon('house', 'gi-icon gi-xs')}
              <span>Structures</span>
            </button>
            <button class="sub-tab" data-subcat="timber">
              ${renderGameIcon('wood-beam', 'gi-icon gi-xs')}
              <span>Blocks</span>
            </button>
          </div>
          <div class="material-pack-strip hidden" id="material-pack-strip" role="radiogroup" aria-label="Material packs"></div>
          <nav class="tool-dock" id="dock-items-row" aria-label="Active category tools"></nav>
        </div>
      </footer>
    `;

    this.undoBtn = this.root.querySelector('#btn-undo')!;
    this.redoBtn = this.root.querySelector('#btn-redo')!;
    this.muteBtn = this.root.querySelector('#btn-audio')!;
    this.archipelagoBtn = this.root.querySelector('#btn-archipelago-nav')!;
    this.sandboxBtn = this.root.querySelector('#btn-sandbox')!;
    this.milestoneBtn = this.root.querySelector('#btn-milestone')!;
    this.milestonePopover = this.root.querySelector('#milestone-popover')!;
    this.saveModal = this.root.querySelector('#save-modal')!;
    this.biomeModal = this.root.querySelector('#biome-modal')!;
    this.biomeNameInput = this.root.querySelector('#biome-island-name')!;
    this.weatherBadge = this.root.querySelector('#weather-status-pill')!;
    this.toastEl = this.root.querySelector('#milestone-toast')!;
    this.pwaUpdateToast = this.root.querySelector('#pwa-update-toast')!;
    this.pwaReloadBtn = this.root.querySelector('#btn-pwa-reload')!;
    this.pwaDismissBtn = this.root.querySelector('#btn-pwa-dismiss')!;
    this.timeDial = this.root.querySelector('#time-dial')!;
    this.timeDialHighlightArc = this.root.querySelector('#time-dial-highlight-arc')!;
    this.timeDialCenterLabel = this.root.querySelector('#time-dial-center-label')!;
    this.hintBanner = this.root.querySelector('#tool-hint-text')!;
    this.sizeGroup = this.root.querySelector('#size-group')!;
    this.buildSubRow = this.root.querySelector('#build-subtabs')!;
    this.materialPackStrip = this.root.querySelector('#material-pack-strip')!;
    this.dockItemsRow = this.root.querySelector('#dock-items-row')!;
    this.viewportRail = this.root.querySelector('#viewport-rail')!;
    this.hudBottom = this.root.querySelector('#hud-bottom')!;
    this.archipelagoLabelsLayer = this.root.querySelector('#archipelago-labels-layer')!;
    this.archipelagoFooter = this.root.querySelector('#archipelago-footer')!;

    this.pwaReloadBtn.addEventListener('click', () => {
      if (!this.pwaReloadAction) return;
      this.pwaReloadBtn.disabled = true;
      this.pwaDismissBtn.disabled = true;
      this.pwaReloadBtn.textContent = 'Saving…';
      void this.pwaReloadAction();
    });

    this.pwaDismissBtn.addEventListener('click', () => {
      this.pwaUpdateToast.classList.add('hidden');
    });

    this.root.querySelectorAll<HTMLButtonElement>('.viewport-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.railSelect === 'true') {
          this.selectEntityControl();
          return;
        }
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

    this.root.querySelectorAll<HTMLButtonElement>('.sub-tab').forEach((sub) => {
      sub.addEventListener('click', () => {
        this.activeBuildSubCategory = sub.dataset.subcat as BuildSubCategory;
        this.root.querySelectorAll('.sub-tab').forEach((s) => s.classList.remove('active'));
        sub.classList.add('active');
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

    this.sandboxBtn.addEventListener('click', () => {
      this.callbacks.onToggleSandbox();
    });

    this.milestoneBtn.addEventListener('click', () => {
      if (this.milestoneBtn.disabled) return;
      this.milestonePopoverOpen = !this.milestonePopoverOpen;
      this.milestonePopover.classList.toggle('hidden', !this.milestonePopoverOpen);
    });

    const openManageModal = () => {
      this.pendingDeleteSlotId = null;
      this.saveModalOpen = !this.saveModalOpen;
      this.renderSlotList();
      this.saveModal.classList.toggle('hidden', !this.saveModalOpen);
    };

    this.root.querySelector('#btn-islands')!.addEventListener('click', openManageModal);
    this.root.querySelector('#btn-arch-manage')!.addEventListener('click', openManageModal);

    this.archipelagoBtn.addEventListener('click', () => {
      this.callbacks.onEnterArchipelagoView();
    });

    this.root.querySelector('#btn-modal-archipelago')!.addEventListener('click', () => {
      this.saveModalOpen = false;
      this.saveModal.classList.add('hidden');
      this.callbacks.onEnterArchipelagoView();
    });

    this.root.querySelector('#btn-close-modal')!.addEventListener('click', () => {
      this.pendingDeleteSlotId = null;
      this.saveModalOpen = false;
      this.saveModal.classList.add('hidden');
    });

    this.saveModal.addEventListener('click', (e) => {
      if (e.target === this.saveModal) {
        this.pendingDeleteSlotId = null;
        this.saveModalOpen = false;
        this.saveModal.classList.add('hidden');
      }
    });

    const openBiomeModal = () => {
      this.pendingDeleteSlotId = null;
      this.saveModalOpen = false;
      this.saveModal.classList.add('hidden');
      this.biomeNameInput.value = '';
      this.biomeModal.classList.remove('hidden');
    };

    const closeBiomeModal = () => {
      this.biomeModal.classList.add('hidden');
    };

    this.root.querySelector('#btn-new-island')!.addEventListener('click', openBiomeModal);
    this.root.querySelector('#btn-arch-new-island')!.addEventListener('click', openBiomeModal);
    this.root.querySelector('#btn-close-biome-modal')!.addEventListener('click', closeBiomeModal);
    this.root.querySelector('#btn-cancel-biome')!.addEventListener('click', closeBiomeModal);
    this.biomeModal.addEventListener('click', (e) => {
      if (e.target === this.biomeModal) closeBiomeModal();
    });

    this.root.querySelectorAll<HTMLButtonElement>('.biome-card').forEach((card) => {
      card.addEventListener('click', () => {
        const biome = (card.dataset.biome as IslandBiomeId) || DEFAULT_BIOME_ID;
        this.selectedNewBiomeId = biome;
        this.root.querySelectorAll('.biome-card').forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
      });
    });

    this.root.querySelector('#btn-confirm-create-island')!.addEventListener('click', () => {
      const customName = this.biomeNameInput.value.trim() || undefined;
      const chosenBiome = this.selectedNewBiomeId;
      closeBiomeModal();
      this.callbacks.onCreateNewIsland(chosenBiome, customName);
    });

    this.root.querySelector('#btn-export-json')!.addEventListener('click', () => {
      this.callbacks.onExportIsland();
    });

    this.root.querySelectorAll<HTMLButtonElement>('.quality-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = (btn.dataset.quality as GraphicsQuality) || 'performance';
        this.setGraphicsQualityVisual(q);
        this.callbacks.onSelectGraphicsQuality(q);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('.season-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pref = (btn.dataset.season as SeasonPreference) || 'auto';
        this.setSeasonPreferenceVisual(pref);
        this.callbacks.onSelectSeasonPreference(pref);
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

    this.bindTimeDialEvents();
    this.updateTimeDialVisual(this.currentTimeOfDay);

    this.undoBtn.addEventListener('click', () => this.callbacks.onUndo());
    this.redoBtn.addEventListener('click', () => this.callbacks.onRedo());

    this.muteBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleMute();
      this.muteBtn.innerHTML = renderGameIcon(muted ? 'speaker-off' : 'speaker', 'gi-icon gi-md');
    });
  }

  public setViewMode(mode: AppViewMode, _activeIslandName?: string): void {
    this.viewMode = mode;
    if (mode === 'island') {
      this.selectViewportControl('orbit');
    }
    this.applyViewModeVisibility();
  }

  private applyViewModeVisibility(): void {
    const inArch = this.viewMode === 'archipelago';
    this.viewportRail.classList.toggle('hidden', inArch);
    this.hudBottom.classList.toggle('hidden', inArch);
    this.undoBtn.classList.toggle('hidden', inArch);
    this.redoBtn.classList.toggle('hidden', inArch);
    this.archipelagoBtn.classList.toggle('hidden', inArch);
    this.weatherBadge.classList.toggle('hidden', inArch);

    this.archipelagoLabelsLayer.classList.toggle('hidden', !inArch);
    this.archipelagoFooter.classList.toggle('hidden', !inArch);
  }

  public setIslandsList(islands: SavedIslandRecord[], activeSlotId: string): void {
    this.islandsList = islands.slice();
    this.activeSlotId = activeSlotId;
    if (this.saveModalOpen) {
      this.renderSlotList();
    }
  }

  public syncArchipelagoLabels(labels: ArchipelagoLabelSpec[]): void {
    if (this.viewMode !== 'archipelago') {
      this.archipelagoLabelsLayer.innerHTML = '';
      return;
    }

    this.archipelagoLabelsLayer.innerHTML = labels
      .filter((l) => l.visible)
      .map(
        (l) => `
          <button
            class="arch-island-label"
            data-slot="${l.slotId}"
            style="left: ${Math.round(l.xPx)}px; top: ${Math.round(l.yPx)}px;"
          >
            ${renderGameIcon('island', 'gi-icon gi-xs')}
            <span>${l.name}</span>
          </button>
        `
      )
      .join('');

    this.archipelagoLabelsLayer.querySelectorAll<HTMLButtonElement>('.arch-island-label').forEach((btn) => {
      const slotId = btn.dataset.slot!;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectSaveSlot(slotId);
      });
      btn.addEventListener('pointerenter', () => {
        this.setHoveredArchipelagoIsland(slotId);
        this.callbacks.onHoverArchipelagoIsland?.(slotId);
      });
      btn.addEventListener('pointerleave', () => {
        this.setHoveredArchipelagoIsland(null);
        this.callbacks.onHoverArchipelagoIsland?.(null);
      });
    });
  }

  public setHoveredArchipelagoIsland(slotId: string | null): void {
    this.archipelagoLabelsLayer.querySelectorAll<HTMLButtonElement>('.arch-island-label').forEach((btn) => {
      btn.classList.toggle('hovered', slotId !== null && btn.dataset.slot === slotId);
    });
  }

  private renderSlotList(): void {
    const listEl = this.root.querySelector('#slot-list')!;
    listEl.innerHTML = this.islandsList
      .map((s) => {
        const isCurrent = this.viewMode === 'island' && s.slotId === this.activeSlotId;
        const isConfirmingDelete = this.pendingDeleteSlotId === s.slotId;
        return `
          <div class="slot-item-row ${isCurrent ? 'active' : ''}">
            <button class="slot-select-btn" data-slot="${s.slotId}">
              <span class="slot-name">${renderGameIcon('island', 'gi-icon gi-sm')} <span>${s.name}</span></span>
              <span class="slot-badge">${isCurrent ? 'Building' : 'Visit'}</span>
            </button>
            ${
              isConfirmingDelete
                ? `<button class="slot-delete-confirm-btn" data-confirm-del="${s.slotId}" title="Permanently delete ${s.name}">Delete?</button>`
                : `<button class="slot-delete-btn" data-del="${s.slotId}" title="Delete ${s.name}" aria-label="Delete ${s.name}">${renderGameIcon('trash-can', 'gi-icon gi-sm')}</button>`
            }
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll<HTMLButtonElement>('.slot-select-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slotId = btn.dataset.slot!;
        this.pendingDeleteSlotId = null;
        this.saveModalOpen = false;
        this.saveModal.classList.add('hidden');
        this.callbacks.onSelectSaveSlot(slotId);
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('.slot-delete-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.pendingDeleteSlotId = btn.dataset.del!;
        this.renderSlotList();
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('.slot-delete-confirm-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const slotId = btn.dataset.confirmDel!;
        this.pendingDeleteSlotId = null;
        this.callbacks.onDeleteIsland(slotId);
      });
    });
  }

  public setActiveSlotVisual(slotId: string, timeOfDay: number, _islandName?: string): void {
    this.activeSlotId = slotId;
    this.updateTimeDialVisual(timeOfDay);
  }

  public setTimeOfDayVisual(timeOfDay: number): void {
    this.updateTimeDialVisual(timeOfDay);
  }

  public setWeatherVisual(weather: WeatherType): void {
    const label = getWeatherLabel(weather);
    if (this.weatherBadge.textContent !== label) {
      this.weatherBadge.textContent = label;
    }
  }

  public setSeasonPreferenceVisual(pref: SeasonPreference): void {
    this.seasonPreference = pref;
    this.root.querySelectorAll<HTMLButtonElement>('.season-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.season === pref);
    });
  }

  public setActiveSeasonVisual(season: SeasonThemeId): void {
    this.activeSeason = season;
    if (this.activeMode === 'prefab' && this.activePrefabId) {
      const meta = getPrefabMetadata(this.activePrefabId);
      if (meta && !isPrefabAvailableInSeason(meta, season)) {
        this.selectViewportControl('orbit');
        return;
      }
    }
    this.renderDockItems();
  }

  public isTimeDialDragging(): boolean {
    return this.timeDialDragging;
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

  public updateSelectionHint(selectedLabel: string | null): void {
    if (this.activeMode !== 'select') return;
    this.hintBanner.textContent = selectedLabel
      ? `Selected ${selectedLabel} • Use arrows to move or ↻ to rotate • Tap again to deselect`
      : 'Tap a placed tree or building to move or rotate it';
  }

  public renderDockItems(): void {
    this.buildSubRow.classList.toggle('hidden', this.activeCategory !== 'buildings');
    const showMaterialStrip =
      this.activeCategory === 'buildings' && this.activeBuildSubCategory === 'timber';
    this.materialPackStrip.classList.toggle('hidden', !showMaterialStrip);
    if (showMaterialStrip) {
      this.renderMaterialPackStrip();
    }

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
      const prefabs = PREFAB_CATALOG.filter((p) => {
        if (p.category !== this.activeCategory) return false;
        if (!isPrefabAvailableInSeason(p, this.activeSeason)) return false;
        if (this.activeCategory === 'buildings') {
          return (p.buildSubCategory ?? 'structures') === this.activeBuildSubCategory;
        }
        return true;
      });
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
          <button class="tool-btn ${eraseActive ? 'active' : ''}" data-brush="erase_prop" title="Clear props or pop top block of a stack">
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

  private selectEntityControl(): void {
    this.activeMode = 'select';
    this.activeViewportMode = null;
    this.activePrefabId = null;

    this.hintBanner.textContent = 'Tap a placed tree or building to move or rotate it';

    this.syncViewportRail();
    this.renderDockItems();
    this.callbacks.onSelectEntityMode();
  }

  private syncViewportRail(): void {
    this.root.querySelectorAll<HTMLButtonElement>('.viewport-btn').forEach((btn) => {
      const isMatch =
        btn.dataset.railSelect === 'true'
          ? this.activeMode === 'select'
          : this.activeMode === 'viewport' && btn.dataset.viewport === this.activeViewportMode;
      btn.classList.toggle('active', isMatch);
    });
  }

  private selectBrushTool(tool: SculptToolId): void {
    this.activeMode = 'brush';
    this.activeViewportMode = null;
    this.activeBrushTool = tool;
    this.activePrefabId = null;

    if (tool === 'erase_prop') {
      this.hintBanner.textContent = 'Tap or drag to clear props (pops topmost layer on stacked blocks)';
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
    const actionVerb =
      meta.category === 'flora'
        ? 'Tap to place • Hold to rotate • Drag to scatter'
        : meta.isModularTimber
        ? 'Tap to place/stack • Hold to rotate 90°'
        : 'Tap to place • Hold to rotate 90°';
    this.hintBanner.textContent = `${actionVerb} (${meta.label})`;

    this.syncViewportRail();
    this.renderDockItems();
    this.callbacks.onSelectPrefab(meta.id);
  }

  private syncMetaRowControls(): void {
    const showSize = this.activeMode === 'brush';
    this.sizeGroup.classList.toggle('hidden', !showSize);
  }

  public syncProgression(status: ProgressionStatus, newlyUnlocked: MilestoneTier[]): void {
    this.sandboxBtn.classList.toggle('active', status.sandboxMode);

    // Keep the actual milestone progress bar intact; simply disable it while Sandbox is toggled on
    this.milestoneBtn.disabled = status.sandboxMode;
    this.milestoneBtn.classList.toggle('disabled', status.sandboxMode);
    if (status.sandboxMode && this.milestonePopoverOpen) {
      this.milestonePopoverOpen = false;
      this.milestonePopover.classList.add('hidden');
    }

    const iconEl = this.root.querySelector('#milestone-icon')!;
    const titleEl = this.root.querySelector('#milestone-title')!;
    const barEl = this.root.querySelector('#milestone-bar') as HTMLElement;

    iconEl.innerHTML = renderGameIcon(status.currentMilestone.badgeIcon, 'gi-icon gi-sm');
    titleEl.textContent = status.currentMilestone.title;
    barEl.style.width = `${Math.round(status.overallNextFraction * 100)}%`;

    if (status.nextMilestone) {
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
        <p class="pop-desc">Every ecosystem tier and island tool is unlocked across your archipelago!</p>
      `;
    }

    this.renderDockItems();

    if (newlyUnlocked.length > 0) {
      const latest = newlyUnlocked[newlyUnlocked.length - 1];
      this.showMilestoneToast(latest);
    }
  }

  private renderMaterialPackStrip(): void {
    if (!this.packEntitlements.isPackUnlocked(this.activeMaterialPackId)) {
      this.activeMaterialPackId = DEFAULT_MATERIAL_PACK_ID;
      this.callbacks.onSelectMaterialPack(DEFAULT_MATERIAL_PACK_ID);
    }

    this.materialPackStrip.innerHTML = MATERIAL_PACKS.map((pack) => {
      const unlocked = this.packEntitlements.isPackUnlocked(pack.id);
      const isActive = unlocked && this.activeMaterialPackId === pack.id;
      const tip = unlocked ? `${pack.name}: ${pack.tagline}` : this.packEntitlements.getLockReason(pack.id);
      return `
        <button
          class="material-pack-pill ${isActive ? 'active' : ''} ${unlocked ? '' : 'locked'}"
          data-pack="${pack.id}"
          data-unlocked="${unlocked}"
          role="radio"
          aria-checked="${isActive ? 'true' : 'false'}"
          title="${tip}"
        >
          <span class="pack-icon-frame" aria-hidden="true">
            ${renderMaterialPackIcon(pack.id)}
          </span>
          <span class="pack-label">${pack.shortName}</span>
          ${unlocked ? '' : `<span class="pack-lock">${renderGameIcon('padlock', 'gi-icon gi-lock')}</span>`}
        </button>
      `;
    }).join('');

    this.materialPackStrip.querySelectorAll<HTMLButtonElement>('.material-pack-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const packId = btn.dataset.pack as MaterialPackId;
        const unlocked = btn.dataset.unlocked === 'true';
        if (!unlocked) {
          this.hintBanner.textContent = this.packEntitlements.getLockReason(packId);
          return;
        }
        this.activeMaterialPackId = packId;
        const pack = getMaterialPack(packId);
        this.hintBanner.textContent = `Material: ${pack.name} — ${pack.tagline}`;
        this.renderMaterialPackStrip();
        this.callbacks.onSelectMaterialPack(packId);
      });
    });
  }

  public showMaterialPackToast(pack: MaterialPackSpec): void {
    this.toastEl.innerHTML = `
      <span class="toast-pack-icon-frame" aria-hidden="true">
        ${renderMaterialPackIcon(pack.id)}
      </span>
      <div>
        <div class="toast-heading">Material Pack Unlocked: ${pack.name}!</div>
        <div class="toast-body">${pack.tagline}</div>
      </div>
    `;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, 4600);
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

  private bindTimeDialEvents(): void {
    let activePointerId: number | null = null;
    let downX = 0;
    let downY = 0;
    let dragged = false;
    let downStationTime: number | null = null;

    const timeFromPointer = (clientX: number, clientY: number): number => {
      const rect = this.timeDial.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const angleRad = Math.atan2(clientY - cy, clientX - cx);
      return dialAngleRadToTime(angleRad);
    };

    const applyTime = (t: number) => {
      const wrapped = wrapTimeOfDay(t);
      this.updateTimeDialVisual(wrapped);
      this.callbacks.onTimeOfDayChange(wrapped);
    };

    this.timeDial.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      activePointerId = e.pointerId;
      downX = e.clientX;
      downY = e.clientY;
      dragged = false;

      const stationBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('.time-dial-station');
      downStationTime = stationBtn ? Number(stationBtn.dataset.time) : null;

      try {
        this.timeDial.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
      this.timeDialDragging = true;
      this.timeDial.classList.add('dragging');

      // If pressing on the open ring (not directly on a station icon), respond immediately
      if (downStationTime === null) {
        applyTime(timeFromPointer(e.clientX, e.clientY));
      }
    });

    this.timeDial.addEventListener('pointermove', (e) => {
      if (activePointerId !== e.pointerId) return;
      e.preventDefault();
      if (!dragged && Math.hypot(e.clientX - downX, e.clientY - downY) >= 4) {
        dragged = true;
      }
      if (dragged) {
        applyTime(timeFromPointer(e.clientX, e.clientY));
      }
    });

    const finishDrag = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      const wasDragged = dragged;
      const clickedStationT = downStationTime;
      activePointerId = null;
      downStationTime = null;
      dragged = false;
      this.timeDialDragging = false;
      this.timeDial.classList.remove('dragging');
      try {
        this.timeDial.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      if (e.type === 'pointerup' && !wasDragged) {
        if (clickedStationT !== null && Number.isFinite(clickedStationT)) {
          applyTime(clickedStationT);
        } else {
          applyTime(timeFromPointer(e.clientX, e.clientY));
        }
      }
    };

    this.timeDial.addEventListener('pointerup', finishDrag);
    this.timeDial.addEventListener('pointercancel', finishDrag);

    // Keyboard accessibility (Left/Right arrows step around the cycle)
    this.timeDial.addEventListener('keydown', (e) => {
      const step = 1 / TIME_PRESETS.length;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        applyTime(this.currentTimeOfDay + step);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        applyTime(this.currentTimeOfDay - step);
      }
    });
  }

  private updateTimeDialVisual(t: number): void {
    const wrapped = wrapTimeOfDay(t);
    this.currentTimeOfDay = wrapped;

    const angleDeg = timeToDialAngleDeg(wrapped);
    const cx = 56;
    const cy = 56;

    // Rotate 60° highlighted arc centered on current dial angle
    this.timeDialHighlightArc.setAttribute('transform', `rotate(${(angleDeg - 30).toFixed(2)} ${cx} ${cy})`);

    // Warm sunlit gold during day (Morning/Midday/Sunset), cool moonlit blue during night (Dusk/Night/Dawn)
    const isNightHalf = wrapped >= 0.44 && wrapped <= 0.92;
    this.timeDial.classList.toggle('is-night', isNightHalf);

    let nearestPreset = TIME_PRESETS[0];
    let bestAngularDist = Infinity;

    this.timeDial.querySelectorAll<HTMLButtonElement>('.time-dial-station').forEach((btn, idx) => {
      const preset = TIME_PRESETS[idx];
      if (!preset) return;
      const stationDeg = preset.dialAngleDeg;
      let delta = Math.abs((((angleDeg - stationDeg) % 360) + 540) % 360 - 180);
      if (delta < bestAngularDist) {
        bestAngularDist = delta;
        nearestPreset = preset;
      }

      // Smooth angular proximity glow [0..1] within ±52° of station center
      const proximity = Math.max(0, 1 - delta / 52);
      const eased = proximity * proximity * (3 - 2 * proximity);
      btn.classList.toggle('active', delta <= 30);
      btn.style.setProperty('--station-glow', eased.toFixed(3));
    });

    this.timeDialCenterLabel.textContent = nearestPreset.label;
    this.timeDial.setAttribute('aria-valuenow', wrapped.toFixed(3));
    this.timeDial.setAttribute('aria-valuetext', nearestPreset.label);
  }

  public syncHistoryState(canUndo: boolean, canRedo: boolean): void {
    this.undoBtn.disabled = !canUndo;
    this.redoBtn.disabled = !canRedo;
  }

  public showPwaUpdateToast(onConfirmReload: () => Promise<void>): void {
    this.pwaReloadAction = onConfirmReload;
    this.pwaReloadBtn.disabled = false;
    this.pwaDismissBtn.disabled = false;
    this.pwaReloadBtn.textContent = 'Reload';
    this.pwaUpdateToast.classList.remove('hidden');
  }
}
