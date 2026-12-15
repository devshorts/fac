/** Set to 1 only by `pnpm test:live`; live suites call real models only while it is. */
export const LIVE_GATE_ENV = 'FAC_LIVE';

export function isLiveGateOpen(value: string | undefined): boolean {
  return value === '1';
}
