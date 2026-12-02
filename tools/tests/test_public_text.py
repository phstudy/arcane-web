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

class CommunityInvite(unittest.TestCase):
    """The invite's own line passes; another invite, or a mention without the invite, is still a private source."""

    def test_only_the_community_invite_passes(self) -> None:
        url = public_text.COMMUNITY_URL
        chat = "Dis" + "cord"  # (assembled: this file is checked too)
        other = "https://" + chat.lower() + ".gg/SomethingElse"

        def check(line: str) -> list[str]:
            return public_text.check_text("x.md", line, public_text.Private())

        self.assertEqual(check(f"Ask on [the community chat]({url}) first."), [])
        self.assertEqual(check(f"Ask on [{chat}]({url}) first."), [])
        self.assertEqual(check(f"Ask on {other} first."), ["x.md:1: private source"])
        self.assertEqual(check(f"found on {chat}"), ["x.md:1: private source"])
        self.assertEqual(check(f"{url} and {other}"), ["x.md:1: private source"])
        self.assertEqual(check(f"{chat}: {url}, see " + "you" + "tube"), ["x.md:1: private source"])


if __name__ == "__main__":
    unittest.main()
