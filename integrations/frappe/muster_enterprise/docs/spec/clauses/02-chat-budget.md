# Private chat budgets

<a id="mus-spec-02-1162a"></a>
#### MUS-SPEC-02-1162A: standalone greetings stay within the existing allowance
- Precondition: An employee has a limited budget and a large catalogue of permitted Flow tools.
- Action: Send a greeting, then ask for work and try a request after exhausting the allowance.
- Expected result: Only standalone greetings omit tool discovery. Regular requests keep their tools. Insufficient funds prevent dispatch.
- Test: tests/chat_budget.py::test_greetings_and_requests
- Environment: Isolated synthetic workspace and scripted provider.
- Known gaps: No live provider.
- Before the fix: A greeting exhausted the allowance before dispatch.
- Evidence: `python -B tests/chat_budget.py` passed 3 cases on the working tree based on 5b8517e9. See the integration results below.

<a id="mus-spec-02-1162b"></a>
#### MUS-SPEC-02-1162B: charge verified usage only for the completed private turn
- Precondition: Earlier work has consumed part of a daily allowance.
- Action: Send two private requests, try malformed usage reports and run a scheduled task.
- Expected result: A completed chat can release unused tokens. Missing or invalid usage keeps the full reservation. Since #1338 scheduled work also settles to its verified usage, on its own background allowance. The next call cannot exceed the remaining budget or 512 output tokens.
- Test: tests/chat_budget.py::test_settlement_and_fallback
- Environment: Isolated synthetic workspace and scripted provider.
- Known gaps: A provider may omit usage.
- Before the fix: The completed 150-token response was charged 1,109 units. A separate malformed report released units despite exceeding the prompt reservation.
- Evidence: `python -B tests/chat_budget.py` passed 3 cases on the working tree based on 5b8517e9. See the integration results below.

<a id="mus-spec-02-1162c"></a>
#### MUS-SPEC-02-1162C: return the employee's daily workspace usage with authorized messages
- Precondition: An employee has other work in this workspace.
- Action: Post, refresh at or above the daily limit, view private notes, lose access or encounter an unavailable usage ledger.
- Expected result: Authorized agent reads and posts include only used units, effective limit and site day as budget metadata. Other surfaces never include that notice. A missing estimate never grants access or prevents reading authorized history.
- Test: tests/chat_budget.py::test_message_budget
- Environment: Isolated synthetic workspace and scripted provider.
- Known gaps: No production records.
- Before the fix: The post response had no budget field.
- Evidence: `python -B tests/chat_budget.py` passed 3 cases on the working tree based on 5b8517e9. See the integration results below.

## Integration results

The local Python 3.14.7 run executed 52 isolated scripts under `tests/`, with 330 unit tests passing, zero skipped and the tenant assertions passing. The run used `DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib` for document rendering. The live-site acceptance script and operator reconciliation command were excluded. A separate offline check used Frappe v16’s `call_method` and `success_result` with a stubbed method response to confirm the budget survives under `structuredContent.result.budget`.
