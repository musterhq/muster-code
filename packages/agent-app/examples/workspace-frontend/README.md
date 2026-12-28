# Muster workspace frontend

This local desktop example replaces the current window’s content with an activity calendar, a searchable queue of chats and tasks, and an agent list. It uses only the active account’s snapshot. No installation, build step, web server or sample data is required.

## Open the example

1. Review every file in this folder. Only use a local build you trust. It can display private titles, task statuses and agent names.
2. In a Personal or signed-in Enterprise window, choose **View → Use Custom Frontend…** or press **Cmd/Ctrl+Shift+U**. Select this folder, which contains `index.html`. A remote URL is not supported.
3. Check the folder path and SHA-256 fingerprint in the native dialog. In Personal, select **Trust and use**. In Enterprise, the exact build must first be approved for this site.
4. To leave, choose **Return to Muster**, **View → Restore Muster Frontend**, or **Cmd/Ctrl+Shift+Escape**. Opening an existing chat or starting a new one also returns to the standard interface.

## Approve an Enterprise build

Choose **Copy fingerprint** in the native dialog. A System Manager should independently review the same build, verify its fingerprint, and open **Muster Settings → Branding & labels → Approved desktop frontend**. Enable **Approve a local frontend build**, enter a build name and paste the 64 lowercase hexadecimal characters into **Build folder SHA-256**. Save, select the folder again and confirm **Trust and use**.

The fingerprint covers relative file paths and contents, including this README. Renaming or editing a file requires new approval. Deploy the exact reviewed folder to each device. The fingerprint does not grant any workspace or record permissions. Personal builds reload on local changes. Enterprise changes restore the standard interface until the revised build is approved.

## Use the dashboard

- Select a calendar day to see chats last updated that day. Arrow keys move between dates and Enter applies the filter. Select the day again or clear the filter to return. Each chat contributes once, using its most recent update in local time. Missing or invalid dates are omitted from the calendar.
- Use **Chats** or **Tasks** to search the supplied work queue. Tasks and agents are read-only. The host may send fewer rows than the full workspace contains.
- Choose **Customize** to hide, show or move widgets. **Reset layout** restores the original order. The example keeps these choices in memory. Reloading the frontend or leaving the view resets them.

## Host interface

The preload exposes this asynchronous interface as `window.musterFrontend`. The host checks the current account and build. Handle rejected calls and discard unavailable data.

```ts
interface MusterFrontend {
  snapshot(): Promise<{
    mode: 'personal' | 'enterprise'
    name: string
    workspace: string
    chats: Array<{ id: string; title: string; updated: string }>
    tasks: Array<{ id: string; title: string; status: string }>
    agents: Array<{ id: string; name: string }>
  }>
  openChat(id: string): Promise<void>
  newChat(): Promise<void>
  restore(): Promise<void>
  refresh(): Promise<void>
}
```

`snapshot()` returns up to 300 chats, 200 tasks and 100 agents. Pass only a visible chat’s opaque ID to `openChat`. `refresh()` reloads the local view. The bridge exposes no chat bodies, sending, commands, credentials or arbitrary file access. No personal runtime bridge is available.

## Adapt the folder

Keep scripts and CSS in local files referenced by relative paths. The sandbox blocks network requests, remote scripts, inline JavaScript, frames, form submissions, popups and downloads. This example uses no persistent storage. Keep secrets, hidden files, links and development dependencies outside the build. Limits are 2,048 files, 128 directories including the root, 12 levels of nesting, 16 MiB per file and 64 MiB total. Use a local build folder with supported static assets only.
