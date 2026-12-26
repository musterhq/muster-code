import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe=sys.modules["frappe"]=Mock()
from muster_enterprise.policy import restrict, request_key
# Spec: MUS-SPEC-13-1099D
row = SimpleNamespace(name="Ops",allow_orders=0, allow_agent=1, private_notes=1,team_messages=1,allow_learning=1,daily_budget=1500)
restrict(row,[SimpleNamespace(disabled=0,deny_agent=1,deny_drive=0,deny_browser=0,deny_drafts=0,deny_inbox=0,deny_drawings=0,deny_annotations=0,deny_github=0,deny_autodesk=0,deny_routines=0,deny_documents=0,deny_records=0,deny_gmail=0,deny_team=1,deny_orders=0,deny_memory=0,deny_notes=0,daily_limit=500)])
assert not row.allow_agent and not row.team_messages and not row.allow_orders and row.daily_budget==500
assert request_key("a","u","w","Agent","n")!=request_key("b","u","w","Agent","n")
assert request_key("a","u","w","Agent","n")!=request_key("a","v","w","Agent","n")
assert request_key("a","u","w","Agent","n")!=request_key("a","u","w","Private","n")
assert not restrict(row,[SimpleNamespace(disabled=1)])
