# Team discussion replies (MUS-SPEC-02-1197)

An employee message in Team that explicitly mentions the workspace assistant or an enabled team specialist is committed to the room before any model call, under the employee's request key. Access is re-checked when the message is saved and again before the answer is saved.

If the agent is busy, the daily budget is exhausted, or the model fails, no agent reply is posted. The employee sees an error that says the message was posted and the agent did not reply. Re-sending with the same request id never posts the message a second time. It asks for a reply only while that request has no reply yet. The reply carries a request key derived from the employee's request, so it is stored at most once. The prompt contains up to 8 earlier Team messages, excluding the question itself, and never includes private chats, files or tools. The response contract is unchanged: a successful send returns the refreshed Team rows.
