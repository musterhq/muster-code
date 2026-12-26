"""Read-only setup check. Run with the Python environment containing frappectl 0.29.1."""
import argparse
import sys
from frappectl import config
from frappectl.session import ClientFactory, credential_provider


def check(credentials):
    if not isinstance(credentials.credential, config.OAuthCredential):
        raise ValueError("Use a named OAuth profile. API keys are not supported.")
    with ClientFactory().client_for(credentials, credential_provider(credentials), debug=False) as client:
        def read(name):
            return client.call_method("muster_enterprise.api." + name, http_method="GET")

        site = read("discover")
        if site.get("version") != 1 or not site.get("site_id"):
            raise ValueError("Incompatible site.")
        home = read("home")
        if home.get("site_id") != site["site_id"] or home.get("user") != client.get_logged_user():
            raise ValueError("Unexpected site or account.")
        print("Verified signed-in account and site.")
        print("Assigned workspaces", len(home["workspaces"]))
        print("Site advertises native MCP" if site.get("mcp") else "Site uses Frappe methods")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", help="Named frappectl OAuth profile")
    try:
        check(config.resolve(parser.parse_args().profile, interactive=False))
    except Exception:
        sys.exit("Could not verify this profile. Check OAuth sign-in, the Muster app and your site role.")
