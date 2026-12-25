"""Original bilingual papers only. No arbitrary paths or URLs from the renderer."""

import hashlib
import os
import stat
from contextlib import suppress
from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from urllib.request import HTTPRedirectHandler, build_opener

BASE = "https://www.upsc.gov.in/uploads/"
LIMIT = 64 * 1024 * 1024

PAPERS = {
    "gs16": (
        "2026/07/general-studies-paper-i-19.pdf",
        "9ecc3d665b9a3df9bd6b46b7f5730bbd989574439474a86f75cd072bc07781f3",
    ),
    "cs16": (
        "2026/07/general-studies-paper-ii-19.pdf",
        "ff128d16338395a45ac0337e42ebce7511866fad243a1c7973ef74592da2af4a",
    ),
    "gs17": (
        "2026/07/general-studies-paper-i-16.pdf",
        "fa319c291c1a07ef011b75da47f4a1bd941ca082348f2d1a74c058fc0f226383",
    ),
    "cs17": (
        "2026/07/general-studies-paper-ii-16.pdf",
        "f0554f93539f5b697d17d2f2561b481a16376872b26cb25c5f04c99e59700749",
    ),
    "gs18": (
        "2026/09/QP-CSP-18-GS-I-C.pdf",
        "12e00bec99fb1af6ae821be931413d296931f615d391aa62fbfbc7cf0abfdb30",
    ),
    "cs18": (
        "2026/09/QP-CSP-18-GS-II-C.pdf",
        "538d51e886e3244b6c12f70821d8e1f584cac3bbc266cf9cc369c018628e92cb",
    ),
    "gs19": (
        "2026/07/general-studies-paper-i-13.pdf",
        "a84ad287d4dff9c17eeb8e94636535bbf039dd5bb4c274d3658828384cfd6952",
    ),
    "cs19": (
        "2026/07/general-studies-paper-ii-13.pdf",
        "9a7e2a77a8eaf4a4ea380af166b0adf9e5b866f6eb422e10fdbd9494533bc5ec",
    ),
    "gs20": (
        "2026/07/general-studies-paper-i-11.pdf",
        "8f99a3920f292a2b5d496c3b1009ccc9f042427a2a5bf04b4f0dfe1de0e25f4c",
    ),
    "cs20": (
        "2026/07/general-studies-paper-ii-11.pdf",
        "81fd97b06e01dae24c6f376bb9ca5593fd4347c0c5ddafedaef1aae91a572840",
    ),
    "gs21": (
        "2026/07/general-studies-paper-i-9-1.pdf",
        "261ba7116947a4a7317fda323229040bd364534b46de1e21625b91c0adf52ecc",
    ),
    "cs21": (
        "2026/07/general-studies-paper-ii-9-1.pdf",
        "a6994347123ec86243ef7786c220bfd9e21831a2a028bd49b400d8b1aeeaed53",
    ),
    "gs22": (
        "2026/07/general-studies-paper-i-7-1.pdf",
        "04847f1cb38471042066a58333aa332c34b991ed08a23df1dc133d8a5c158d53",
    ),
    "cs22": (
        "2026/07/general-studies-paper-ii-7-1.pdf",
        "b0797b3bfe4f9b89a388fa0a8e51a5c03ffb71aadaa34be9cdedb63c071c9d8d",
    ),
    "gs23": (
        "2026/07/general-studies-paper-i-6-1.pdf",
        "14281f205282431f668c23ba0f79952b500255d81f7d4a9ea2b27c84cf99e7e2",
    ),
    "cs23": (
        "2026/07/general-studies-paper-ii-6-1.pdf",
        "ac6e2a110b93787b8442e325cd69553b8001f5e200617b0c97cd06428cf148e0",
    ),
    "gs24": (
        "2026/07/general-studies-paper-i-4-1.pdf",
        "a7dd07c3e8cf3a05b5a739c1adc60df95270dba27dcb7f4190e4deb0d9aec505",
    ),
    "cs24": (
        "2026/07/general-studies-paper-ii-4-1.pdf",
        "35964642f9b81b8e840f1bb828c4990564bb3e67925a80e9402def69205f2fba",
    ),
    "gs25": (
        "2026/07/QP-CSP-25-GENERAL-STUDIES-PAPER-I-26052025.pdf",
        "740c5046d191db8e3a10beb053ea369c581d1ca97d0629b80b42c8982b29a98b",
    ),
    "cs25": (
        "2026/07/QP-CSP-25-GENERAL-STUDIES-PAPER-II-26052025-1.pdf",
        "3460ec564c041873eda241230f8e8b1db3ac2c5d46c71986d9455f267e029eb6",
    ),
    "gs26": (
        "2026/07/QP_CSP_2026_GENERAL_STUDIES_PAPER-I_25052026.pdf",
        "d97caf47ee36f15ecb052e575b349f07483f3a7fa7db80680fa9650a5c9cac33",
    ),
    "cs26": (
        "2026/07/QP_CSP_2026_GENERAL_STUDIES_PAPER-II_25052026.pdf",
        "a89deb777b6a97cd16b9eb184a0659eb582bec5f9ce891f9e056b62b3adfd3ae",
    ),
}


# Original links in the bundled Markdown, before UPSC moved these PDFs to /uploads/.
BUNDLED = {
    "cs16": "GENERAL_STUDIES_PAPER-II.pdf",
    "gs16": "GENERAL_STUDIES_PAPER-I.pdf",
    "cs17": "CSP-17-GS_PAPER-II-C.pdf",
    "gs17": "CSP-17-GS_PAPER-1-C.pdf",
    "cs18": "QP-CSP-18-GS-II-C.pdf",
    "gs18": "QP-CSP-18-GS-I-C.pdf",
    "cs19": "csp-p2.pdf",
    "gs19": "csp-p1.pdf",
    "cs20": "CSP_2020_GS_Paper-2.pdf",
    "gs20": "CSP_2020_GS_Paper-1.pdf",
    "cs21": "QP-CSP-21-GeneralStudiesPaper-II-121021.pdf",
    "gs21": "QP-CSP-21-GeneralStudiesPaper-I-121021.pdf",
    "cs22": "GENERAL%20STUDIES%20PAPER%20II.pdf",
    "gs22": "GENERAL%20STUDIES%20PAPER%20I.pdf",
    "cs23": "QP_CS_Pre_Exam_2023_GENERAL_STUDIES_PAPER_II_280523.pdf",
    "gs23": "QP_CS_Pre_Exam_2023_280523.pdf",
    "cs24": "QP-CSP-24-GENERAL-STUDIES-PAPER-II-180624.pdf",
    "gs24": "QP-CSP-24-GENERAL-STUDIES-PAPER-I-180624.pdf",
    "cs25": "QP-CSP-25-GENERAL-STUDIES-PAPER-II-26052025.pdf",
    "gs25": "QP-CSP-25-GENERAL-STUDIES-PAPER-I-26052025.pdf",
    "cs26": "QP_CSP_2026_GENERAL_STUDIES_PAPER-II_25052026.pdf",
    "gs26": "QP_CSP_2026_GENERAL_STUDIES_PAPER-I_25052026.pdf",
}


def booklet_id(year: int, paper: str) -> str | None:
    prefix = {"gs-paper-1": "gs", "csat": "cs"}.get(paper)
    key = f"{prefix}{year - 2000:02d}"
    return key if key in PAPERS else None


def official_urls(key: str) -> tuple[str, str]:
    return "https://www.upsc.gov.in/sites/default/files/" + BUNDLED[key], BASE + PAPERS[key][0]


class BookletUnavailable(ValueError):
    """No exact usable local edition was found."""


def read_cached_booklet(root: Path, paper: str) -> bytes:
    """Read only a bounded local copy of a pinned edition; no fetch fallback."""
    if paper not in PAPERS:
        raise BookletUnavailable("Unknown booklet.")
    _, digest = PAPERS[paper]
    folder = root / "booklets"
    candidate = folder / (digest + ".pdf")
    try:
        if folder.is_symlink() or candidate.is_symlink():
            raise BookletUnavailable("Booklet cache entries must not be symbolic links.")
        before = candidate.lstat()
        if not stat.S_ISREG(before.st_mode) or before.st_size > LIMIT:
            raise BookletUnavailable("Booklet cache entry is not a bounded regular file.")
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        flags |= getattr(os, "O_BINARY", 0)
        with os.fdopen(os.open(candidate, flags), "rb") as stream:
            opened = os.fstat(stream.fileno())
            if not stat.S_ISREG(opened.st_mode) or not os.path.samestat(before, opened):
                raise BookletUnavailable("Booklet cache entry changed during opening.")
            data = stream.read(LIMIT + 1)
    except OSError as exc:
        raise BookletUnavailable("No usable local copy of this booklet.") from exc
    if len(data) > LIMIT or not data.startswith(b"%PDF-") or hashlib.sha256(data).hexdigest() != digest:
        raise BookletUnavailable("Booklet does not match the pinned edition.")
    return data


def is_saved(root: Path, paper: str) -> bool:
    """Cheap listing hint only. Opening still re-checks the exact bytes."""
    _, digest = PAPERS[paper]
    try:
        return stat.S_ISREG((root / "booklets" / (digest + ".pdf")).lstat().st_mode)
    except OSError:
        return False


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001, ANN201
        return None


def _fetch(path: str) -> bytes:
    with build_opener(_NoRedirect).open(BASE + path, timeout=60) as response:
        return response.read(LIMIT + 1)


_download_lock = Lock()


def download_booklet(root: Path, paper: str) -> None:
    """Fetch one pinned official paper after an explicit owner request, and keep only exact bytes."""
    if paper not in PAPERS:
        raise BookletUnavailable("Unknown booklet.")
    path, digest = PAPERS[paper]
    with _download_lock:
        with suppress(BookletUnavailable):
            read_cached_booklet(root, paper)
            return
        folder = root / "booklets"
        if folder.is_symlink():
            raise BookletUnavailable("Booklet cache entries must not be symbolic links.")
        try:
            data = _fetch(path)
        except (OSError, HTTPException) as exc:  # URLError and timeouts are OSError
            raise BookletUnavailable("Could not download this paper from UPSC. Check the internet.") from exc
        if (
            len(data) > LIMIT
            or not data.startswith(b"%PDF-")
            or hashlib.sha256(data).hexdigest() != digest
        ):
            raise BookletUnavailable("UPSC now serves a different file. Nothing was saved.")
        staged: Path | None = None
        try:
            folder.mkdir(exist_ok=True)
            with NamedTemporaryFile(dir=folder, suffix=".part", delete=False) as stream:
                staged = Path(stream.name)
                stream.write(data)
            os.replace(staged, folder / (digest + ".pdf"))
        except OSError as exc:
            raise BookletUnavailable("Could not save this paper in the JARVIS data folder.") from exc
        finally:
            if staged is not None:
                with suppress(OSError):
                    staged.unlink(missing_ok=True)
