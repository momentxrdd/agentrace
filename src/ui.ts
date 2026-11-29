const enabled = process.stdout.isTTY && !process.env.NO_COLOR;

const wrap = (open: number, close: number) => (s: string) => (enabled ? `\u001b[${open}m${s}\u001b[${close}m` : s);

export const bold = wrap(1, 22);
export const dim = wrap(2, 22);
export const red = wrap(31, 39);
export const green = wrap(32, 39);
export const yellow = wrap(33, 39);
export const cyan = wrap(36, 39);

const ANSI = /\u001b\[[0-9;]*m/g;
export const visibleLength = (s: string) => s.replace(ANSI, '').length;

export function pad(s: string, width: number, align: 'left' | 'right' = 'left'): string {
	const gap = Math.max(0, width - visibleLength(s));
	return align === 'left' ? s + ' '.repeat(gap) : ' '.repeat(gap) + s;
}

/** Render rows as an aligned table with a header and a rule. */
export function table(headers: string[], rows: string[][], align: Array<'left' | 'right'> = []): string {
	const widths = headers.map((h, i) => Math.max(visibleLength(h), ...rows.map((r) => visibleLength(r[i] ?? ''))));
	const line = (cells: string[]) => cells.map((c, i) => pad(c, widths[i] ?? 0, align[i] ?? 'left')).join('  ');
	const rule = widths.map((w) => '-'.repeat(w)).join('  ');
	return [bold(line(headers)), dim(rule), ...rows.map(line)].join('\n');
}
