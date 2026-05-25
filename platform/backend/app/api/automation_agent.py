from __future__ import annotations

from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
import zipfile

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response

router = APIRouter(prefix="/api/automation-agent", tags=["Browser Automation Agent"])


def _browser_agent_root() -> Path:
    current = Path(__file__).resolve()
    for parent in current.parents:
        candidate = parent / "modules" / "browser_automation_agent"
        if (candidate / "src").exists() and (candidate / "package.json").exists():
            return candidate
    raise HTTPException(status_code=500, detail="Browser automation agent package missing on server")


def _browser_agent_zip(agent_dir: Path) -> bytes:
    files = [
        agent_dir / "README.md",
        agent_dir / "package.json",
        agent_dir / ".env.example",
        agent_dir / "docs" / "API_CONTRACT.md",
        *sorted((agent_dir / "src").rglob("*.js")),
    ]
    if not all(path.exists() for path in files):
        raise HTTPException(status_code=500, detail="Browser automation agent package files missing on server")

    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            archive.write(path, arcname=str(path.relative_to(agent_dir)))
    return buffer.getvalue()


@router.get("/download")
def download_browser_automation_agent():
    agent_dir = _browser_agent_root()
    artifact = agent_dir / "dist" / "EdoxBrowserAutomationAgent.exe"
    if artifact.exists():
        mtime = datetime.fromtimestamp(artifact.stat().st_mtime, tz=timezone.utc)
        download_name = f"{artifact.stem}_{mtime:%Y%m%d_%H%M%S}{artifact.suffix}"
        response = FileResponse(path=str(artifact), filename=download_name, media_type="application/octet-stream")
    else:
        response = Response(content=_browser_agent_zip(agent_dir), media_type="application/zip")
        response.headers["Content-Disposition"] = 'attachment; filename="edox_browser_automation_agent.zip"'

    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return response
