"""python3 -m unittest discover -s tools/tests"""
import os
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


ROOT = Path(__file__).resolve().parents[2]

class IndexMode(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        git(self.root, "init", "-q")
        (self.root / "ok.ts").write_text("export const a = 1;\n", encoding="utf-8")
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

    def test_a_client_code_address_is_caught_binary_constants_not(self) -> None:
        private = public_text.Private()
        for line in ("as the original's Board.Walk (0x" + "A1B2C3) walks them", "Walk 0x" + "1A2B3C4 does not",
                     "the ids (0x" + "C0FFEE, handed over)",
                     "(Walk on it, 0x" + "1D2E3F4)"):
            self.assertTrue(public_text.check_text("x.ts", line, private), line)
        for line in ("if (offset & 0x80000000) {", "const MAGIC = 0x31524241;", "range = -1; // 0xFFFFFFFF",
                     "new THREE.Color(0x101018);", "tail: 0x12345678,", "v.getUint32(0, false) !== 0x46534235"):
            self.assertEqual(public_text.check_text("x.ts", line, private), [], line)

    def test_an_untracked_file_does_not_block_a_commit(self) -> None:
        (self.root / "scratch.ts").write_text(BAD, encoding="utf-8")
        self.assertEqual(public_text.problems(self.root, None, index=True), [])
        self.assertTrue(public_text.problems(self.root, None))  # the full tree check still sees it

    def test_staged_content_is_checked_not_the_working_file(self) -> None:
        (self.root / "ok.ts").write_text(BAD, encoding="utf-8")
        git(self.root, "add", "ok.ts")
        (self.root / "ok.ts").write_text("export const a = 2;\n", encoding="utf-8")  # cleaned in the tree only
        self.assertTrue(public_text.problems(self.root, None, index=True))

class CommunityDiscord(unittest.TestCase):
    """The community Discord may be named and its posts linked (issues link the report they came from); another
    server's invite or link is still a private source."""

    def test_the_community_discord_passes_other_servers_not(self) -> None:
        url = public_text.COMMUNITY_URL
        chat = "Dis" + "cord"
        other = "https://" + chat.lower() + ".gg/SomethingElse"
        post = f"https://{chat.lower()}.com/channels/{public_text.COMMUNITY_GUILD}/1578252068009803887"
        old_server = f"https://{chat.lower()}.com/channels/1446452094616993857/1"

        def check(line: str) -> list[str]:
            return public_text.check_text("x.md", line, public_text.Private())

        self.assertEqual(check(f"Ask on [the community chat]({url}) first."), [])
        self.assertEqual(check(f"A player on the community {chat} reported it."), [])
        self.assertEqual(check(f"Reported on the community {chat} ({post})."), [])
        self.assertTrue(check(f"Ask on {other} first."))
        self.assertTrue(check(old_server))
        self.assertTrue(check(f"{url} and {other}"))
        self.assertEqual(check(f"{chat}: {url}, see " + "you" + "tube"), ["x.md:1: private source"])


class PrivateList(unittest.TestCase):
    def test_commit_checks_need_the_private_list(self) -> None:
        """The hooks pass --require-private: without the private list they refuse (private names live only in it)."""
        with tempfile.TemporaryDirectory() as tmp:
            env = {k: v for k, v in os.environ.items() if k != public_text.DENYLIST_ENV}
            env["GIT_CONFIG_GLOBAL"] = str(Path(tmp) / "none")
            env["GIT_CONFIG_NOSYSTEM"] = "1"
            repo = Path(tmp) / "r"
            subprocess.run(["git", "init", "-q", str(repo)], check=True)
            (repo / "tools").mkdir()
            (repo / "tools" / "public_text.py").write_bytes(Path(public_text.__file__).read_bytes())
            r = subprocess.run([sys.executable, str(repo / "tools" / "public_text.py"), "--require-private"],
                               capture_output=True, text=True, encoding="utf-8", env=env, cwd=repo)
            self.assertEqual(r.returncode, 2)
            self.assertIn(public_text.DENYLIST_GIT_CONFIG, r.stderr)
        for hook in ("pre-commit", "commit-msg"):
            self.assertIn("--require-private", (ROOT / ".githooks" / hook).read_text(encoding="utf-8"))

    def test_every_word_of_the_private_list_is_caught(self) -> None:
        """Each plain word of the private list (when this checkout has one) is found in a line that names it."""
        path = public_text.private_list(None, ROOT)
        if not (path and path.is_file()):
            self.skipTest("no private list on this checkout")
        private = public_text.load_private(path)
        words = [w for w in (line.strip() for line in path.read_text(encoding="utf-8").splitlines())
                 if w and not w.startswith(("#", "re "))]
        missed = [w for w in words if not public_text.check_text("x.md", f"see {w} here", private)]
        self.assertFalse(missed, f"{len(missed)} words of the private list are not caught")


if __name__ == "__main__":
    unittest.main()
