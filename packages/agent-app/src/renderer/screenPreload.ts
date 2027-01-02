/**
 * Demand-loaded screens and resource tabs (PER-01). Startup parses only the work surface; every screen and heavy
 * resource tab loads on first use. preloadScreens() warms only Settings and Projects on idle after boot (#1240): they
 * are the screens people open most, so they open without a loading state, and the rest cost no memory until opened.
 * Kept free of JSX so the preload rules can be checked without a renderer build.
 */
export const screenLoaders = {
  projects: () => import('./components/ProjectsScreen'),
  memory: () => import('./components/MemoryScreen'),
  automations: () => import('./components/AutomationsScreen'),
  hub: () => import('./components/HubScreen'),
  compare: () => import('./components/CompareScreen'),
  pulls: () => import('./components/pulls/PullRequestsPage'),
  issues: () => import('./components/issues/IssuesPage'),
  usage: () => import('./components/UsageScreen'),
  settings: () => import('./components/PreferencesScreen'),
  pullRequest: () => import('./components/PullRequestTab'),
  history: () => import('./components/GitHistoryTab'),
  computer: () => import('./components/ScopedComputerTab'),
  device: () => import('./components/devices/DeviceTab'),
} as const;

type Loaders = {readonly [K in keyof typeof screenLoaders]: () => Promise<unknown>};
const onIdle = (run: () => void): void => {
  const idle = (globalThis as {requestIdleCallback?: (cb: () => void, opts?: {timeout: number}) => number}).requestIdleCallback;
  if (idle) idle(run, {timeout: 4000}); else setTimeout(run, 1500);
};

/** The screens warmed after boot. Every other screen shows its quiet placeholder for a moment the first time it opens. */
export const PRELOADED_SCREENS = ['settings', 'projects'] as const satisfies readonly (keyof typeof screenLoaders)[];

let preloaded = false;
/** Warm the PRELOADED_SCREENS chunks once the renderer is idle, so opening them is instant. Failures are ignored:
 *  the real navigation retries the import and surfaces its own error. */
export function preloadScreens({loaders = screenLoaders as Loaders, schedule = onIdle}: {loaders?: Loaders; schedule?: (run: () => void) => void} = {}): void {
  if (preloaded && loaders === screenLoaders) return;
  if (loaders === screenLoaders) preloaded = true;
  schedule(() => { for (const name of PRELOADED_SCREENS) void loaders[name]().catch(() => {}); });
}
