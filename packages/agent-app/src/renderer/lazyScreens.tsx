import React, {Suspense, lazy, type ComponentType} from 'react';
import {AreaBoundary} from './components/AreaBoundary';
// Styles: esbuild folds the stylesheets of these lazy chunks into main.css (index.html links only that);
// scripts/build.mjs fails the build if a lazy chunk ever carries a stylesheet missing from main.css.

import {screenLoaders} from './screenPreload';
export {screenLoaders, preloadScreens} from './screenPreload';

/** React.lazy over a named export. */
export function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, name: K): React.LazyExoticComponent<M[K] & ComponentType<any>> {
  return lazy(() => load().then(module => ({default: module[name] as M[K] & ComponentType<any>})));
}

export const LazyProjectsScreen = lazyNamed(screenLoaders.projects, 'ProjectsScreen');
export const LazyMemoryScreen = lazyNamed(screenLoaders.memory, 'MemoryScreen');
export const LazyAutomationsScreen = lazyNamed(screenLoaders.automations, 'AutomationsScreen');
export const LazyHubScreen = lazyNamed(screenLoaders.hub, 'HubScreen');
export const LazyCompareScreen = lazyNamed(screenLoaders.compare, 'CompareScreen');
export const LazyPullRequestsScreen = lazyNamed(screenLoaders.pulls, 'PullRequestsScreen');
export const LazyIssuesScreen = lazyNamed(screenLoaders.issues, 'IssuesScreen');
export const LazyUsageScreen = lazyNamed(screenLoaders.usage, 'UsageScreen');
export const LazyPreferencesScreen = lazyNamed(screenLoaders.settings, 'PreferencesScreen');
export const LazyPullRequestTab = lazyNamed(screenLoaders.pullRequest, 'PullRequestTab');
export const LazyPullRequestDetail = lazyNamed(screenLoaders.pullRequest, 'PullRequestDetail');
export const LazyGitHistoryTab = lazyNamed(screenLoaders.history, 'GitHistoryTab');
export const LazyScopedComputerTab = lazyNamed(screenLoaders.computer, 'ScopedComputerTab');
export const LazyDeviceTab = lazyNamed(screenLoaders.device, 'DeviceTab');

/** Quiet placeholder while a chunk loads: no spinner flash, just the surface's own background. */
export function ScreenFallback({label}: {label: string}): React.ReactElement {
  return <div className="lazy-screen-fallback" role="status" aria-busy="true" aria-label={`Loading ${label}`}/>;
}

export function LazyBoundary({label, children}: {label: string; children: React.ReactNode}): React.ReactElement {
  // R3: a render fault (or a chunk that failed to load) stays inside this screen or tab.
  return <AreaBoundary area={label} scope="screen"><Suspense fallback={<ScreenFallback label={label}/>}>{children}</Suspense></AreaBoundary>;
}
