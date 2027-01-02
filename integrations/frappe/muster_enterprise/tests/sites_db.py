"""Choose the disposable Frappe sites that the *_db.py tests may write to.

Name the sites on the command line, or set MUSTER_TEST_SITES to a comma-separated list. A site is used only when its
site_config.json sets allow_tests, the same switch `bench run-tests` requires, so a named production site is refused
before anything connects to its database. Run the tests from the bench's sites folder:

    cd frappe-bench/sites
    ../env/bin/python ../apps/muster_enterprise/tests/project_catalog_db.py test-pg.localhost test-maria.localhost
    MUSTER_TEST_SITES=test-pg.localhost ../env/bin/python ../apps/muster_enterprise/tests/file_pins_db.py sync

Each test rolls back its own changes; use a site you can throw away all the same.
"""
import os
import sys

import frappe

USAGE = ("Name at least one disposable test site: pass it as an argument or set MUSTER_TEST_SITES=site1,site2. "
         "Its site_config.json must set allow_tests.")


def sites(flags=()):
    """Sites from the arguments (anything that is not one of the test's own flags), else from MUSTER_TEST_SITES."""
    named = [arg for arg in sys.argv[1:] if arg not in flags and not arg.startswith("-")]
    named = named or [name.strip() for name in os.environ.get("MUSTER_TEST_SITES", "").split(",") if name.strip()]
    if not named:
        raise SystemExit(USAGE)
    return named


def connect(site):
    """Open a site for a test, or stop when the site is not marked as a test site."""
    frappe.init(site=site)
    if not frappe.conf.get("allow_tests"):
        frappe.destroy()
        raise SystemExit(f"{site} is not a test site. Refusing to run. Set allow_tests in its site_config.json "
                         f"(bench --site {site} set-config allow_tests true) only on a site you can throw away.")
    frappe.connect()
