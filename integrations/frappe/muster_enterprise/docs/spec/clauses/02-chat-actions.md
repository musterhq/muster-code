# Private work chat actions

<a id="mus-spec-02-1164a"></a>
#### MUS-SPEC-02-1164A: Rename, archive and restore a private work chat

- Precondition: The signed-in desktop employee has Agent access. Another employee and another workspace may have chosen the same conversation UUID.
- Action: Rename one chat, archive twice, restore and read the list after each operation. Try another account, site or workspace, revoked access, an invalid title, a legacy thread, a bridged thread and a projected work order.
- Expected result: Only the matching private chat changes. The title and archive state persist without changing its messages, order, avatar or identity. A legacy, bridged or projected chat is read-only. Missing schema or a revoked grant cannot permit a write. No action deletes a record. Archived conversations return an authorized historical receipt for an exact retry but reject new work before dispatch and again before finalization.
- Test: tests/chat_actions.py::test_private_history
- Test: tests/chat_actions.py::test_refusals
- Test: tests/chat_actions.py::test_rollout
- Test: tests/chat_actions.py::test_archived_post
- Environment: Synthetic employee permissions and private history. Separate local MariaDB and PostgreSQL fixture runs.
- Known gaps: No production site, real employee or native UI.
- Evidence: Local bench Python, `python -B tests/chat_actions.py`, 4 passed, 0 failed or skipped on the working tree based on fa4e79808b77581264da59294fad35d51f95187d. Six related suites passed 32 more tests. Local MariaDB and PostgreSQL both passed schema, metadata persistence, isolation, archived POST refusal and restore checks. Five synthetic chats per database were rolled back. OAuth and duplicate detection were simulated in the database fixture.
