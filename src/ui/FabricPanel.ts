// Changed from upstream Atelier 3D: styles moved to panels.css; plainer labels.
import type { FabricPreset } from '../types';
import { hexToRgb, rgbToHex } from '../fabric/presets';

export interface FabricPanelCallbacks {
  onAssignFabric(fabricId: string): void;
  onUpdateFabric(fabric: FabricPreset): void;
}

type NumericFabricKey = 'density' | 'triKe' | 'edgeKe' | 'friction';

interface SliderSpec {
  key: NumericFabricKey;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}

const SLIDERS: readonly SliderSpec[] = [
  {
    key: 'density',
    label: 'Weight',
    min: 0.02,
    max: 0.6,
    step: 0.01,
    format: (value) => `${value.toFixed(2)} kg/m²`,
  },
  {
    key: 'triKe',
    label: 'Stretch',
    min: 1,
    max: 40,
    step: 0.1,
    format: (value) => `${value.toFixed(1)} N/m`,
  },
  {
    key: 'edgeKe',
    label: 'Stiffness',
    min: 0.00005,
    max: 0.012,
    step: 0.00005,
    format: (value) => (value < 0.001 ? value.toFixed(5) : value.toFixed(4)),
  },
  {
    key: 'friction',
    label: 'Friction',
    min: 0,
    max: 1,
    step: 0.01,
    format: (value) => value.toFixed(2),
  },
];

let panelInstance = 0;

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

function escapeCssUrl(value: string): string {
  return value.replace(/["\\\n\r]/g, (character) => {
    if (character === '"') return '%22';
    if (character === '\\') return '%5C';
    return '';
  });
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function textureBackgroundStyle(textureUrl: string): string {
  return `background-image:linear-gradient(rgba(8,8,10,0.12),rgba(8,8,10,0.12)),url("${escapeCssUrl(textureUrl)}");background-size:cover;background-position:center;`;
}

export class FabricPanel {
  private readonly container: HTMLElement;
  private readonly callbacks: FabricPanelCallbacks;
  private readonly uid: number;

  private fabrics: FabricPreset[] = [];
  private activeFabricId = '';
  private selectedPanelName: string | null = null;
  private renderedKey = '';
  private renderedHasTexture = false;

  constructor(container: HTMLElement, callbacks: FabricPanelCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.uid = ++panelInstance;
  }

  render(
    fabrics: FabricPreset[],
    activeFabricId: string,
    selectedPanelName: string | null,
  ): void {
    this.fabrics = fabrics;
    this.activeFabricId = activeFabricId;
    this.selectedPanelName = selectedPanelName;

    const key = this.computeKey();
    if (key === this.renderedKey && this.container.querySelector('.a3d-fabric-panel')) {
      this.sync();
      return;
    }

    this.build();
  }

  private getActiveFabric(): FabricPreset | null {
    if (this.fabrics.length === 0) return null;
    return this.fabrics.find((fabric) => fabric.id === this.activeFabricId) ?? this.fabrics[0] ?? null;
  }

  private normalizedPanelName(): string | null {
    const name = this.selectedPanelName?.trim();
    return name ? name : null;
  }

  private computeKey(): string {
    const active = this.getActiveFabric();
    const texture = active?.textureUrl;
    const textureKey = texture
      ? `${texture.length}:${texture.slice(0, 16)}:${texture.slice(-24)}`
      : '';

    return [
      this.normalizedPanelName() ?? '',
      active?.id ?? '',
      this.fabrics.map((fabric) => fabric.id).join(','),
      textureKey,
    ].join('|');
  }

  private build(): void {
    const active = this.getActiveFabric();
    const panelName = this.normalizedPanelName();
    const swatches = this.fabrics
      .map((fabric) => this.swatchMarkup(fabric, active))
      .join('');
    const activeMarkup = active
      ? this.activeMarkup(active)
      : '<div class="a3d-fabric-empty">No fabrics available.</div>';

    this.container.innerHTML = `
      <div class="a3d-fabric-panel" role="region" aria-label="Fabric inspector">
        <div class="a3d-fabric-header">
          <div>
            <h2>Fabrics</h2>
            <div class="a3d-fabric-target">
              <span class="a3d-fabric-target__label">Piece:</span>
              <span class="a3d-fabric-target__name${panelName ? '' : ' is-empty'}" data-role="selected-panel">${escapeHtml(panelName ?? 'None selected')}</span>
            </div>
          </div>
        </div>
        <p class="a3d-fabric-hint" data-role="no-panel-hint"${panelName ? ' style="display:none;"' : ''}>No piece is selected, so a fabric you pick goes on every piece.</p>
        <div class="a3d-fabric-grid" role="group" aria-label="Fabric presets">
          ${swatches || '<div class="a3d-fabric-empty">No fabrics available.</div>'}
        </div>
        ${activeMarkup}
      </div>
    `;

    this.renderedHasTexture = Boolean(active?.textureUrl);
    this.renderedKey = this.computeKey();

    this.bindEvents();
  }

  private swatchMarkup(fabric: FabricPreset, active: FabricPreset | null): string {
    const isActive = active?.id === fabric.id;
    const hex = rgbToHex(fabric.color);
    const textureStyle = fabric.textureUrl ? textureBackgroundStyle(fabric.textureUrl) : '';
    const style = escapeHtml(`background-color:${hex};${textureStyle}`);

    return `<button type="button" class="a3d-fabric-swatch${isActive ? ' is-active' : ''}" data-fabric-id="${escapeHtml(fabric.id)}" style="${style}" aria-pressed="${isActive ? 'true' : 'false'}" aria-label="Assign ${escapeHtml(fabric.name)}">
      <span class="a3d-fabric-swatch__meta">
        <span class="a3d-fabric-swatch__name">${escapeHtml(fabric.name)}</span>
        <span class="a3d-fabric-swatch__sub">${escapeHtml(fabric.category)} · ${fabric.density.toFixed(2)} kg/m²</span>
      </span>
    </button>`;
  }

  private activeMarkup(fabric: FabricPreset): string {
    const hex = rgbToHex(fabric.color);
    const hasTexture = Boolean(fabric.textureUrl);
    const fileId = `a3d-fabric-file-${this.uid}`;

    const sliders = SLIDERS.map((spec) => {
      const value = fabric[spec.key];
      const inputValue = clampNumber(value, spec.min, spec.max);
      const inputId = `a3d-fabric-range-${this.uid}-${spec.key}`;

      return `<div class="a3d-fabric-slider">
        <div class="a3d-fabric-slider__head">
          <label class="a3d-fabric-slider__label" for="${inputId}">${escapeHtml(spec.label)}</label>
          <output class="a3d-fabric-slider__value" data-readout="${spec.key}" for="${inputId}">${escapeHtml(spec.format(value))}</output>
        </div>
        <input class="a3d-fabric-slider__input" id="${inputId}" type="range" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${inputValue}" data-prop="${spec.key}" />
      </div>`;
    }).join('');

    return `<div class="a3d-fabric-active">
      <div class="a3d-fabric-active__header">
        <div class="a3d-fabric-active__titles">
          <div class="a3d-fabric-active__name" data-role="active-name">${escapeHtml(fabric.name)}</div>
          <div class="a3d-fabric-active__desc" data-role="active-desc">${escapeHtml(fabric.description)}</div>
        </div>
      </div>

      <div class="a3d-fabric-row">
        <span class="a3d-fabric-row__label">Colour</span>
        <label class="a3d-fabric-color">
          <input class="a3d-fabric-color__input" type="color" value="${hex}" data-role="color" aria-label="Fabric colour" />
        </label>
      </div>

      <div class="a3d-fabric-row">
        <span class="a3d-fabric-row__label">Print</span>
        <div class="a3d-fabric-texture">
          <input class="a3d-fabric-file" id="${fileId}" type="file" accept="image/*" data-role="texture-input" />
          <label class="btn" for="${fileId}">${hasTexture ? 'Change image' : 'Add image'}</label>
          ${hasTexture ? '<button type="button" class="btn quiet" data-role="clear-texture">Remove</button>' : ''}
        </div>
      </div>

      <div class="a3d-fabric-sliders">${sliders}</div>
    </div>`;
  }

  private bindEvents(): void {
    this.container.querySelectorAll<HTMLButtonElement>('[data-fabric-id]').forEach((button) => {
      button.addEventListener('click', () => {
        const fabricId = button.dataset.fabricId;
        if (fabricId) this.callbacks.onAssignFabric(fabricId);
      });
    });

    const colorInput = this.container.querySelector<HTMLInputElement>('[data-role="color"]');
    colorInput?.addEventListener('input', () => {
      const fabric = this.getActiveFabric();
      if (!fabric) return;

      fabric.color = hexToRgb(colorInput.value);
      const hex = rgbToHex(fabric.color);

      this.container.querySelectorAll<HTMLElement>('[data-fabric-id]').forEach((swatch) => {
        if (swatch.dataset.fabricId === fabric.id) {
          swatch.style.backgroundColor = hex;
        }
      });

      this.callbacks.onUpdateFabric(fabric);
    });

    const fileInput = this.container.querySelector<HTMLInputElement>('[data-role="texture-input"]');
    fileInput?.addEventListener('change', () => this.handleTextureFile(fileInput));

    const clearButton = this.container.querySelector<HTMLButtonElement>('[data-role="clear-texture"]');
    clearButton?.addEventListener('click', () => {
      const fabric = this.getActiveFabric();
      if (!fabric) return;

      fabric.textureUrl = undefined;
      this.activeFabricId = fabric.id;
      this.build();
      this.callbacks.onUpdateFabric(fabric);
    });

    this.container.querySelectorAll<HTMLInputElement>('input[data-prop]').forEach((input) => {
      input.addEventListener('input', () => {
        const spec = SLIDERS.find((slider) => slider.key === input.dataset.prop);
        if (!spec) return;

        const fabric = this.getActiveFabric();
        if (!fabric) return;

        const value = Number(input.value);
        if (!Number.isFinite(value)) return;

        fabric[spec.key] = value;

        const readout = this.container.querySelector<HTMLElement>(`[data-readout="${spec.key}"]`);
        if (readout) readout.textContent = spec.format(value);

        this.callbacks.onUpdateFabric(fabric);
      });
    });
  }

  private handleTextureFile(input: HTMLInputElement): void {
    const file = input.files?.[0];
    if (!file) return;

    const fabric = this.getActiveFabric();
    if (!fabric) return;

    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') return;

      fabric.textureUrl = result;
      this.activeFabricId = fabric.id;
      this.build();
      this.callbacks.onUpdateFabric(fabric);
    };
    reader.onerror = () => {
      input.value = '';
    };
    reader.readAsDataURL(file);
  }

  private sync(): void {
    const active = this.getActiveFabric();
    if (!active) {
      this.build();
      return;
    }

    if (Boolean(active.textureUrl) !== this.renderedHasTexture) {
      this.build();
      return;
    }

    const panelName = this.normalizedPanelName();
    const panelNameEl = this.container.querySelector<HTMLElement>('[data-role="selected-panel"]');
    if (panelNameEl) {
      panelNameEl.textContent = panelName ?? 'None selected';
      panelNameEl.classList.toggle('is-empty', panelName === null);
    }

    const hint = this.container.querySelector<HTMLElement>('[data-role="no-panel-hint"]');
    if (hint) hint.style.display = panelName ? 'none' : '';

    this.container.querySelectorAll<HTMLButtonElement>('[data-fabric-id]').forEach((button) => {
      const fabric = this.fabrics.find((item) => item.id === button.dataset.fabricId);
      if (!fabric) return;

      const isActive = fabric.id === active.id;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
      button.setAttribute('aria-label', `Assign ${fabric.name}`);
      button.style.backgroundColor = rgbToHex(fabric.color);

      const swatchName = button.querySelector<HTMLElement>('.a3d-fabric-swatch__name');
      if (swatchName) swatchName.textContent = fabric.name;

      const swatchSub = button.querySelector<HTMLElement>('.a3d-fabric-swatch__sub');
      if (swatchSub) swatchSub.textContent = `${fabric.category} · ${fabric.density.toFixed(2)} kg/m²`;

      if (fabric.textureUrl) {
        button.style.backgroundImage = `linear-gradient(rgba(8,8,10,0.12),rgba(8,8,10,0.12)),url("${escapeCssUrl(fabric.textureUrl)}")`;
        button.style.backgroundSize = 'cover';
        button.style.backgroundPosition = 'center';
      } else {
        button.style.backgroundImage = '';
      }
    });

    const nameEl = this.container.querySelector<HTMLElement>('[data-role="active-name"]');
    if (nameEl) nameEl.textContent = active.name;

    const descEl = this.container.querySelector<HTMLElement>('[data-role="active-desc"]');
    if (descEl) descEl.textContent = active.description;

    const hex = rgbToHex(active.color);

    const colorInput = this.container.querySelector<HTMLInputElement>('[data-role="color"]');
    if (colorInput && document.activeElement !== colorInput) {
      colorInput.value = hex;
    }

    for (const spec of SLIDERS) {
      const value = active[spec.key];
      const input = this.container.querySelector<HTMLInputElement>(`input[data-prop="${spec.key}"]`);
      if (input && document.activeElement !== input) {
        input.value = String(clampNumber(value, spec.min, spec.max));
      }

      const readout = this.container.querySelector<HTMLElement>(`[data-readout="${spec.key}"]`);
      if (readout) readout.textContent = spec.format(value);
    }

    this.renderedKey = this.computeKey();
  }
}
