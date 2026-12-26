// Changed from upstream Atelier 3D: measurements can be typed, limits follow the avatar, styles moved to panels.css,
// lengths and girths that go with the rest of the body until they are set.
// Body measurement panel. Built once, then synchronised in place so a slider drag never rebuilds DOM.
import type { AvatarMeasurements } from '../types';
import { getDefaultMeasurements, measurementLimits, type AvatarGender, type FullMeasurements, type MeasurementKey } from '../sim/avatar';

export interface AvatarPanelCallbacks {
  /** `continued` while a slider is still being dragged. */
  onChangeMeasurements(m: AvatarMeasurements, continued: boolean): void;
  onResetMeasurements(): void;
}

/** Those with a `hint` on where to measure them can stay empty. `group` starts a part of the list with a line about it. */
const FIELDS: ReadonlyArray<{ key: MeasurementKey; label: string; hint?: string; group?: string }> = [
  { key: 'bustCm', label: 'Bust' },
  { key: 'waistCm', label: 'Waist' },
  { key: 'hipCm', label: 'Hips' },
  { key: 'heightCm', label: 'Height' },
  { key: 'shoulderCm', label: 'Shoulder width', hint: 'From tip to tip of the shoulders, straight across.', group: 'Lengths follow the height while their field is empty.' },
  { key: 'backCm', label: 'Back length', hint: 'From the bone at the base of the neck down to the waist.' },
  { key: 'armCm', label: 'Arm length', hint: 'From the tip of the shoulder over the elbow to the wrist.' },
  { key: 'legCm', label: 'Inside leg', hint: 'From the crotch to the floor.' },
  { key: 'neckCm', label: 'Neck', hint: 'Around the middle of the neck.', group: 'While their field is empty, the neck follows the height, the thighs go with the hips, and the upper arms stay as they are.' },
  { key: 'upperArmCm', label: 'Upper arm', hint: 'Around the arm, halfway between shoulder and elbow.' },
  { key: 'thighCm', label: 'Thigh', hint: 'Around one leg, just below the crotch.' },
];

export class AvatarPanel {
  private gender: AvatarGender = 'female';
  private measurements: AvatarMeasurements = getDefaultMeasurements('female');
  private shown: FullMeasurements | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: AvatarPanelCallbacks,
  ) {
    container.innerHTML =
      FIELDS.map(
        ({ key, label, hint, group }) => `${group ? `<p class="measure-group">${group}</p>` : ''}<div class="measure" data-measure="${key}">
          <div class="field">
            <label for="measure-${key}">${label} (cm)</label>
            <input id="measure-${key}" type="number" inputmode="decimal" step="0.5"${hint ? ` aria-describedby="hint-${key}"` : ''} />
          </div>
          ${hint ? `<p class="measure-hint" id="hint-${key}">${hint}</p>` : ''}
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

  /** `shown`: the sizes that the body really has, once it is there. */
  render(gender: AvatarGender, m: AvatarMeasurements, shown: FullMeasurements | null): void {
    this.gender = gender;
    this.measurements = { ...m };
    this.shown = shown;
    for (const { key } of FIELDS) this.sync(key);
  }

  private commit(key: MeasurementKey, value: number, continued = false): void {
    if (Number.isFinite(value) && value > 0) {
      this.measurements[key] = value;
      this.callbacks.onChangeMeasurements({ ...this.measurements }, continued);
    } else if (Number.isNaN(value) && isOptional(key) && this.measurements[key] !== undefined) {
      delete this.measurements[key];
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
    const real = this.shown?.[key];
    number.value = value === undefined ? '' : String(value);
    number.placeholder = value === undefined && real !== undefined ? real.toFixed(1) : '';
    range.min = String(min);
    range.max = String(max);
    range.value = String(value ?? real ?? min);
    note.textContent = this.note(key, value, min, max, real);
  }

  /** Says when the body does not have the size that was typed. */
  private note(key: MeasurementKey, value: number | undefined, min: number, max: number, real: number | undefined): string {
    if (value === undefined) return '';
    const nearest = Math.min(max, Math.max(min, value));
    if (nearest !== value) return `This mannequin goes from ${min} to ${max} cm, so it is shown at ${nearest} cm.`;
    if (key === 'heightCm' && real !== undefined && Math.abs(real - value) > 0.5) {
      return `With this back length and inside leg, the body is ${real.toFixed(1)} cm tall.`;
    }
    return '';
  }
}

type OptionalKey = Exclude<MeasurementKey, 'bustCm' | 'waistCm' | 'hipCm' | 'heightCm'>;
const isOptional = (key: MeasurementKey): key is OptionalKey => FIELDS.some((field) => field.key === key && field.hint !== undefined);
