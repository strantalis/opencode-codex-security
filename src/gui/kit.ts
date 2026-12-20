import ui from '@opencode/ui';

/** Small building blocks shared by the Desktop panel's views. Colors are theme tokens only. */
export type Child = UiNode | string | number | null | undefined | false;

export const heading = (content: string, size = 14) =>
  ui.text(content, { size, weight: 'semibold', color: 'text-strong', role: 'heading', wrap: true });
export const body = (content: string, props: UiTextProps = {}) =>
  ui.text(content, { wrap: true, selectable: true, ...props });
export const muted = (content: string, props: UiTextProps = {}) =>
  ui.text(content, { size: 12, color: 'text-weak', wrap: true, ...props });
export const mono = (content: string, props: UiTextProps = {}) =>
  ui.text(content, {
    size: 12,
    mono: true,
    color: 'text-weak',
    wrap: true,
    selectable: true,
    ...props,
  });

export const stack = (children: Child[], props: UiBoxProps = {}) =>
  ui.col({ w: 'full', gap: 8, ...props }, children);
export const line = (children: Child[], props: UiBoxProps = {}) =>
  ui.row({ w: 'full', gap: 8, align: 'center', ...props }, children);

/** A bordered block: a card, a callout or a form. */
export const card = (children: Child[], props: UiFrameProps = {}) =>
  ui.frame(
    { w: 'full', pad: 12, gap: 10, radius: 8, fill: 'surface-1', border: 'border-weak', ...props },
    children,
  );

type Tone = 'danger' | 'warning' | 'info';
const tones: Record<Tone, { fill: SemanticToken; border: SemanticToken }> = {
  danger: { fill: 'status-danger-bg', border: 'status-danger' },
  warning: { fill: 'status-warning-bg', border: 'status-warning' },
  info: { fill: 'status-info-bg', border: 'status-info' },
};
/** A tinted callout, with an optional action at its end. */
export const callout = (tone: Tone, message: string, action?: Child) =>
  ui.frame(
    {
      direction: 'row',
      w: 'full',
      px: 10,
      py: 8,
      gap: 8,
      radius: 6,
      align: 'center',
      fill: tones[tone].fill,
      border: tones[tone].border,
      role: tone === 'danger' ? 'alert' : 'status',
    },
    [ui.text(message, { wrap: true, selectable: true, grow: 1, shrink: true }), action],
  );
export const alert = (message: string, action?: Child) => callout('danger', message, action);

/** A quiet text button, where the old panel had a link. */
export const link = (text: string, onPress: () => void, props: UiButtonProps = {}) =>
  ui.button({ text, variant: 'ghost', size: 'small', onPress, ...props });
export const button = (text: string, onPress: () => void, props: UiButtonProps = {}) =>
  ui.button({ text, size: 'small', onPress, ...props });

type BadgeVariant = 'neutral' | 'accent' | 'subtle' | 'warning' | 'danger' | 'success';
/** Contract 1.22 gave badges their tones. An older host draws its plain badge instead. */
let tonedBadges = true;
export function setContract(contract: string) {
  const [major = 1, minor = 0] = contract.split('.').map(Number);
  tonedBadges = major > 1 || minor >= 22;
}
export const badge = (
  text: string,
  variant: BadgeVariant = 'neutral',
  extra: { mono?: boolean; highContrast?: boolean } = {},
) => ui.badge(tonedBadges ? { text, variant, ...extra } : { text });
const statusVariants: Record<string, BadgeVariant> = {
  running: 'accent',
  awaiting_answers: 'warning',
  completed: 'success',
  error: 'danger',
  prepared: 'subtle',
};
export const statusBadge = (status: string, text: string) =>
  badge(text, statusVariants[status] ?? 'neutral');
const severityVariants: Record<string, BadgeVariant> = {
  critical: 'danger',
  high: 'danger',
  medium: 'warning',
  low: 'neutral',
};
export const severityBadge = (severity: string) =>
  badge(severity, severityVariants[severity] ?? 'neutral', {
    highContrast: severity === 'critical',
  });
export const toneBadge = (label: string, tone?: 'good' | 'warn' | 'muted') =>
  badge(label, tone === 'good' ? 'success' : tone === 'warn' ? 'warning' : 'neutral');

/** Label and value pairs, one per row. A value may be text or nodes. */
export const facts = (
  rows: (readonly [string, Child | readonly Child[]] | null | undefined | false)[],
) =>
  ui.col(
    { w: 'full', gap: 6 },
    rows.map((row) =>
      row
        ? ui.row({ w: 'full', gap: 12, align: 'start' }, [
            ui.text(row[0], { w: 104, size: 12, color: 'text-weak', wrap: true }),
            ui.col(
              { grow: 1, shrink: true, gap: 2 },
              (Array.isArray(row[1]) ? (row[1] as readonly Child[]) : [row[1] as Child]).map(
                (value) =>
                  typeof value === 'string' || typeof value === 'number'
                    ? body(String(value))
                    : value,
              ),
            ),
          ])
        : null,
    ),
  );

/** Three figures side by side, as coverage and known findings show them. */
export const stats = (items: (readonly [string, number | null | undefined])[]) =>
  ui.row(
    { w: 'full', gap: 8 },
    items.map(([label, value]) =>
      ui.frame({ grow: 1, pad: 10, gap: 2, radius: 6, fill: 'surface-2', border: 'border-weak' }, [
        ui.text(value ?? '–', { size: 18, weight: 'semibold', tabular: true }),
        muted(label),
      ]),
    ),
  );

/** Paths as chips that wrap. */
export const chips = (items: string[]) =>
  ui.row(
    { w: 'full', gap: 4, wrap: true },
    items.map((item) => badge(item, 'subtle', { mono: true })),
  );

/** A titled group inside a disclosure. */
export const group = (title: string, children: Child[], count?: number | null) =>
  stack([
    line([
      ui.text(title, { size: 12, weight: 'semibold', color: 'text-strong' }),
      count ? badge(String(count), 'subtle') : null,
    ]),
    ...children,
  ]);

export const bullets = (items: Child[]) =>
  stack(
    items.map((item) =>
      ui.row({ w: 'full', gap: 8, align: 'start' }, [
        ui.text('•', { color: 'text-weaker' }),
        ui.col({ grow: 1, shrink: true, gap: 2 }, [typeof item === 'string' ? body(item) : item]),
      ]),
    ),
    { gap: 4 },
  );

/** A determinate progress track. */
export const progress = (done: number, total: number, label: string) =>
  ui.frame({ w: 'full', h: 6, radius: 3, fill: 'surface-3', clip: 3, role: 'status', label }, [
    ui.box({
      w: `${total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0}%`,
      h: 'full',
      radius: 3,
      fill: 'accent',
    }),
  ]);

/** A header that opens and closes what is under it. The caller keeps the open state. */
export const disclosureRow = (
  key: string,
  title: string,
  open: boolean,
  onToggle: () => void,
  note: string | undefined,
  children: Child[],
) =>
  ui.col({ w: 'full' }, [
    ui.row(
      {
        key,
        w: 'full',
        py: 6,
        gap: 6,
        radius: 4,
        align: 'center',
        role: 'button',
        label: title,
        focusable: true,
        hover: 'surface-hover',
        onPress: onToggle,
      },
      [
        ui.icon(open ? 'chevron-down' : 'chevron-right', { size: 14, color: 'icon-weak' }),
        ui.text(title, {
          size: 12,
          weight: 'medium',
          color: 'text-strong',
          shrink: true,
          truncate: true,
        }),
        note ? badge(note, 'subtle') : null,
      ],
    ),
    open ? ui.col({ w: 'full', pl: 20, pt: 4, pb: 4, gap: 10 }, children) : null,
  ]);
