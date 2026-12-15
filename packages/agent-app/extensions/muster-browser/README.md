# Share a tab with Muster

Start the assistant inbox watcher with a browser configuration. In Chrome’s extension settings enable Developer mode and load this directory unpacked. Open a website, click the extension and save the listener port and private browser token. Use a separate random token of at least 32 characters, never the automation secret.

Check the displayed title and site before choosing **Send to assistant**. Titles can contain personal information. The extension shares the title and origin only. It has temporary active-tab access and permission to contact loopback. It cannot monitor other tabs, page contents, notifications or browsing history. Remove the extension to clear its local configuration and rotate the listener token to revoke access.
