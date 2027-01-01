"""Private file pin acceptance tests on disposable Frappe sites only."""
import sys
from pathlib import Path
from unittest.mock import patch
import frappe
from frappe.utils.backups import new_backup
from frappe.model.sync import sync_for
from muster_enterprise import api

for site in ('muster.localhost','operations.localhost'):
    frappe.init(site=site)
    try:
        frappe.connect()
        print(site,frappe.conf.db_type,flush=True)
        if 'backup' in sys.argv:
            b=new_backup(force=True,ignore_files=True,ignore_conf=True)
            assert Path(b.backup_path_db).stat().st_size
            print('Backup verified',flush=True)
            continue
        # Spec: MUS-SPEC-15-1194A
        from muster_enterprise.file_pins import review
        if 'sync' in sys.argv:
            frappe.flags.in_migrate=True
            sync_for('muster_enterprise', force=True)
            frappe.flags.in_migrate=False
            frappe.clear_cache()
            frappe.db.commit()
        workspace=frappe.db.get_value('Muster Workspace',{},'name')
        assert workspace
        user=frappe.session.user
        row=frappe._dict(name=workspace,allow_context_files=1,allow_drawings=1,allow_agent=1,agent_profile="demo")
        site_obj=frappe._dict(site_id='test')
        def read(digest='a'*64,**kw):
            return review(workspace,'upload',digest,**kw)['rows'][0]
        body='[{"id":1,"which":0,"surface":"Page 1","label":"Page 1","body":"Review","rect":{"left":0.2,"top":0.2,"width":0.1,"height":0.1}}]'
        def denied(fn):
            try:fn()
            except (frappe.PermissionError,frappe.ValidationError):return
            raise AssertionError('request should fail')
        with patch.object(api,'access',return_value=(site_obj,user,row)):
            assert read()['pins']=='[]'
            saved=read(pins=body,base='')
            assert 'Review' in read()['pins'] and read()['base']==saved['base']
            assert read('b'*64)['pins']=='[]'
            denied(lambda:read(pins=body,base='outdated'))
            denied(lambda:read(pins=body.replace('0.2','1.1'),base=saved['base']))
            denied(lambda:read(pins=body.replace('"body"', '"quote"'),base=saved['base']))
            with patch.object(api,'access',return_value=(site_obj,'other@example.test',row)):
                assert read()['pins']=='[]'
            row.allow_context_files=0
            denied(read)
            row.allow_context_files=1
            assert read(pins='[]',base=saved['base'])['pins']=='[]'
            from muster_enterprise import drafts
            row.allow_drafts=1
            first=drafts.save(workspace,'report','Isolated review','','v1','')['rows'][0]
            one=review(workspace,'draft',first['id'],first['base'],pins=body)['rows'][0]
            second=drafts.save(workspace,'report','Isolated review','','v2','',first['id'],first['base'])['rows'][0]
            assert review(workspace,'draft',first['id'],second['base'])['rows'][0]['pins']=='[]'
            assert review(workspace,'draft',first['id'],first['base'])['rows'][0]==one
            assert 'Review' in review(workspace,'cad','a'*64,pins=body)['rows'][0]['pins']
            assert read()['pins']=='[]'
            print('Draft history and CAD scope passed')
            print('Save, reload, ownership, revision, conflict, bounds, revocation and deletion passed',flush=True)
    finally:
        if frappe.db:frappe.db.rollback()
        frappe.destroy()
