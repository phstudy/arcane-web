"""The community invite (tools/public_text.COMMUNITY_URL, the one source; public_text refuses any other invite) is
where players look: the README, the release page and the issue forms. arcane-server and arcane-patcher pin the same
one."""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import public_text  # noqa: E402

WHERE = ["README.md", ".github/release-notes.md", ".github/ISSUE_TEMPLATE/config.yml",
         ".github/ISSUE_TEMPLATE/bug_report.yml"]


class CommunityLink(unittest.TestCase):
    def test_the_community_link_is_where_players_look(self) -> None:
        for rel in WHERE:
            self.assertIn(public_text.COMMUNITY_URL, (ROOT / rel).read_text(encoding="utf-8"), rel)

    def test_the_release_page_is_the_notes_file(self) -> None:
        workflow = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        self.assertIn('--notes-file "$RUNNER_TEMP/notes.md"', workflow)
        self.assertIn(".github/release-notes.md", workflow)


if __name__ == "__main__":
    unittest.main()
