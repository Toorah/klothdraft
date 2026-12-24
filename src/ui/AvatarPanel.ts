// Changed from upstream Atelier 3D: measurements can be typed, limits follow the avatar, styles moved to panels.css.
// Body measurement panel. Built once, then synchronised in place so a slider drag never rebuilds DOM.
import type { AvatarMeasurements } from '../types';
import { getDefaultMeasurements, measurementLimits, type AvatarGender } from '../sim/avatar';

export interface AvatarPanelCallbacks {
  /** `continued` while a slider is still being dragged. */
  onChangeMeasurements(m: AvatarMeasurements, continued: boolean): void;
  onResetMeasurements(): void;
}

type MeasurementKey = keyof AvatarMeasurements;

const FIELDS: ReadonlyArray<{ key: MeasurementKey; label: string }> = [
  { key: 'bustCm', label: 'Bust' },
  { key: 'waistCm', label: 'Waist' },
  { key: 'hipCm', label: 'Hips' },
  { key: 'heightCm', label: 'Height' },
];

export class AvatarPanel {
  private gender: AvatarGender = 'female';
  private measurements: AvatarMeasurements = getDefaultMeasurements('female');

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: AvatarPanelCallbacks,
  ) {
    container.innerHTML =
      FIELDS.map(
        ({ key, label }) => `<div class="measure" data-measure="${key}">
          <div class="field">
            <label for="measure-${key}">${label} (cm)</label>
            <input id="measure-${key}" type="number" inputmode="decimal" step="0.5" />
          </div>
          <input type="range" step="0.5" aria-label="${label}" />
          <p class="measure-note" role="status"></p>
        </div>`,
      ).join('') + '<button class="btn" type="button">Reset to standard size</button>';

    for (const { key } of FIELDS) {
      const { number, range } = this.inputs(key);
      number.addEventListener('change', () => this.commit(key, Number.parseFloat(number.value)));
      let dragging = false;
      range.addEventListener('input', () => {
        this.commit(key, Number(range.value), dragging);
        dragging = true;
      });
      range.addEventListener('change', () => {
        dragging = false;
      });
    }
    container.querySelector('button')!.addEventListener('click', () => callbacks.onResetMeasurements());
  }

  render(gender: AvatarGender, m: AvatarMeasurements): void {
    this.gender = gender;
    this.measurements = { ...m };
    for (const { key } of FIELDS) this.sync(key);
  }

  private commit(key: MeasurementKey, value: number, continued = false): void {
    if (Number.isFinite(value) && value > 0) {
      this.measurements[key] = value;
      this.callbacks.onChangeMeasurements({ ...this.measurements }, continued);
    }
    this.sync(key);
  }

  private inputs(key: MeasurementKey) {
    const row = this.container.querySelector<HTMLElement>(`[data-measure="${key}"]`)!;
    return {
      number: row.querySelector<HTMLInputElement>('input[type="number"]')!,
      range: row.querySelector<HTMLInputElement>('input[type="range"]')!,
      note: row.querySelector<HTMLElement>('.measure-note')!,
    };
  }

  private sync(key: MeasurementKey): void {
    const { number, range, note } = this.inputs(key);
    const { min, max } = measurementLimits(this.gender, key);
    const value = this.measurements[key];
    number.value = String(value);
    range.min = String(min);
    range.max = String(max);
    range.value = String(value);
    const shown = Math.min(max, Math.max(min, value));
    note.textContent =
      shown === value
        ? ''
        : `This mannequin goes from ${min} to ${max} cm, so it is shown at ${shown} cm.`;
  }
}
