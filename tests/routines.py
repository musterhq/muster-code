"""Worker workflow with an independent identity, a retry and mid-read revocation."""
import sys
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import Mock, MagicMock
import unittest
from datetime import datetime, timedelta

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules['frappe'] = MagicMock()
frappe.whitelist = lambda **kwargs: lambda fn: fn
from muster_enterprise import routines


class RoutineCase(unittest.TestCase):
    # Spec: MUS-SPEC-13-1105A
    def test_delivery_and_revocation(self):
        now = datetime(2026,12,26,8,0)
        job = Row(name="daily", enabled=1, workspace="north", employee="buyer", next_check=now,
                  interval_hours=24, last_status="", last_check=None)
        frappe.get_doc.return_value = job
        frappe.utils.now_datetime.return_value = now
        frappe.session.user = 'scheduler'
        frappe.set_user.side_effect = lambda u: setattr(frappe.session, 'user', u)
        frappe.db.get_value.return_value = 1
        frappe.db.exists.return_value = False
        frappe.get_roles.return_value = ["Desk User"]
        site = Row(site_id="A", enabled=1, allow_routines=1, allow_agents=1, oauth_client='cli')
        workspace = Row(name="north", allow_agent=1, allow_orders=1, order_skill=1,
                        allow_routines=1, agent_name="Mira",erp_project='P',erp_company='C')
        api = routines.api = Mock()
        api.settings.return_value = site
        api.workspaces.return_value = [workspace]
        api.can_read_orders.return_value = True
        api.agent_available.return_value = True
        api._visible_orders.return_value = [{'name':'PO-01','status':'Draft','transaction_date':'2026-12-26'}]
        frappe.get_doc.side_effect = lambda dt, key, **kw: job if dt=="Muster Routine" else Mock()
        frappe.db.set_value.side_effect = lambda dt, name, values: vars(job).update(values)
        routines.run("daily")
        self.assertEqual(frappe.session.user, 'scheduler')
        self.assertEqual(job.next_check, now+timedelta(hours=24))
        self.assertEqual(api._insert.call_count,1)
        routines.run("daily")
        self.assertEqual(api._insert.call_count,1)
        job.next_check = now
        api.workspaces.side_effect = [[workspace], []]
        routines.run("daily")
        self.assertEqual(api._insert.call_count,1)
        self.assertEqual(job.last_status,'Access removed')
        self.assertEqual(frappe.session.user,'scheduler')

    # Spec: MUS-SPEC-13-1105B
    def test_out_of_bounds_interval_written_outside_the_form_is_disabled(self):
        for hours in (0, -1, None, 169):
            routines.api = Mock()
            routines.api.workspaces.return_value = [Row(name="north", allow_routines=1, order_skill=1)]
            routines.api.agent_available.return_value = True
            routines.api.can_read_orders.return_value = True
            frappe.session.user = "buyer"
            frappe.db.get_value.return_value = 1
            frappe.get_doc.side_effect = lambda dt, key=None, **kw: Mock(user_has_allowed_role=lambda: True) \
                if dt == "OAuth Client" else Row(enabled=1, allow_routines=1, allow_agents=1, oauth_client="cli")
            frappe.get_single.return_value = Row(enabled=1, allow_routines=1, allow_agents=1, oauth_client="cli")
            job = Row(name="tight", enabled=1, workspace="north", employee="buyer", interval_hours=hours)
            self.assertIsNone(routines.eligible(job), hours)


if __name__ == '__main__':
    unittest.main()
