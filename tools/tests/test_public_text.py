"""python3 -m unittest discover -s tools/tests"""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import public_text  # noqa: E402

BAD = "see /" + "Users/someone/secret for the notes\n"  # split so this file passes the check itself


def git(root: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True)


class IndexMode(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        git(self.root, "init", "-q")
        (self.root / "ok.ts").write_text("export const a = 1;\n")
        git(self.root, "add", "ok.ts")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_community_guideline_is_not_a_private_source(self) -> None:
        # the Contributor Covenant's own wording passes; the private-source phrase (plural too) still does not
        private = public_text.load_private(None)
        self.assertEqual(public_text.check_text("x", "community guideline resources\n", private), [])
        self.assertTrue(public_text.check_text("x", "the community " + "guides say\n", private))

    def test_rule_catches_the_sample(self) -> None:
        self.assertTrue(public_text.check_text("x", BAD, public_text.load_private(None)))

    def test_an_untracked_file_does_not_block_a_commit(self) -> None:
        (self.root / "scratch.ts").write_text(BAD)
        self.assertEqual(public_text.problems(self.root, None, index=True), [])
        self.assertTrue(public_text.problems(self.root, None))  # the full tree check still sees it

    def test_staged_content_is_checked_not_the_working_file(self) -> None:
        (self.root / "ok.ts").write_text(BAD)
        git(self.root, "add", "ok.ts")
        (self.root / "ok.ts").write_text("export const a = 2;\n")  # cleaned in the tree only
        self.assertTrue(public_text.problems(self.root, None, index=True))


if __name__ == "__main__":
    unittest.main()
