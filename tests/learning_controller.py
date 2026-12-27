"""Controller rehearsal with disposable storage and a simulated Compose daemon."""
import json
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "hindsight"))
import reconcile


class Deployment(unittest.TestCase):
    # Spec: MUS-SPEC-13-1101A
    def test_repeat_health_restart_and_wrong_host(self):
        with tempfile.TemporaryDirectory() as root, patch.object(reconcile, "_compose") as compose, \
                patch.object(reconcile, "_healthy", side_effect=[False, False, True, True]):
            config = Path(root) / "site_config.json"
            config.write_text(json.dumps({"muster_hindsight_key": "z" * 32}))
            policy = dict(site_config=str(config), host=socket.gethostname(), site="site-a", port=18080,
                          image="images.hindsight.ai/hindsight@sha256:" + "a" * 64,
                          state=str(Path(root) / "state"))
            with self.assertRaises(PermissionError):
                reconcile.apply(dict(policy, host="wrong.example"))
            compose.assert_not_called()
            with self.assertRaises(RuntimeError):
                reconcile.apply(policy)
            first = reconcile.apply(policy)
            self.assertEqual(first, reconcile.apply(policy))
            self.assertEqual(first["muster_hindsight_url"], "http://127.0.0.1:18080")
            self.assertEqual([c.args[-1] for c in compose.call_args_list], ["up", "restart", "up", "up"])
            specs = [json.dumps(c.args[0], sort_keys=True) for c in compose.call_args_list]
            self.assertEqual(len(set(specs)), 1)
            self.assertNotIn("z" * 32, specs[0])
            self.assertIn("127.0.0.1:18080:8888", specs[0])
            with self.assertRaises(PermissionError):
                reconcile.apply(dict(policy, port=18081))


if __name__ == "__main__":
    unittest.main()
