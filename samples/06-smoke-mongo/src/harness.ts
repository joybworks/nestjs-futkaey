/* Tiny assertion harness: PASS/FAIL are checks that must hold, OBSERVE records behaviour for a human to judge. */
type Row = { kind: 'PASS' | 'FAIL' | 'OBSERVE'; name: string; detail?: string };
const rows: Row[] = [];

export async function check(name: string, fn: () => Promise<unknown> | unknown): Promise<void> {
  try {
    const result = await fn();
    if (result === false) rows.push({ kind: 'FAIL', name });
    else rows.push({ kind: 'PASS', name });
  } catch (error) {
    rows.push({ kind: 'FAIL', name, detail: error instanceof Error ? error.message : String(error) });
  }
}

export async function observe(name: string, fn: () => Promise<unknown> | unknown): Promise<void> {
  try {
    const result = await fn();
    rows.push({ kind: 'OBSERVE', name, detail: `returned ${JSON.stringify(result)?.slice(0, 120)}` });
  } catch (error) {
    const msg = error instanceof Error ? `${error.constructor.name}: ${error.message}` : String(error);
    rows.push({ kind: 'OBSERVE', name, detail: `threw ${msg.slice(0, 160)}` });
  }
}

export function report(title: string): number {
  console.log(`\n=== ${title} ===`);
  for (const r of rows) console.log(`${r.kind.padEnd(8)} ${r.name}${r.detail ? `  -> ${r.detail}` : ''}`);
  const fails = rows.filter(r => r.kind === 'FAIL').length;
  const passes = rows.filter(r => r.kind === 'PASS').length;
  console.log(`\n${passes} passed, ${fails} failed, ${rows.filter(r => r.kind === 'OBSERVE').length} observations`);
  return fails;
}
