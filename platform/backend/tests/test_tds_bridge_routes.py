import unittest

from app.modules.compliance.api import tds_bridge


class TdsBridgeRouteTests(unittest.TestCase):
    def test_filing_and_form3cd_routers_are_mounted(self):
        paths = {route.path for route in tds_bridge.router.routes}
        self.assertIn("/api/compliance/tds/filing/manifest", paths)
        self.assertIn("/api/compliance/tds/form-3cd/manifest", paths)


if __name__ == "__main__":
    unittest.main()
