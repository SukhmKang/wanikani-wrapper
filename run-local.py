"""Build and serve the app on this machine only, with one origin and one process."""
import os
import subprocess
import sys
from pathlib import Path

import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

root = Path(__file__).resolve().parent
frontend = root / "frontend"
backend = root / "backend"


def run():
    # A same-origin production build prevents local dev URLs from leaking into the bundle.
    subprocess.run(["npm", "run", "build"], cwd=frontend, check=True,
                   env={**os.environ, "VITE_API_BASE_URL": ""})
    sys.path.insert(0, str(backend))
    os.environ.setdefault("WK_CACHE_PATH", str(backend / "wk-cache.sqlite3"))
    os.environ["WK_PRODUCTION"] = "1"
    os.environ["WK_ORIGINS"] = "http://127.0.0.1:3000"
    from main import app

    @app.get("/reviews")
    @app.get("/lessons")
    async def session():
        return FileResponse(frontend / "dist" / "index.html")

    app.mount("/", StaticFiles(directory=frontend / "dist", html=True))
    uvicorn.run(app, host="127.0.0.1", port=3000, access_log=False)


if __name__ == "__main__":
    run()
