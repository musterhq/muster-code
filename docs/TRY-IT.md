# Try the hosted Muster Server on your Mac

One command starts a private copy of the whole hosted setup on this Mac: a database, the Muster Server, an owner, an employee, a project with
tickets, and a worker that does the work. Nothing goes on the internet, no model key and no account is needed, and it only touches the folder
`~/.muster-work/try-hosted`.

## Start

You need Node 24 and PostgreSQL 14 (`brew install postgresql@14`). In the Muster folder:

```sh
scripts/try-hosted.sh up
```

The first run builds the app (about a minute), and it builds again whenever the code has changed since the last build, so the demo always shows the current screens. It then prints a web address and two logins (the owner and an employee). They are also saved
in `~/.muster-work/try-hosted/logins.txt`, readable only by you.

## What you will see

Open the address and sign in as **owner**. The project **Demo: invoices and code** already has eight tickets. The worker has run five of them
and they are waiting for **you** to review:

| Ticket | What the worker reports |
| --- | --- |
| Document check: invoice vs purchase order | invoice INV-204 bills **50** chairs |
| Receiving check: delivery note vs goods received | **46** received, **4** outstanding, 92% |
| Fix off-by-one in pagination | diff and 13 tests passed |
| Add regression tests for page boundaries | diff and 13 tests passed |
| Fix flaky clock test | **3 tests failed** (on purpose) |

Things to try:

1. **Approve the two finance checks.** The third ticket, "Recommendation and approval request", waits for both. The moment you approve them
   the worker picks it up and runs it. Approve it too: that is one finished 50 / 46 / 4 outcome.
2. **Try to approve "Fix flaky clock test".** The server refuses, because its evidence says tests failed, however kind your note is.
3. **Sign in as maya** in a private window. She was given editor access to this project and owns two of the tickets ("Release 1.0.1" and the
   original request). The demo script does not check what she sees in the browser; tell us if anything looks wrong for her.
4. Open the dashboard: tickets verified, worker slots, and cost. The cost shown is a made-up number from the demo worker and is labelled as a test.
5. Stop everything with `scripts/try-hosted.sh stop`. `up` later starts the same demo again, with its tickets and logins as you left them (add `--lan` to reach it from a phone); `reset` then `up` starts fresh.

## Connect the desktop app and the phone

- **Desktop app:** Settings, then Server, enter the address, sign in as owner.
- **Phone:** start with `scripts/try-hosted.sh up --lan`. The server then listens on your Wi-Fi and prints a second address for the phone.
  This sends your demo password over plain HTTP on your own network, so use it only at home and only for the demo.

## Commands

| Command | What it does |
| --- | --- |
| `scripts/try-hosted.sh up [--lan]` | Start everything and set up the demo |
| `scripts/try-hosted.sh status` | Is it running, and where |
| `scripts/try-hosted.sh check [--approve]` | Test that the demo behaves; with `--approve` it also acts as the reviewer and approves the finance tickets |
| `scripts/try-hosted.sh stop` | Stop the worker, server and database (the data stays) |
| `scripts/try-hosted.sh up` after `stop` | Start the same demo again, data and logins kept |
| `scripts/try-hosted.sh reset` | Stop and delete the demo folder |

## What this is not

This is the real server, the real database and the real worker program, but a made-up job: the worker runs a small fixed script instead of a
model, so the same tickets give the same answers every time. It proves the flow (assign, run in a sandbox, evidence, independent review,
dependency release, cost label). It does not prove how a real model behaves, a real phone, signing and updates, HTTPS on a public address,
or what happens with many people at once.
