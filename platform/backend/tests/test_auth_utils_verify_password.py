import unittest

from app.core.auth_utils import hash_password, verify_password


class VerifyPasswordTests(unittest.TestCase):
    def test_verify_password_returns_false_for_missing_hash(self):
        self.assertFalse(verify_password("secret", None))  # type: ignore[arg-type]

    def test_verify_password_returns_false_for_blank_hash(self):
        self.assertFalse(verify_password("secret", ""))
        self.assertFalse(verify_password("secret", "   "))

    def test_verify_password_still_validates_bcrypt_hash(self):
        hashed = hash_password("correct-password")
        self.assertTrue(verify_password("correct-password", hashed))
        self.assertFalse(verify_password("wrong-password", hashed))


if __name__ == "__main__":
    unittest.main()
