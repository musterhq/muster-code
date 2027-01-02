"""Does project_delegation._capacity's SELECT ... FOR UPDATE in one workspace block claims in another?

Bench-only (needs a real site; MariaDB is the interesting case, PostgreSQL locks only returned rows):

    cd ~/frappe-bench/sites && ../env/bin/python ../apps/muster_enterprise/tests/delegation_locks_db.py SITE [SITE ...]

Inserts synthetic Muster Delegated Work rows in two workspaces with raw SQL, holds the exact _capacity lock for
workspace A in one transaction and, from a second connection with a 2 s lock wait, locks workspace B the same way
and updates a row in workspace B. It runs once without the composite indexes and once after indexes.ensure(),
rolls everything back and prints JSON. Synthetic data only.
"""
import json
import os
import sys
import time
import uuid

import frappe

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sites_db  # noqa: E402

WORK = "Muster Delegated Work"
INDEX = "muster_delegated_work_workspace_state_lease_expires"


def second_connection():
    conf = frappe.conf
    if frappe.db.db_type == "postgres":
        import psycopg2
        conn = psycopg2.connect(host=conf.db_host, port=conf.db_port or 5432, user=conf.db_user or conf.db_name,
                                password=conf.db_password, dbname=conf.db_name)
        conn.autocommit = False
        return conn, "SET lock_timeout = '2s'"
    import pymysql
    conn = pymysql.connect(host=conf.db_host, port=int(conf.db_port or 3306), user=conf.db_user or conf.db_name,
                           password=conf.db_password, database=conf.db_name, autocommit=False)
    return conn, "SET SESSION innodb_lock_wait_timeout = 2"


def quote(name):
    return '"%s"' % name if frappe.db.db_type == "postgres" else "`%s`" % name


def attempt(label):
    table = quote("tab" + WORK)
    frappe.db.rollback()
    held = frappe.db.get_values(WORK, filters={"workspace": "lock-ws-a", "state": "claimed",
                                               "lease_expires": [">", frappe.utils.now_datetime()]},
                                fieldname=["name"], as_dict=True, for_update=True)
    other, timeout = second_connection()
    outcome = {}
    try:
        with other.cursor() as cur:
            cur.execute(timeout)
            for what, sql in (
                ("lock workspace B (same _capacity query)",
                 "SELECT name FROM %s WHERE workspace='lock-ws-b' AND state='claimed' AND lease_expires > NOW() FOR UPDATE" % table),
                ("update a row in workspace B",
                 "UPDATE %s SET modified=NOW() WHERE name='lock-b-1'" % table),
                ("insert a new row in workspace B",
                 "INSERT INTO %s (name, workspace, state, creation, modified, owner, modified_by, docstatus, idx) "
                 "VALUES ('lock-b-new-%s', 'lock-ws-b', 'open', NOW(), NOW(), 'Administrator', 'Administrator', 0, 0)"
                 % (table, uuid.uuid4().hex[:8]))):
                start = time.time()
                try:
                    cur.execute(sql)
                    outcome[what] = "not blocked (%.2fs)" % (time.time() - start)
                except Exception as error:
                    outcome[what] = "BLOCKED: %s (%.2fs)" % (str(error)[:80], time.time() - start)
                    other.rollback()
                    cur.execute(timeout)
        other.rollback()
    finally:
        other.close()
        frappe.db.rollback()
    return dict(case=label, rows_locked_in_a=len(held), **outcome)


def main(site):
    sites_db.connect(site)
    frappe.set_user("Administrator")
    table = quote("tab" + WORK)
    frappe.db.sql("DELETE FROM %s WHERE name LIKE 'lock-%%'" % table)
    for ws in ("a", "b"):
        for i in range(200):
            state = "claimed" if i % 4 == 0 else "open"
            frappe.db.sql("INSERT INTO %s (name, workspace, state, lease_expires, creation, modified, owner, modified_by, "
                          "docstatus, idx) VALUES (%%s, %%s, %%s, %%s, NOW(), NOW(), 'Administrator', 'Administrator', 0, 0)"
                          % table, ("lock-%s-%d" % (ws, i), "lock-ws-" + ws, state,
                                    frappe.utils.add_to_date(frappe.utils.now_datetime(), minutes=30)))
    frappe.db.commit()
    from muster_enterprise import indexes
    drop = ("DROP INDEX IF EXISTS %s" % quote(INDEX)) if frappe.db.db_type == "postgres" else \
        "ALTER TABLE %s DROP INDEX IF EXISTS %s" % (table, quote(INDEX))
    frappe.db.sql_ddl(drop)
    results = [attempt("without the composite index")]
    indexes.ensure()
    frappe.db.commit()
    results.append(attempt("with (workspace, state, lease_expires)"))
    frappe.db.sql("DELETE FROM %s WHERE name LIKE 'lock-%%'" % table)
    frappe.db.commit()
    print(json.dumps(dict(db=frappe.db.db_type, results=results), indent=1))


if __name__ == "__main__":
    for site in sites_db.sites():
        main(site)
        frappe.destroy()
