# Configure skills in Desk

<a id="mus-spec-02-1162t"></a>
#### MUS-SPEC-02-1162T: Manage skills and audience-specific access in Desk
- Precondition: A System Manager has saved a workspace. No skill or assignment has been enabled.
- Action: Open Skills, create a skill and start an assignment. Change audience from one user to a group and then to the whole workspace.
- Expected result: Only System Managers can manage the two DocTypes. New records and personal permissions start disabled. Each target control is shown and required only for its audience. Switching audience removes obsolete targets. The assignment shortcut carries the saved skill or workspace without saving or enabling the assignment.
- Test: tests/admin_skills.py::test_admin_flow
- Environment: Local schema and sidebar JSON with actual form scripts run against a simulated Desk.
- Known gaps: No live site or migration.
- Evidence: The baseline failed because Desk had no Skills section. On the working tree based on d817a705, `python3 -B tests/admin_skills.py` passed the form and permission checks and `python3 -B tests/enterprise_skills.py` passed four backend tests. All four edited form scripts passed `node --check`.
