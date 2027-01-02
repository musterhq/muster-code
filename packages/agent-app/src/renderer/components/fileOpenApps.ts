import type {OpenWithApp} from '../../shared/domains/files-protocol';

/** Round 2: the app "Open in" names. The host lists the installed apps that open this kind of file, in preference order,
 *  with their real icons (`files.openWith.apps`); the editor chosen last in "Open in" wins when it is one of them.
 *  The host has no lookup for the system's own default app yet, so this is Muster's pick, not Launch Services'. */
export function defaultOpenApp(apps: readonly OpenWithApp[], remembered: string): OpenWithApp | undefined {
  const usable = apps.filter(app => app.id !== 'finder');
  return usable.find(app => app.id === remembered) ?? usable[0];
}
