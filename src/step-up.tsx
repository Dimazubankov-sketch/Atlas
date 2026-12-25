// The single-owner server authenticates each request with HTTP Basic.
export function useStepUp() {
  return { run: <T,>(action: () => Promise<T>) => action(), dialog: null };
}
